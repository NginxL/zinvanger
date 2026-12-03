import { glossesHtml, nodesToHtml, sanitize, senseHtml } from '@project/common/term-dictionary/render';

// The shape WTY uses: a sense list, then examples and attribution inside `details`.
const wty = {
    type: 'structured-content' as const,
    content: [
        { tag: 'ol', data: { content: 'glosses' }, content: [{ tag: 'li', content: 'duidt bevestiging aan' }] },
        {
            tag: 'details',
            data: { content: 'details-entry-examples' },
            content: [
                { tag: 'summary', content: '1 voorbeeld' },
                { tag: 'div', data: { content: 'example-sentence' }, content: 'Heeft hij dat gezegd? Ja.' },
            ],
        },
        {
            tag: 'div',
            data: { content: 'attribution' },
            content: [{ tag: 'a', href: 'https://en.wiktionary.org/wiki/ja', content: 'Wiktionary' }, ', CC BY-SA'],
        },
    ],
};

describe('structured-content renderer', () => {
    it('keeps WTY examples and attribution, and the link text without the link', () => {
        expect(senseHtml({ glosses: [wty] })).toBe(
            '<ol><li>duidt bevestiging aan</li></ol>' +
                '<details><summary>1 voorbeeld</summary><div>Heeft hij dat gezegd? Ja.</div></details>' +
                '<div>Wiktionary, CC BY-SA</div>'
        );
    });

    it('mines only the meanings: no preamble, examples or footer, and a one-item list is unwrapped', () => {
        expect(glossesHtml({ glosses: [wty] })).toBe('duidt bevestiging aan');
        const leven = {
            type: 'structured-content' as const,
            content: {
                tag: 'div',
                content: [
                    { tag: 'div', data: { content: 'preamble' }, content: [{ tag: 'details', content: 'Etymology' }] },
                    {
                        tag: 'ol',
                        data: { content: 'glosses' },
                        content: [
                            {
                                tag: 'li',
                                content: {
                                    tag: 'div',
                                    content: ['to live', { tag: 'details', content: 'Ik wil leven' }],
                                },
                            },
                            { tag: 'li', content: { tag: 'div', content: ['to be alive'] } },
                        ],
                    },
                    { tag: 'div', data: { content: 'backlink' }, content: [{ tag: 'a', content: 'Wiktionary' }] },
                ],
            },
        };
        expect(glossesHtml({ glosses: [leven] })).toBe(
            '<div><ol><li><div>to live</div></li><li><div>to be alive</div></li></ol></div>'
        );
    });

    it('numbers several glosses, and escapes plain text', () => {
        expect(senseHtml({ glosses: ['to go', { type: 'text', text: 'a <b> & "c"\nd' }] })).toBe(
            '<ol><li>to go</li><li>a &lt;b&gt; &amp; &quot;c&quot;<br>d</li></ol>'
        );
    });

    it('drops scripts, handlers, styles, images, frames, javascript links and bad attributes', () => {
        const hostile = [
            { tag: 'script', content: 'alert(1)' },
            { tag: 'img', path: 'x.png', src: 'https://evil.example/pixel.png' },
            { tag: 'iframe', src: 'https://evil.example' },
            { tag: 'span', style: { background: 'url(https://evil.example)' }, onclick: 'alert(1)', content: 'kept' },
            { tag: 'a', href: 'javascript:alert(1)', content: 'link text' },
            { tag: 'td', colSpan: '2" onmouseover="alert(1)', rowSpan: 3, content: 'cell' },
            { tag: '__proto__', content: 'x' },
            { tag: 'toString', content: 'x' },
            '<img src=x onerror=alert(1)>',
        ];
        const html = nodesToHtml(sanitize(hostile));
        expect(html).toBe('<span>kept</span>link text<td rowspan="3">cell</td>&lt;img src=x onerror=alert(1)&gt;');
    });

    it('stops at a nesting depth instead of overflowing the stack', () => {
        let deep: unknown = 'bottom';
        for (let i = 0; i < 10_000; i++) deep = { tag: 'span', content: deep };
        expect(nodesToHtml(sanitize(deep))).not.toContain('bottom');
    });
});
