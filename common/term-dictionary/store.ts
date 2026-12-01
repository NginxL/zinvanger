import Dexie from 'dexie';
import type { EntityTable, Table } from 'dexie';
import type { DictionaryArchive } from '@project/common/term-dictionary/archive';
import { normalizeTerm } from '@project/common/term-dictionary/format';
import type { DictionaryIndex, FrequencyEntry, TermEntry } from '@project/common/term-dictionary/format';
import type { TermRow, TermSource } from '@project/common/term-dictionary/lookup';

/** One imported revision of a dictionary. The `title` is its identity across revisions. */
export interface DictionaryRecord extends Omit<DictionaryIndex, 'sourceLanguage'> {
    readonly id: number;
    readonly sourceLanguage: string;
    readonly state: 'staging' | 'ready';
    readonly termCount: number;
    readonly maxTermWords: number;
    readonly importedAt: number;
    /** The IndexedDB database holding this revision's rows. */
    readonly database: string;
}

export interface FrequencyRow extends FrequencyEntry {
    readonly dictionary: string;
}

class RevisionDatabase extends Dexie {
    terms!: Table<TermEntry, number>;
    frequencies!: Table<FrequencyEntry, number>;

    constructor(name: string) {
        super(name);
        this.version(1).stores({ terms: '++, term', frequencies: '++, term' });
    }
}

/**
 * The catalog of imported revisions. Each revision's rows live in their own database, so dropping one is a
 * database delete that never blocks lookups in the others. Separate from the learner's vocabulary `DictionaryDB`.
 */
export class TermDictionaryDatabase extends Dexie {
    dictionaries!: EntityTable<DictionaryRecord, 'id'>;
    constructor(name = 'TermDictionary') {
        super(name);
        this.version(1).stores({ dictionaries: '++id, title' });
    }

    titleLock(title: string) {
        return JSON.stringify([this.name, 'title', title]);
    }

    get catalogLock() {
        return JSON.stringify([this.name, 'catalog']);
    }

    /** Hold one snapshot across all reads, including redirects. Publication and deletion wait for readers. */
    readReady<T>(
        language: string,
        titles: readonly string[],
        read: (ready: DictionaryRecord[]) => Promise<T>
    ): Promise<T> {
        return navigator.locks.request(this.catalogLock, { mode: 'shared' }, async () => {
            const rows = await this.dictionaries.where('title').anyOf(titles).toArray();
            return read(rows.filter((d) => d.state === 'ready' && d.sourceLanguage === language));
        });
    }

    async drop(records: readonly DictionaryRecord[]) {
        for (const { id, database } of records) {
            await Dexie.delete(database);
            await this.dictionaries.delete(id);
        }
    }
}

export interface ImportOptions {
    /** Used only when the archive's index.json has no `sourceLanguage`. */
    readonly language?: string;
    readonly signal?: AbortSignal;
    readonly onProgress?: (banksDone: number, bankCount: number) => void;
}

const BATCH_SIZE = 5000;

async function addInBatches<T>(table: Table<T, number>, entries: readonly T[], signal: AbortSignal | undefined) {
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        signal?.throwIfAborted();
        await table.bulkAdd(entries.slice(i, i + BATCH_SIZE));
    }
}

/**
 * Writes the archive into a new staging revision database, then publishes it by flipping catalog states in one
 * small transaction and drops the previous revision's database. Failure or abort leaves the previous revision in place.
 */
export async function importDictionary(
    db: TermDictionaryDatabase,
    archive: DictionaryArchive,
    { language, signal, onProgress }: ImportOptions = {}
): Promise<DictionaryRecord> {
    return navigator.locks.request(db.titleLock(archive.index.title), { signal }, () =>
        importLocked(db, archive, { language, signal, onProgress })
    );
}

