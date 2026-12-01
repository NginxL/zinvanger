// Yomitan dictionary format 3: https://github.com/yomidevs/yomitan/blob/master/docs/making-yomitan-dictionaries.md

/** A deinflection redirect: the clicked form is an inflection of `lemma`. */
export type TermRedirect = readonly [lemma: string, rules: readonly string[]];

/** Structured content stays untrusted data; the renderer validates it as it renders. */
export type TermGloss =
    | string
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'structured-content'; readonly content: unknown }
    | { readonly type: 'image'; readonly path: string; readonly [key: string]: unknown }
    | TermRedirect;

export interface DictionaryIndex {
    readonly title: string;
    readonly revision: string;
    readonly sourceLanguage?: string;
    readonly targetLanguage?: string;
    readonly attribution?: string;
    readonly frequencyMode?: 'occurrence-based' | 'rank-based';
}

export interface TermEntry {
    readonly term: string;
    readonly reading: string;
    readonly definitionTags: string;
    readonly rules: string;
    readonly score: number;
    readonly glosses: readonly TermGloss[];
    readonly sequence: number;
    readonly termTags: string;
}

export interface FrequencyEntry {
    readonly term: string;
    readonly reading?: string;
    /** Missing when the dictionary gives only a display string that does not start with a number. */
    readonly value?: number;
    readonly displayValue?: string;
}

export const normalizeTerm = (term: string) => term.replace(/’/g, "'");

export const isRedirect = (gloss: TermGloss): gloss is TermRedirect => Array.isArray(gloss);

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const optionalString = (value: unknown, field: string) => {
    if (value === undefined || typeof value === 'string') return value;
    throw new Error(`index.json: "${field}" must be a string`);
};

export function parseIndex(json: unknown): DictionaryIndex {
    if (!isRecord(json)) throw new Error('index.json must be a JSON object');
    const format = json.format ?? json.version;
    if (format !== 3) {
        throw new Error(`index.json: dictionary format ${String(format)} is not supported; export it as format 3`);
    }
    const { title, revision, frequencyMode } = json;
    if (typeof title !== 'string' || title === '') throw new Error('index.json: "title" is missing');
    if (typeof revision !== 'string' || revision === '') throw new Error('index.json: "revision" is missing');
    if (frequencyMode !== undefined && frequencyMode !== 'occurrence-based' && frequencyMode !== 'rank-based') {
        throw new Error(`index.json: unknown "frequencyMode" ${JSON.stringify(frequencyMode)}`);
    }
    return {
        title,
        revision,
        sourceLanguage: optionalString(json.sourceLanguage, 'sourceLanguage'),
        targetLanguage: optionalString(json.targetLanguage, 'targetLanguage'),
        attribution: optionalString(json.attribution, 'attribution'),
        frequencyMode,
    };
}

/** Returns the gloss, `undefined` for an unknown gloss type to ignore, or throws on a malformed one. */
function parseGloss(gloss: unknown): TermGloss | undefined {
    if (typeof gloss === 'string') return gloss;
    if (Array.isArray(gloss)) {
        const [lemma, rules] = gloss;
        if (
            gloss.length === 2 &&
            typeof lemma === 'string' &&
            Array.isArray(rules) &&
            rules.every((r) => typeof r === 'string')
        ) {
            return [normalizeTerm(lemma), rules];
        }
        throw new Error('a deinflection gloss must be [lemma, [rules]]');
    }
    if (!isRecord(gloss) || typeof gloss.type !== 'string') throw new Error('a gloss must be a string or an object');
    switch (gloss.type) {
        case 'text':
            if (typeof gloss.text !== 'string') throw new Error('a text gloss needs "text"');
            return gloss as TermGloss;
        case 'structured-content':
            if (!('content' in gloss)) throw new Error('a structured-content gloss needs "content"');
            return gloss as TermGloss;
        case 'image':
            if (typeof gloss.path !== 'string') throw new Error('an image gloss needs "path"');
            return gloss as TermGloss;
        default:
            return undefined;
    }
}

const rowError = (bank: string, i: number, message: string) => new Error(`${bank} row ${i + 1}: ${message}`);

export function parseTermBank(json: unknown, bank: string): TermEntry[] {
    if (!Array.isArray(json)) throw new Error(`${bank} must be a JSON array`);
    const entries: TermEntry[] = [];
    json.forEach((row: unknown, i) => {
        if (!Array.isArray(row) || row.length < 8) throw rowError(bank, i, 'expected 8 fields');
        const [term, reading, definitionTags, rules, score, glosses, sequence, termTags] = row;
        if (typeof term !== 'string' || term === '') throw rowError(bank, i, 'term must be a non-empty string');
        if (typeof reading !== 'string') throw rowError(bank, i, 'reading must be a string');
        if (definitionTags !== null && typeof definitionTags !== 'string') {
            throw rowError(bank, i, 'definition tags must be a string or null');
        }
        if (typeof rules !== 'string') throw rowError(bank, i, 'rules must be a string');
        if (typeof score !== 'number') throw rowError(bank, i, 'score must be a number');
        if (!Array.isArray(glosses)) throw rowError(bank, i, 'glosses must be an array');
        if (typeof sequence !== 'number') throw rowError(bank, i, 'sequence must be a number');
        if (typeof termTags !== 'string') throw rowError(bank, i, 'term tags must be a string');
        const parsed: TermGloss[] = [];
        for (const gloss of glosses) {
            try {
                const g = parseGloss(gloss);
                if (g !== undefined) parsed.push(g);
            } catch (e) {
                throw rowError(bank, i, (e as Error).message);
            }
        }
        if (parsed.length === 0) return;
        entries.push({
            term: normalizeTerm(term),
            reading,
            definitionTags: definitionTags ?? '',
            rules,
            score,
            glosses: parsed,
            sequence,
            termTags,
        });
    });
    return entries;
}

function parseFrequency(data: unknown): Omit<FrequencyEntry, 'term'> | undefined {
    if (typeof data === 'number') return { value: data };
    // Yomitan also reads a number out of a display string such as `7★`.
    if (typeof data === 'string') {
        const leading = /^\d+/.exec(data);
        return leading ? { value: Number(leading[0]), displayValue: data } : { displayValue: data };
    }
    if (!isRecord(data)) return undefined;
    if (typeof data.value === 'number') {
        return typeof data.displayValue === 'string'
            ? { value: data.value, displayValue: data.displayValue }
            : { value: data.value };
    }
    if (typeof data.displayValue === 'string') return parseFrequency(data.displayValue);
    if (typeof data.reading === 'string') {
        const inner = parseFrequency(data.frequency);
        return inner && { ...inner, reading: data.reading };
    }
    return undefined;
}

/** Reads `freq` rows; other meta modes (`pitch`, `ipa`) are ignored. */
export function parseTermMetaBank(json: unknown, bank: string): FrequencyEntry[] {
    if (!Array.isArray(json)) throw new Error(`${bank} must be a JSON array`);
    const entries: FrequencyEntry[] = [];
    json.forEach((row: unknown, i) => {
        if (!Array.isArray(row) || row.length < 3) throw rowError(bank, i, 'expected [term, mode, data]');
        const [term, mode, data] = row;
        if (typeof term !== 'string' || term === '') throw rowError(bank, i, 'term must be a non-empty string');
        if (mode !== 'freq') return;
        const frequency = parseFrequency(data);
        if (!frequency) throw rowError(bank, i, 'frequency must be a number, a string or {value}');
        entries.push({ term: normalizeTerm(term), ...frequency });
    });
    return entries;
}
