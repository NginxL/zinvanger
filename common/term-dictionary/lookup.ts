import { isRedirect } from '@project/common/term-dictionary/format';
import type { TermEntry, TermGloss, TermRedirect } from '@project/common/term-dictionary/format';

export interface TermRow extends TermEntry {
    readonly dictionary: string;
}

/** The storage seam: Dexie in the app, a Map in tests and probes. */
export interface TermSource {
    get(terms: readonly string[]): Promise<ReadonlyMap<string, readonly TermRow[]>>;
}

/** UTF-16 offsets into the cue. */
export interface Span {
    readonly start: number;
    readonly end: number;
}

export interface Word extends Span {
    readonly text: string;
}

export interface LookupRequest {
    readonly cue: string;
    /** The clicked word. Only `start` picks it; the cue supplies the phrases around it. */
    readonly span: Span;
    /** Titles in display order, already filtered to the track's language. */
    readonly dictionaries: readonly string[];
}

export type DefinitionGloss = Exclude<TermGloss, TermRedirect>;

export interface SenseGroup {
    readonly headword: string;
    /** The clicked form, when these senses come from following its deinflection gloss. */
    readonly via?: string;
    readonly dictionary: string;
    readonly definitionTags: string;
    readonly termTags: string;
    readonly glosses: readonly DefinitionGloss[];
}

export interface Candidate {
    readonly form: string;
    readonly span: Span;
    /** The form itself when it has definitions, otherwise its defined targets. Known marks the selected sense's headword instead. */
    readonly lemmas: readonly string[];
    readonly senses: readonly SenseGroup[];
}

export type LookupResult =
    | { readonly kind: 'found'; readonly candidates: readonly Candidate[] }
    | { readonly kind: 'miss'; readonly word: string };

const MAX_PHRASE_WORDS = 5;
const WORD = /['’]?[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

/** The one word splitter for clicks and annotations. A language that needs its own rules branches here. */
export function splitWords(text: string): Word[] {
    return [...text.matchAll(WORD)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}

const normalize = (word: string) => word.replace(/’/g, "'");
const definitions = (row: TermRow) => row.glosses.filter((g): g is DefinitionGloss => !isRedirect(g));
const hasDefinitions = (rows: readonly TermRow[]) => rows.some((row) => definitions(row).length > 0);

interface Form {
    readonly form: string;
    readonly span: Span;
}

export async function lookup(source: TermSource, { cue, span, dictionaries }: LookupRequest): Promise<LookupResult> {
    const words = splitWords(cue);
    const ci = words.findIndex((w) => span.start >= w.start && span.start < w.end);
    if (ci < 0) return { kind: 'miss', word: cue.slice(span.start, span.end) };
    const clicked = words[ci];
    const lineStart = (i: number) => i === 0 || cue.slice(words[i - 1].end, words[i].start).includes('\n');

    const word = normalize(clicked.text);
    const lower = word.toLowerCase();
    const wordForms: Form[] = (lineStart(ci) ? [lower, word] : [word, lower]).map((form) => ({
        form,
        span: { start: clicked.start, end: clicked.end },
    }));
    // Contiguous runs covering the click, longest first. Punctuation between words breaks a run.
    const phrases: Form[] = [];
    for (let length = MAX_PHRASE_WORDS; length >= 2; length--) {
        for (let s = Math.max(0, ci - length + 1); s <= ci && s + length <= words.length; s++) {
            const run = words.slice(s, s + length);
            if (run.some((w, k) => k > 0 && cue.slice(run[k - 1].end, w.start).trim() !== '')) continue;
            const parts = run.map((w) => normalize(w.text));
            const phraseSpan = { start: run[0].start, end: run[length - 1].end };
            if (lineStart(s)) {
                phrases.push({ form: [parts[0].toLowerCase(), ...parts.slice(1)].join(' '), span: phraseSpan });
            }
            phrases.push({ form: parts.join(' '), span: phraseSpan });
        }
    }

    const order = new Map(dictionaries.map((title, i) => [title, i]));
    const rowsByForm = new Map<string, TermRow[]>();
    const read = async (terms: string[]) => {
        for (const [term, rows] of await source.get(terms)) {
            rowsByForm.set(
                term,
                rows.filter((row) => order.has(row.dictionary))
            );
        }
    };
    const queried = new Set([...wordForms, ...phrases].map((f) => f.form));
    await read([...queried]);
    const rowsOf = (term: string) => rowsByForm.get(term) ?? [];
    const targets = new Set(
        [...rowsByForm.values()].flatMap((rows) =>
            rows.flatMap((row) => row.glosses.filter(isRedirect).map((g) => g[0]))
        )
    );
    const unread = [...targets].filter((t) => !queried.has(t));
    if (unread.length > 0) await read(unread);

    const resolve = ({ form, span }: Form): Candidate => {
        const senses: SenseGroup[] = [];
        const redirects: string[] = [];
        for (const row of rowsOf(form)) {
            const glosses = definitions(row);
            if (glosses.length > 0) senses.push(senseGroup(row, glosses));
            for (const gloss of row.glosses) {
                if (isRedirect(gloss) && gloss[0] !== form && !redirects.includes(gloss[0])) redirects.push(gloss[0]);
            }
        }
        const ownLemma = senses.length > 0;
        // One step only: a target that itself only redirects, or does not exist, is dropped.
        const defined = redirects.filter((t) => hasDefinitions(rowsOf(t)));
        for (const target of defined) {
            for (const row of rowsOf(target)) {
                const glosses = definitions(row);
                if (glosses.length > 0) senses.push({ ...senseGroup(row, glosses), via: form });
            }
        }
        senses.sort((a, b) => order.get(a.dictionary)! - order.get(b.dictionary)!);
        return { form, span, lemmas: ownLemma ? [form] : defined, senses };
    };

    const ownPhrase = (p: Form) => hasDefinitions(rowsOf(p.form));
    const ranked = [...phrases.filter(ownPhrase), ...wordForms, ...phrases.filter((p) => !ownPhrase(p))];
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    for (const form of ranked) {
        if (seen.has(form.form)) continue;
        seen.add(form.form);
        const candidate = resolve(form);
        if (candidate.senses.length > 0) candidates.push(candidate);
    }
    return candidates.length > 0 ? { kind: 'found', candidates } : { kind: 'miss', word: clicked.text };
}

const senseGroup = (row: TermRow, glosses: readonly DefinitionGloss[]): SenseGroup => ({
    headword: row.term,
    dictionary: row.dictionary,
    definitionTags: row.definitionTags,
    termTags: row.termTags,
    glosses,
});