async function importLocked(
    db: TermDictionaryDatabase,
    archive: DictionaryArchive,
    { language, signal, onProgress }: ImportOptions
): Promise<DictionaryRecord> {
    const { index } = archive;
    const sourceLanguage = index.sourceLanguage ?? language;
    if (!sourceLanguage) {
        throw new Error(`${index.title} does not say which language it defines; choose its language to import it`);
    }
    const existing = await db.dictionaries.where('title').equals(index.title).toArray();
    const same = existing.find((d) => d.state === 'ready' && d.revision === index.revision);
    // Revisions left by an import that was closed mid-way, or a replaced one whose drop failed.
    await db.drop(existing.filter((d) => d.state === 'staging'));
    if (same) return same;
    signal?.throwIfAborted();

    const staged = await db.transaction('rw', db.dictionaries, async () => {
        const fields = {
            ...index,
            sourceLanguage,
            state: 'staging' as const,
            termCount: 0,
            maxTermWords: 0,
            importedAt: Date.now(),
        };
        const id = await db.dictionaries.add({ ...fields, database: '' });
        const record: DictionaryRecord = { ...fields, id, database: `${db.name}-${id}` };
        await db.dictionaries.put(record);
        return record;
    });
    const revision = new RevisionDatabase(staged.database);
    try {
        let maxTermWords = 0;
        let termCount = 0;
        let banksDone = 0;
        for (const bank of archive.banks()) {
            if (bank.kind === 'terms') {
                await addInBatches(revision.terms, bank.entries, signal);
                termCount += bank.entries.length;
                for (const { term } of bank.entries) maxTermWords = Math.max(maxTermWords, term.split(' ').length);
            } else {
                await addInBatches(revision.frequencies, bank.entries, signal);
            }
            onProgress?.(++banksDone, archive.bankCount);
        }
        signal?.throwIfAborted();
        const ready: DictionaryRecord = { ...staged, state: 'ready', termCount, maxTermWords };
        revision.close();
        await navigator.locks.request(db.catalogLock, async () => {
            signal?.throwIfAborted();
            const replaced = await db.transaction('rw', db.dictionaries, async () => {
                const previous = await db.dictionaries.where('title').equals(index.title).toArray();
                if (!previous.some((d) => d.id === staged.id && d.state === 'staging')) {
                    throw new Error('Dictionary import was superseded');
                }
                const retired = previous
                    .filter((d) => d.state === 'ready')
                    .map((d) => ({ ...d, state: 'staging' as const }));
                await db.dictionaries.bulkPut([...retired, ready]);
                return retired;
            });
            // The next import of this title drops a retired revision if this fails.
            await db.drop(replaced).catch(() => undefined);
        });
        return ready;
    } catch (e) {
        revision.close();
        // The next import of this title also drops it, so a failed cleanup loses nothing.
        await db.drop([staged]).catch(() => undefined);
        throw e;
    }
}

/** Sweep interrupted imports and retired revisions. A live importer holds its title lock. */
export async function listDictionaries(db: TermDictionaryDatabase) {
    const records = await db.dictionaries.toArray();
    const staged = records.filter((d) => d.state === 'staging');
    if (!staged.length) return records;
    for (const title of new Set(staged.map((d) => d.title))) {
        await navigator.locks.request(db.titleLock(title), { ifAvailable: true }, async (lock) => {
            if (lock) {
                const current = await db.dictionaries.where('title').equals(title).toArray();
                await db.drop(current.filter((d) => d.state === 'staging'));
            }
        });
    }
    return db.dictionaries.toArray();
}

export async function removeDictionary(db: TermDictionaryDatabase, title: string) {
    await navigator.locks.request(db.titleLock(title), () =>
        navigator.locks.request(db.catalogLock, async () => {
            const retired = await db.transaction('rw', db.dictionaries, async () => {
                const records = await db.dictionaries.where('title').equals(title).toArray();
                const staging = records.map((d) => ({ ...d, state: 'staging' as const }));
                await db.dictionaries.bulkPut(staging);
                return staging;
            });
            await db.drop(retired);
        })
    );
}

async function readRevision<T>(record: DictionaryRecord, read: (revision: RevisionDatabase) => Promise<T>): Promise<T> {
    const revision = new RevisionDatabase(record.database);
    try {
        return await read(revision);
    } finally {
        revision.close();
    }
}

export function termSource(ready: readonly DictionaryRecord[]): TermSource {
    return {
        maxTermWords: ready.reduce((most, d) => Math.max(most, d.maxTermWords), 0),
        async get(terms) {
            const found = new Map<string, TermRow[]>();
            if (terms.length === 0) return found;
            const perRevision = await Promise.all(
                ready.map((d) =>
                    readRevision(d, async (r) =>
                        (await r.terms.where('term').anyOf(terms).toArray()).map((entry) => ({
                            ...entry,
                            dictionary: d.title,
                        }))
                    )
                )
            );
            for (const row of perRevision.flat()) {
                const rows = found.get(row.term) ?? [];
                rows.push(row);
                found.set(row.term, rows);
            }
            return found;
        },
    };
}

export async function readFrequencies(
    db: TermDictionaryDatabase,
    terms: readonly string[],
    dictionaries: readonly string[],
    language: string
): Promise<FrequencyRow[]> {
    terms = terms.map(normalizeTerm);
    const perRevision = await db.readReady(language, dictionaries, (ready) =>
        Promise.all(
            ready.map((d) =>
                readRevision(d, async (r) =>
                    (await r.frequencies.where('term').anyOf(terms).toArray()).map((entry) => ({
                        ...entry,
                        dictionary: d.title,
                    }))
                )
            )
        )
    );
    return perRevision.flat().sort((a, b) => dictionaries.indexOf(a.dictionary) - dictionaries.indexOf(b.dictionary));
}
