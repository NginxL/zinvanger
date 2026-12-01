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

/** Untrusted structured content as nodes of allowed elements; every renderer renders only these. */
export function sanitize(content: unknown, depth = 0): SafeNode[] {
    if (typeof content === 'string') return [content];
    if (Array.isArray(content)) return content.flatMap((child) => sanitize(child, depth));
    if (depth >= maxDepth || typeof content !== 'object' || content === null) return [];
    const { tag, content: children } = content as { tag?: unknown; content?: unknown };
    if (typeof tag === 'string' && textOnly.has(tag)) return sanitize(children, depth + 1);
    if (!isSafeTag(tag)) return [];
    const attributes: Record<string, number> = {};
    for (const name of allowed[tag]) {
        const value = (content as Record<string, unknown>)[name];
        if (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 1000) {
            attributes[name] = value as number;
        }
    }
    return [{ tag, attributes, children: sanitize(children, depth + 1) }];
}

export const glossNodes = (gloss: DefinitionGloss): SafeNode[] =>
    typeof gloss === 'string' ? [gloss] : gloss.type === 'text' ? [gloss.text] : sanitize(gloss.content);

/** A meaning's glosses: one renders as is, several as a numbered list. */
export const senseNodes = ({ glosses }: Pick<SenseGroup, 'glosses'>): SafeNode[] =>
    glosses.length === 1
        ? glossNodes(glosses[0])
        : [
              {
                  tag: 'ol',
                  attributes: {},
                  children: glosses.map((gloss) => ({ tag: 'li', attributes: {}, children: glossNodes(gloss) })),
              },
          ];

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
