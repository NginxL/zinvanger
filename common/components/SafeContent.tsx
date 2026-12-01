import { createElement, Fragment } from 'react';
import type { ReactNode } from 'react';
import type { SafeNode } from '@project/common/term-dictionary/render';

const render = (nodes: readonly SafeNode[]): ReactNode[] =>
    nodes.map((node, i) =>
        typeof node === 'string'
            ? createElement(Fragment, { key: i }, node)
            : createElement(
                  node.tag,
                  { key: i, ...node.attributes },
                  ...(node.tag === 'br' ? [] : render(node.children))
              )
    );

/** Sanitized structured content as React elements; the same nodes render the Anki field. */
export default function SafeContent({ nodes }: { readonly nodes: readonly SafeNode[] }) {
    return <>{render(nodes)}</>;
}
