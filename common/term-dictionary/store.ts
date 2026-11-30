import Dexie from 'dexie';
import type { EntityTable, Table } from 'dexie';
import type { DictionaryArchive } from '@project/common/term-dictionary/archive';
import type { DictionaryIndex, FrequencyEntry, TermEntry } from '@project/common/term-dictionary/format';
import type { TermRow, TermSource } from '@project/common/term-dictionary/lookup';

/** One imported revision of a dictionary. The `title` is its identity across revisions. */
export interface DictionaryRecord extends Omit<DictionaryIndex, 'sourceLanguage'> {
    readonly id: number;
    readonly sourceLanguage: string;
    readonly state: 'staging' | 'ready';
    readonly termCount: number;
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
    private readonly revisions = new Map<string, RevisionDatabase>();
    private readonly reads = new Set<Promise<unknown>>();

    constructor(name = 'TermDictionary') {
        super(name);
        this.version(1).stores({ dictionaries: '++id, title' });
    }

    revision(database: string) {
        let revision = this.revisions.get(database);
        if (!revision) {
            revision = new RevisionDatabase(database);
            this.revisions.set(database, revision);
        }
        return revision;
    }

    /** Runs `read` over the ready revisions; a revision is dropped only after the reads that could see it settle. */
    readReady<T>(read: (ready: DictionaryRecord[]) => Promise<T>): Promise<T> {
        const done = this.dictionaries.toArray().then((all) => read(all.filter((d) => d.state === 'ready')));
        const forget = () => this.reads.delete(done);
        this.reads.add(done);
        done.then(forget, forget);
        return done;
    }

    /** Call only once `records` are no longer ready, so no new read opens them. */
    async drop(records: readonly DictionaryRecord[]) {
        if (records.length === 0) return;
        await Promise.allSettled([...this.reads]);
        for (const { id, database } of records) {
            // Our own open handle would block the delete.
            this.revisions.get(database)?.close();
            this.revisions.delete(database);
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
    const { index } = archive;
    const sourceLanguage = index.sourceLanguage ?? language;
    if (!sourceLanguage) {
        throw new Error(`${index.title} does not say which language it defines; choose its language to import it`);
    }
    const existing = await db.dictionaries.where('title').equals(index.title).toArray();
    const same = existing.find((d) => d.state === 'ready' && d.revision === index.revision);
    if (same) return same;
    // Revisions left by an import that was closed mid-way, or a replaced one whose drop failed.
    await db.drop(existing.filter((d) => d.state === 'staging'));
    signal?.throwIfAborted();

    const staged = await db.transaction('rw', db.dictionaries, async () => {
        const fields = { ...index, sourceLanguage, state: 'staging' as const, termCount: 0, importedAt: Date.now() };
        const id = await db.dictionaries.add({ ...fields, database: '' });
        const record: DictionaryRecord = { ...fields, id, database: `${db.name}-${id}` };
        await db.dictionaries.put(record);
        return record;
    });
    try {
        const revision = db.revision(staged.database);
        let termCount = 0;
        let banksDone = 0;
        for (const bank of archive.banks()) {
            if (bank.kind === 'terms') {
                await addInBatches(revision.terms, bank.entries, signal);
                termCount += bank.entries.length;
            } else {
                await addInBatches(revision.frequencies, bank.entries, signal);
            }
            onProgress?.(++banksDone, archive.bankCount);
        }
        signal?.throwIfAborted();
        const ready: DictionaryRecord = { ...staged, state: 'ready', termCount };
        const replaced = await db.transaction('rw', db.dictionaries, async () => {
            const previous = await db.dictionaries.where('title').equals(index.title).toArray();
            const retired = previous
                .filter((d) => d.state === 'ready')
                .map((d) => ({ ...d, state: 'staging' as const }));
            await db.dictionaries.bulkPut([...retired, ready]);
            return retired;
        });
        // The next import of this title drops a retired revision if this fails.
        await db.drop(replaced).catch(() => undefined);
        return ready;
    } catch (e) {
        // The next import of this title also drops it, so a failed cleanup loses nothing.
        await db.drop([staged]).catch(() => undefined);
        throw e;
    }
}

export const listDictionaries = (db: TermDictionaryDatabase) => db.dictionaries.toArray();

export async function removeDictionary(db: TermDictionaryDatabase, title: string) {
    const retired = await db.transaction('rw', db.dictionaries, async () => {
        const records = await db.dictionaries.where('title').equals(title).toArray();
        const staging = records.map((d) => ({ ...d, state: 'staging' as const }));
        await db.dictionaries.bulkPut(staging);
        return staging;
    });
    await db.drop(retired);
}

/** Reads ready revisions only; the lookup filters and orders them by the requested dictionaries. */
export async function termSource(db: TermDictionaryDatabase): Promise<TermSource> {
    return {
        async get(terms) {
            const found = new Map<string, TermRow[]>();
            if (terms.length === 0) return found;
            const perRevision = await db.readReady((ready) =>
                Promise.all(
                    ready.map(async ({ title, database }) =>
                        (await db.revision(database).terms.where('term').anyOf(terms).toArray()).map((entry) => ({
                            ...entry,
                            dictionary: title,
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
    dictionaries: readonly string[]
): Promise<FrequencyRow[]> {
    const perRevision = await db.readReady((ready) =>
        Promise.all(
            ready
                .filter((d) => dictionaries.includes(d.title))
                .map(async ({ title, database }) =>
                    (await db.revision(database).frequencies.where('term').anyOf(terms).toArray()).map((entry) => ({
                        ...entry,
                        dictionary: title,
                    }))
                )
        )
    );
    return perRevision.flat().sort((a, b) => dictionaries.indexOf(a.dictionary) - dictionaries.indexOf(b.dictionary));
}
