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
}

interface TermRecord extends TermEntry {
    readonly dictionaryId: number;
}

interface FrequencyRecord extends FrequencyEntry {
    readonly dictionaryId: number;
}

export interface FrequencyRow extends FrequencyEntry {
    readonly dictionary: string;
}

/** Separate from the learner's vocabulary `DictionaryDB`: imported data can be dropped and reimported. */
export class TermDictionaryDatabase extends Dexie {
    dictionaries!: EntityTable<DictionaryRecord, 'id'>;
    terms!: Table<TermRecord, number>;
    frequencies!: Table<FrequencyRecord, number>;

    constructor(name = 'TermDictionaryDatabase') {
        super(name);
        this.version(1).stores({
            dictionaries: '++id, title',
            terms: '++, term, dictionaryId',
            frequencies: '++, term, dictionaryId',
        });
    }
}

export interface ImportOptions {
    /** Used only when the archive's index.json has no `sourceLanguage`. */
    readonly language?: string;
    readonly signal?: AbortSignal;
    readonly onProgress?: (banksDone: number, bankCount: number) => void;
}

const BATCH_SIZE = 5000;

async function deleteRevisions(db: TermDictionaryDatabase, ids: readonly number[]) {
    if (ids.length === 0) return;
    await db.transaction('rw', [db.dictionaries, db.terms, db.frequencies], async () => {
        await db.terms.where('dictionaryId').anyOf(ids).delete();
        await db.frequencies.where('dictionaryId').anyOf(ids).delete();
        await db.dictionaries.bulkDelete([...ids]);
    });
}

async function addInBatches<T>(
    table: Table<T & { dictionaryId: number }, number>,
    entries: readonly T[],
    dictionaryId: number,
    signal: AbortSignal | undefined
) {
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        signal?.throwIfAborted();
        await table.bulkAdd(entries.slice(i, i + BATCH_SIZE).map((entry) => ({ ...entry, dictionaryId })));
    }
}

/**
 * Writes the archive as a staging revision, then publishes it in one transaction that removes the
 * previous ready revision of the same title. Failure or abort leaves the previous revision in place.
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
    // Staging rows left by an import that was closed mid-way.
    await deleteRevisions(
        db,
        existing.filter((d) => d.state === 'staging').map((d) => d.id)
    );
    signal?.throwIfAborted();

    const staged = { ...index, sourceLanguage, state: 'staging' as const, termCount: 0, importedAt: Date.now() };
    const id = await db.dictionaries.add(staged);
    try {
        let termCount = 0;
        let banksDone = 0;
        for (const bank of archive.banks()) {
            if (bank.kind === 'terms') {
                await addInBatches(db.terms, bank.entries, id, signal);
                termCount += bank.entries.length;
            } else {
                await addInBatches(db.frequencies, bank.entries, id, signal);
            }
            onProgress?.(++banksDone, archive.bankCount);
        }
        signal?.throwIfAborted();
        const ready: DictionaryRecord = { ...staged, id, state: 'ready', termCount };
        // Publish by flipping states only; deleting ~1M replaced rows inside this transaction would block lookups.
        // A retired revision is invisible to lookups, and the next import of this title clears it if this delete fails.
        const replaced = await db.transaction('rw', db.dictionaries, async () => {
            const previous = await db.dictionaries.where('title').equals(index.title).toArray();
            const ids = previous.filter((d) => d.state === 'ready').map((d) => d.id);
            await db.dictionaries.bulkUpdate(ids.map((key) => ({ key, changes: { state: 'staging' as const } })));
            await db.dictionaries.put(ready);
            return ids;
        });
        await deleteRevisions(db, replaced).catch(() => undefined);
        return ready;
    } catch (e) {
        // The next import of this title also clears these rows, so a failed cleanup loses nothing.
        await deleteRevisions(db, [id]).catch(() => undefined);
        throw e;
    }
}

export const listDictionaries = (db: TermDictionaryDatabase) => db.dictionaries.toArray();

export async function removeDictionary(db: TermDictionaryDatabase, title: string) {
    const ids = await db.dictionaries.where('title').equals(title).primaryKeys();
    await deleteRevisions(db, ids);
}

async function readyTitles(db: TermDictionaryDatabase) {
    const ready = (await db.dictionaries.toArray()).filter((d) => d.state === 'ready');
    return new Map(ready.map((d) => [d.id, d.title]));
}

/** Reads ready revisions only; the lookup filters and orders them by the requested dictionaries. */
export async function termSource(db: TermDictionaryDatabase): Promise<TermSource> {
    const titles = await readyTitles(db);
    return {
        async get(terms) {
            const found = new Map<string, TermRow[]>();
            if (terms.length === 0) return found;
            for (const { dictionaryId, ...entry } of await db.terms.where('term').anyOf(terms).toArray()) {
                const dictionary = titles.get(dictionaryId);
                if (dictionary === undefined) continue;
                const rows = found.get(entry.term) ?? [];
                rows.push({ ...entry, dictionary });
                found.set(entry.term, rows);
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
    const titles = await readyTitles(db);
    const rows = await db.frequencies.where('term').anyOf(terms).toArray();
    return rows
        .map(({ dictionaryId, ...entry }) => ({ ...entry, dictionary: titles.get(dictionaryId) ?? '' }))
        .filter((row) => dictionaries.includes(row.dictionary))
        .sort((a, b) => dictionaries.indexOf(a.dictionary) - dictionaries.indexOf(b.dictionary));
}
