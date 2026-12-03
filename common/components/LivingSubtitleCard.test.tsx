import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, jest } from '@jest/globals';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import LivingSubtitleCard from '@project/common/components/LivingSubtitleCard';
import type { LivingSubtitleAction } from '@project/common/components/LivingSubtitleCard';
import en from '@project/common/locales/en.json';
import type { SenseSelection } from '@project/common/living-subtitle/living-subtitle-controller';
import type { LookupResult } from '@project/common/term-dictionary';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sense = (headword: string, dictionary: string, glosses: unknown[], via?: string) => ({
    headword,
    via,
    dictionary,
    definitionTags: 'verb',
    termTags: '',
    glosses: glosses as never,
});

const lookup: LookupResult = {
    kind: 'found',
    candidates: [
        {
            form: 'ging',
            span: { start: 4, end: 8 },
            lemmas: ['gaan'],
            senses: [
                sense(
                    'gaan',
                    'wty-nl-nl',
                    [
                        {
                            type: 'structured-content',
                            content: [
                                { tag: 'ol', content: [{ tag: 'li', content: 'zich verplaatsen' }] },
                                {
                                    tag: 'details',
                                    content: [{ tag: 'summary', content: '1 voorbeeld' }, 'Ik ga naar huis.'],
                                },
                            ],
                        },
                    ],
                    'ging'
                ),
                sense('gaan', 'wty-nl-en', ['to go'], 'ging'),
            ],
        },
        {
            form: 'ging na',
            span: { start: 4, end: 11 },
            lemmas: ['nagaan'],
            senses: [sense('nagaan', 'wty-nl-en', ['to check'], 'ging na')],
        },
    ],
};

it('shows the best ranked match per dictionary and keeps alternate selections when collapsed', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onAction = jest.fn<(action: LivingSubtitleAction) => void>();
    const render = (sense: number, candidate = 0, included?: readonly SenseSelection[]) =>
        act(async () =>
            root.render(
                <I18nextProvider i18n={i18n}>
                    <LivingSubtitleCard
                        word="ging"
                        definition={{ status: 'success', lookup, selected: { candidate, sense }, included }}
                        mining={{ status: 'idle' }}
                        known={{ status: 'idle' }}
                        onAction={onAction}
                    />
                </I18nextProvider>
            )
        );
    await render(0);
    const visibleMeanings = () => [...container.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]')];
    const toggle = () => container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    const radios = visibleMeanings();
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(radios[0].textContent).toContain('via ging');
    expect(radios[0].textContent).toContain('wty-nl-nl');
    expect(radios[0].querySelector('details summary')?.textContent).toBe('1 voorbeeld');
    expect(radios[1].textContent).toContain('wty-nl-en');
    expect(container.querySelector('strong')?.textContent).toBe('ging → gaan');
    expect(container.querySelector('[title="wty-nl-nl"]')?.textContent).toBe('wty-nl-nl');

    await act(async () => radios[1].click());
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 });
    await act(async () => radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 });
    await act(async () => radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 }); // wraps around
    await render(1);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(container.querySelector('[title="wty-nl-en"]')?.textContent).toBe('wty-nl-en');
    expect(toggle().textContent).toBe('All meanings');
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const expanded = visibleMeanings();
    expect(expanded).toHaveLength(3);
    await act(async () => expanded[2].click());
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 1, sense: 0 });
    await render(0, 1);
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    const collapsed = visibleMeanings();
    expect(collapsed.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(collapsed[1].textContent).toContain('to check');

    const button = (label: string) =>
        [...container.querySelectorAll('button')].find(
            (item) => (item.getAttribute('aria-label') ?? item.textContent) === label
        )!;
    await act(async () => button('Add · gaan · wty-nl-nl').click());
    expect(onAction).toHaveBeenLastCalledWith({ type: 'toggle-sense', candidate: 0, sense: 0 });
    await render(0, 1, [
        { candidate: 1, sense: 0 },
        { candidate: 0, sense: 0 },
    ]);
    expect(button('Mine 2 meanings').disabled).toBe(false);
    await act(async () => button('Show selected').click());
    expect(visibleMeanings()).toHaveLength(2);
    expect(button('Remove · gaan · wty-nl-nl')).toBeDefined();
    expect(button('Remove · nagaan · wty-nl-en')).toBeDefined();
    await act(async () => button('Mine 2 meanings').click());
    expect(onAction).toHaveBeenLastCalledWith('mine');

    const remove = button('Remove · nagaan · wty-nl-en');
    remove.focus();
    await act(async () => remove.click());
    await render(0, 1, [{ candidate: 0, sense: 0 }]);
    expect(document.activeElement).toBe(container.querySelector('[role="radiogroup"]'));
    const [remaining] = visibleMeanings();
    await act(async () => remaining.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 0 });
    act(() => root.unmount());
});
