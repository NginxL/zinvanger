import { openArchive } from '@project/common/term-dictionary/archive';
import { lookup } from '@project/common/term-dictionary/lookup';
import type { LookupRequest as MatchRequest, LookupResult } from '@project/common/term-dictionary/lookup';
import {
    importDictionary,
    listDictionaries,
    readFrequencies,
    removeDictionary,
    termSource,
    TermDictionaryDatabase,
} from '@project/common/term-dictionary/store';
import type { DictionaryRecord, FrequencyRow, ImportOptions } from '@project/common/term-dictionary/store';

export { openArchive, defaultArchiveLimits, type ArchiveLimits } from '@project/common/term-dictionary/archive';
export type { DictionaryIndex } from '@project/common/term-dictionary/format';
export { splitWords } from '@project/common/term-dictionary/lookup';
export type {
    Candidate,
    DefinitionGloss,
    LookupResult,
    SenseGroup,
    Span,
    TermRow,
    TermSource,
    Word,
} from '@project/common/term-dictionary/lookup';
export { TermDictionaryDatabase } from '@project/common/term-dictionary/store';
export type { DictionaryRecord, FrequencyRow, ImportOptions } from '@project/common/term-dictionary/store';

export interface LookupRequest extends MatchRequest {
    readonly language: string;
}

/** Imported Yomitan term dictionaries and lookups over them. */
export class TermDictionary {
    constructor(private readonly db = new TermDictionaryDatabase()) {}

    /** Throws on a malformed or oversized archive; the previous revision of the same title stays usable. */
    async import(bytes: Uint8Array, options?: ImportOptions): Promise<DictionaryRecord> {
        return importDictionary(this.db, openArchive(bytes), options);
    }

    /** Every revision, including a staging one that is importing. */
    list(): Promise<DictionaryRecord[]> {
        return listDictionaries(this.db);
    }

    remove(title: string): Promise<void> {
        return removeDictionary(this.db, title);
    }

    /** A miss is a result; a storage failure throws. */
    async lookup(request: LookupRequest): Promise<LookupResult> {
        return this.db.readReady(request.language, request.dictionaries, (ready) => lookup(termSource(ready), request));
    }

    frequencies(terms: readonly string[], dictionaries: readonly string[], language: string): Promise<FrequencyRow[]> {
        return readFrequencies(this.db, terms, dictionaries, language);
    }
}
