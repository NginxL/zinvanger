/** One imported dictionary: its usable revision, or the import that has none yet. */
export interface DictionaryEntry {
    readonly title: string;
    readonly revision: string;
    readonly sourceLanguage: string;
    readonly targetLanguage?: string;
    readonly attribution?: string;
    /** `failed`: an import stopped before publishing and left no usable revision. */
    readonly status: 'ready' | 'importing' | 'failed';
}

/** The dictionaries one lookup reads, in lookup order. */
export interface DictionarySelection {
    readonly language: string;
    readonly dictionaries: readonly string[];
}

/** Enabled, ready dictionaries whose source language is the track's, in the learner's order. */
export function selectDictionaries(
    settings: readonly { readonly title: string; readonly enabled: boolean }[],
    entries: readonly DictionaryEntry[],
    language: string
): DictionarySelection {
    const ready = new Map(entries.filter((e) => e.status === 'ready').map((e) => [e.title, e]));
    const dictionaries = settings
        .filter((s) => s.enabled && ready.get(s.title)?.sourceLanguage === language)
        .map((s) => s.title);
    return { language, dictionaries };
}
