import { isRecord } from '@project/common/term-dictionary/format';
import type { DefinitionGloss } from '@project/common/term-dictionary/lookup';

export const contentKind = (node: Record<string, unknown>) => (isRecord(node.data) ? node.data.content : undefined);

// WTY's grammatical labels; topic, register, usage and archaism labels say when a meaning applies, so they stay.
const grammarLabels = new Set(['grammar', 'number', 'partOfSpeech', 'transitivity', 'definiteness', 'morphology']);

/** Grammar and etymology sections and grammatical labels, which the word card hides unless asked. */
export const isDictionaryDetail = (node: Record<string, unknown>) => {
    const kind = contentKind(node);
    if (kind === 'tag') {
        const category = isRecord(node.data) ? node.data.category : undefined;
        return typeof category === 'string' && (grammarLabels.has(category) || category.startsWith('gender'));
    }
    return typeof kind === 'string' && /^(?:details-entry-)?(?:etymology|grammar)(?:$|-)/i.test(kind);
};

export function isUsageNote(node: Record<string, unknown>): boolean {
    const first = Array.isArray(node.content) ? node.content[0] : node.content;
    return node.tag === 'li' && typeof first === 'string' && /^(?:note|opmerking):/i.test(first.trim());
}

// WTY puts subsenses in an unmarked list directly inside the parent sense.
function splitSubSenses(item: Record<string, unknown>, depth: number): Record<string, unknown>[] {
    if (depth >= 32 || !Array.isArray(item.content)) return [item];
    const main: unknown[] = [];
    const nested: Record<string, unknown>[] = [];
    for (const part of item.content) {
        if (isRecord(part) && part.tag === 'ul' && Array.isArray(part.content)) {
            const items = part.content.filter((child) => isRecord(child) && child.tag === 'li');
            if (items.length > 0) {
                const notes = items.filter(isUsageNote);
                if (notes.length > 0) main.push({ ...part, content: notes });
                for (const child of items) {
                    if (!isUsageNote(child)) nested.push(...splitSubSenses(child, depth + 1));
                }
                continue;
            }
        }
        main.push(part);
    }
    if (nested.length === 0) return [item];
    return main.length > 0 ? [{ ...item, content: main }, ...nested] : nested;
}

/** Split WTY's marked sense list, keeping the surrounding attribution and each sense's own examples. */
function splitSenseList(content: unknown, depth = 0): unknown[] {
    if (depth >= 32) return [content];
    if (Array.isArray(content)) {
        for (const [index, node] of content.entries()) {
            const parts = splitSenseList(node, depth + 1);
            if (parts.length > 1) {
                return parts.map((part) => [...content.slice(0, index), part, ...content.slice(index + 1)]);
            }
        }
    } else if (isRecord(content)) {
        if (content.tag === 'ol' && contentKind(content) === 'glosses' && Array.isArray(content.content)) {
            const items = content.content.filter((item) => isRecord(item) && item.tag === 'li');
            const senses = items.flatMap((item) => splitSubSenses(item, depth + 1));
            if (senses.length > 1) return senses.map((item) => ({ ...content, content: [item] }));
        }
        if (content.tag === 'div') {
            return splitSenseList(content.content, depth + 1).map((part) => ({ ...content, content: part }));
        }
    }
    return [content];
}

export const splitGloss = (gloss: DefinitionGloss): DefinitionGloss[] =>
    typeof gloss === 'string' || gloss.type === 'text'
        ? [gloss]
        : splitSenseList(gloss.content).map((content) => ({ ...gloss, content }));

/** Read definition text and source-language examples separately. Ignore labels, translations and attribution. */
export function contextText(gloss: DefinitionGloss): { definition: string; examples: string[] } {
    if (typeof gloss === 'string' || gloss.type === 'text') {
        return { definition: typeof gloss === 'string' ? gloss : gloss.text, examples: [] };
    }
    const examples: string[] = [];
    const read = (content: unknown, depth: number): string => {
        if (typeof content === 'string') return content;
        if (depth >= 32) return '';
        if (Array.isArray(content)) return content.map((node) => read(node, depth + 1)).join(' ');
        if (!isRecord(content) || isDictionaryDetail(content) || isUsageNote(content)) return '';
        const kind = contentKind(content);
        if (kind === 'tags') return '';
        if (kind === 'example-sentence-a') {
            examples.push(read(content.content, depth + 1));
            return '';
        }
        if (
            kind === 'example-sentence-b' ||
            kind === 'example-sentence-c' ||
            kind === 'preamble' ||
            kind === 'backlink' ||
            kind === 'related-words' ||
            kind === 'attribution' ||
            content.tag === 'summary'
        ) {
            return '';
        }
        return read(content.content, depth + 1);
    };
    return { definition: read(gloss.content, 0), examples };
}
