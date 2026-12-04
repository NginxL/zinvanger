import { isRecord } from '@project/common/term-dictionary/format';
import { contentKind, isDictionaryDetail, isUsageNote } from '@project/common/term-dictionary/gloss-content';
import type { DefinitionGloss, SenseGroup } from '@project/common/term-dictionary/lookup';

/**
 * The structured-content elements a meaning may render, each with the attributes it keeps. One table serves the word
 * card and the Anki field. Anything else is dropped with its content: scripts, styles, images, links (their text
 * stays), event handlers and remote resources never render.
 */
const allowed = {
    br: [],
    ruby: [],
    rt: [],
    rp: [],
    table: [],
    thead: [],
    tbody: [],
    tfoot: [],
    tr: [],
    td: ['colSpan', 'rowSpan'],
    th: ['colSpan', 'rowSpan'],
    span: [],
    div: [],
    ol: [],
    ul: [],
    li: [],
    details: [],
    summary: [],
} as const satisfies Record<string, readonly ('colSpan' | 'rowSpan')[]>;

export type SafeTag = keyof typeof allowed;

export type SafeNode =
    | string
    | { readonly tag: SafeTag; readonly attributes: Readonly<Record<string, number>>; readonly children: SafeNode[] };

// Yomitan links are lookups (`?query=…`) or web pages; neither is followed from a card, so they render as text.
const textOnly = new Set(['a']);
const maxDepth = 32;

const isSafeTag = (tag: unknown): tag is SafeTag => typeof tag === 'string' && Object.hasOwn(allowed, tag);

// WTY's extras around the meanings: grammar and etymology (preamble), labels such as "count" (tags), the source footer.
const extraContent = new Set(['preamble', 'tags', 'backlink', 'attribution', 'related-words']);
// Containers that only hold details, dropped in brief when nothing in them is kept.
const detailContainers = new Set(['preamble', 'tags']);
// The source footer and cross-references, dropped in brief.
const footerContent = new Set(['backlink', 'attribution', 'related-words']);

/**
 * How much of a meaning renders. `full` keeps everything; `brief`, the word card's default, drops grammar, etymology,
 * grammatical labels, examples, usage notes, the source footer and one-item list numbering; `glosses`, for mining, keeps just the meanings: it drops `details` (examples, grammar, etymology),
 * the extras above and the elements they leave empty.
 */
export type Detail = 'full' | 'brief' | 'glosses';

/** Untrusted structured content as nodes of allowed elements; every renderer renders only these. */
export function sanitize(content: unknown, depth = 0, detail: Detail = 'full'): SafeNode[] {
    if (typeof content === 'string') return [content];
    if (Array.isArray(content)) return content.flatMap((child) => sanitize(child, depth, detail));
    if (depth >= maxDepth || !isRecord(content)) return [];
    if (detail === 'brief' && isDictionaryDetail(content)) return [];
    // Brief shows only the meaning: examples and usage notes stay behind the details setting.
    if (detail === 'brief' && (content.tag === 'details' || isUsageNote(content))) return [];
    const { tag, content: children } = content;
    if (typeof tag === 'string' && textOnly.has(tag)) return sanitize(children, depth + 1, detail);
    if (!isSafeTag(tag)) return [];
    const dataContent = contentKind(content);
    const glossesOnly = detail === 'glosses';
    if (glossesOnly) {
        if (
            tag === 'details' ||
            isUsageNote(content) ||
            (typeof dataContent === 'string' && extraContent.has(dataContent))
        ) {
            return [];
        }
    }
    const brief = detail === 'brief';
    if (brief && typeof dataContent === 'string' && footerContent.has(dataContent)) return [];
    const kept = sanitize(children, depth + 1, detail);
    if (brief && typeof dataContent === 'string' && detailContainers.has(dataContent)) {
        if (kept.length === 0) return [];
    }
    if (glossesOnly && tag !== 'br' && kept.length === 0) return [];
    if (glossesOnly || brief) {
        // A one-item list is just the meaning.
        if (
            (tag === 'ol' || tag === 'ul') &&
            kept.length === 1 &&
            typeof kept[0] !== 'string' &&
            kept[0].tag === 'li'
        ) {
            return kept[0].children;
        }
    }
    const attributes: Record<string, number> = {};
    for (const name of allowed[tag]) {
        const value = content[name];
        if (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1000) {
            attributes[name] = value as number;
        }
    }
    return [{ tag, attributes, children: kept }];
}

export const glossNodes = (gloss: DefinitionGloss, detail: Detail = 'full'): SafeNode[] =>
    typeof gloss === 'string' ? [gloss] : gloss.type === 'text' ? [gloss.text] : sanitize(gloss.content, 0, detail);

/** A meaning's glosses: one renders as is, several as a numbered list. */
export const senseNodes = ({ glosses }: Pick<SenseGroup, 'glosses'>, detail: Detail = 'full'): SafeNode[] => {
    const items = glosses.map((gloss) => glossNodes(gloss, detail)).filter((nodes) => nodes.length > 0);
    if (items.length < 2) return items[0] ?? [];
    return [
        { tag: 'ol', attributes: {}, children: items.map((children) => ({ tag: 'li', attributes: {}, children })) },
    ];
};

const escapeHtml = (text: string) =>
    text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function nodesToHtml(nodes: readonly SafeNode[]): string {
    return nodes
        .map((node) => {
            if (typeof node === 'string') return escapeHtml(node).replace(/\n/g, '<br>');
            const attributes = Object.entries(node.attributes)
                .map(([name, value]) => ` ${name.toLowerCase()}="${value}"`)
                .join('');
            return node.tag === 'br' ? '<br>' : `<${node.tag}${attributes}>${nodesToHtml(node.children)}</${node.tag}>`;
        })
        .join('');
}

/** The meaning as Anki field HTML. */
export const senseHtml = (sense: Pick<SenseGroup, 'glosses'>) => nodesToHtml(senseNodes(sense));

/** Only the meaning as Anki field HTML, for mining: no examples, grammar, etymology or source links. */
export const glossesHtml = (sense: Pick<SenseGroup, 'glosses'>) => nodesToHtml(senseNodes(sense, 'glosses'));

const nodesText = (nodes: readonly SafeNode[]): string =>
    nodes.map((node) => (typeof node === 'string' ? node : ` ${nodesText(node.children)} `)).join('');

/** A meaning as one line of plain text, for the gloss annotation above a word. */
export const glossText = (gloss: DefinitionGloss) =>
    nodesText(glossNodes(gloss, 'glosses')).replace(/\s+/g, ' ').trim();
