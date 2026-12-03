import type { SettingsProvider } from '@project/common/settings';
// No runtime import of the store: content scripts use this module and must not bundle Dexie.
import type { LookupResult, Span, TermDictionary, WordAnalysis } from '@project/common/term-dictionary';
import { selectDictionaries } from '@project/common/term-dictionary/selection';
import type { DictionaryEntry } from '@project/common/term-dictionary/selection';
import { asbError } from '@project/common/util/log';

export interface BuiltInLookupRequest {
    readonly cue: string;
    readonly span: Span;
    /** The track's subtitle language. */
    readonly language: string;
}

export interface BuiltInAnalyzeRequest {
    readonly words: readonly string[];
    readonly language: string;
}

/** Imported dictionaries as one environment reaches them: its own store, or the extension's through messages. */
export interface TermDictionaryClient {
    /** Where imports live, so settings can say which store a dictionary is in. */
    readonly location: 'app' | 'extension';
    list(): Promise<DictionaryEntry[]>;
    /** A miss is a result; rejects with a `livingSubtitle.error` key. */
    lookup(request: BuiltInLookupRequest): Promise<LookupResult>;
    /** One analysis per word, for annotations and the Anki cache. Rejects like `lookup`. */
    analyze(request: BuiltInAnalyzeRequest): Promise<WordAnalysis[]>;
    /** Present where this environment owns the store and so can import and remove. */
    readonly store?: TermDictionary;
}

const unavailable = (error: unknown): never => {
    asbError('term-dictionary', 'Built-in lookup failed:', error);
    throw new Error('builtInUnavailable');
};

/** The store owner's client: lookups use the profile's dictionary order and switches. */
export const localTermDictionaryClient = (
    store: TermDictionary,
    settings: Pick<SettingsProvider, 'getSingle'>,
    location: TermDictionaryClient['location']
): TermDictionaryClient => ({
    location,
    store,
    list: () => store.list(),
    async lookup({ cue, span, language }) {
        const selection = await selectionFor(store, settings, language);
        return store.lookup({ cue, span, ...selection }).catch(unavailable);
    },
    async analyze({ words, language }) {
        const selection = await selectionFor(store, settings, language);
        return store.analyze(words, selection).catch(unavailable);
    },
});

async function selectionFor(store: TermDictionary, settings: Pick<SettingsProvider, 'getSingle'>, language: string) {
    if (!language) throw new Error('noBuiltInLanguage');
    const [enabled, entries] = await Promise.all([settings.getSingle('termDictionaries'), store.list()]).catch(
        unavailable
    );
    const selection = selectDictionaries(enabled, entries, language);
    if (selection.dictionaries.length === 0) throw new Error('noBuiltInDictionary');
    return selection;
}

/** Errors cross extension messaging as data. */
export type TermDictionaryResponse<T> = { readonly result: T } | { readonly error: string };

export const respondWith = <T>(work: Promise<T>): Promise<TermDictionaryResponse<T>> =>
    work.then(
        (result) => ({ result }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) })
    );

/** No response means the extension did not answer. */
export const unwrapResponse = <T>(response: TermDictionaryResponse<T> | undefined): T => {
    if (!response) throw new Error('builtInUnavailable');
    if ('error' in response) throw new Error(response.error);
    return response.result;
};
