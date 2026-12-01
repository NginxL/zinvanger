import { isRedirect, normalizeTerm } from '@project/common/term-dictionary/format';
import type { TermEntry, TermGloss, TermRedirect } from '@project/common/term-dictionary/format';

export interface TermRow extends TermEntry {
    readonly dictionary: string;
}

/** The storage seam: Dexie in the app, a Map in tests and probes. */
export interface TermSource {
    readonly maxTermLength?: number;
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

const WORD = /['’]?[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;

/** The one word splitter for clicks and annotations. A language that needs its own rules branches here. */
export function splitWords(text: string): Word[] {
    return [...text.matchAll(WORD)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}

function containsText(content: unknown): boolean {
    if (typeof content === 'string') return content.trim().length > 0;
    if (Array.isArray(content)) return content.some(containsText);
    return typeof content === 'object' && content !== null && 'content' in content && containsText(content.content);
}

const definitions = (row: TermRow) =>
    row.glosses.filter((g): g is DefinitionGloss => {
        if (typeof g === 'string') return containsText(g);
        if (isRedirect(g) || g.type === 'image') return false;
        return containsText(g.type === 'text' ? g.text : g.content);
    });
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

    const word = normalizeTerm(clicked.text);
    const lower = word.toLowerCase();
    const wordForms: Form[] = (lineStart(ci) ? [lower, word] : [word, lower]).map((form) => ({
        form,
        span: { start: clicked.start, end: clicked.end },
    }));
    // Contiguous runs covering the click, longest first. Punctuation between words breaks a run.
    const phrases: Form[] = [];
    const maxLength = source.maxTermLength ?? Infinity;
    const joinsPrevious = (i: number) => cue.slice(words[i - 1].end, words[i].start).trim() === '';
    let leftLength = clicked.text.length;
    for (let start = ci; start >= 0; start--) {
        if (start < ci) {
            leftLength += words[start].text.length + 1;
            if (leftLength > maxLength || !joinsPrevious(start + 1)) break;
        }
        let length = leftLength;
        for (let end = ci; end < words.length; end++) {
            if (end > ci) {
                length += words[end].text.length + 1;
                if (length > maxLength || !joinsPrevious(end)) break;
            }
            if (start === end) continue;
            const parts = words.slice(start, end + 1).map((w) => normalizeTerm(w.text));
            const span = { start: words[start].start, end: words[end].end };
            if (lineStart(start)) {
                phrases.push({ form: [parts[0].toLowerCase(), ...parts.slice(1)].join(' '), span });
            }
            phrases.push({ form: parts.join(' '), span });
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
        senses.sort(
            (a, b) =>
                Number(a.via !== undefined) - Number(b.via !== undefined) ||
                order.get(a.dictionary)! - order.get(b.dictionary)!
        );
        return { form, span, lemmas: ownLemma ? [form] : defined, senses };
    };

    const resolveDistinct = (forms: Form[]) => {
        const seen = new Set<string>();
        return forms.flatMap((f) => {
            if (seen.has(f.form)) return [];
            seen.add(f.form);
            const candidate = resolve(f);
            return candidate.senses.length > 0 ? [candidate] : [];
        });
    };
    const phraseCandidates = resolveDistinct(phrases).sort(
        (a, b) =>
            b.form.split(' ').length - a.form.split(' ').length ||
            order.get(a.senses[0].dictionary)! - order.get(b.senses[0].dictionary)!
    );
    const candidates = [
        ...phraseCandidates.filter((c) => c.senses[0].via === undefined),
        ...resolveDistinct(wordForms),
        ...phraseCandidates.filter((c) => c.senses[0].via !== undefined),
    ];
    return candidates.length > 0 ? { kind: 'found', candidates } : { kind: 'miss', word: clicked.text };
}

const senseGroup = (row: TermRow, glosses: readonly DefinitionGloss[]): SenseGroup => ({
    headword: row.term,
    dictionary: row.dictionary,
    definitionTags: row.definitionTags,
    termTags: row.termTags,
    glosses,
});
