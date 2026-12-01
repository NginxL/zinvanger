import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, jest } from '@jest/globals';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import LivingSubtitleCard from '@project/common/components/LivingSubtitleCard';
import type { LivingSubtitleAction } from '@project/common/components/LivingSubtitleCard';
import en from '@project/common/locales/en.json';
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
    ],
};

it('lists every meaning with its dictionary and examples, and selects by click or arrow key', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onAction = jest.fn<(action: LivingSubtitleAction) => void>();
    await act(async () =>
        root.render(
            <I18nextProvider i18n={i18n}>
                <LivingSubtitleCard
                    word="ging"
                    definition={{ status: 'success', lookup, selected: { candidate: 0, sense: 0 } }}
                    mining={{ status: 'idle' }}
                    known={{ status: 'idle' }}
                    onAction={onAction}
                />
            </I18nextProvider>
        )
    );
    const radios = [...container.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]')];
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(radios[0].textContent).toContain('via ging');
    expect(radios[0].textContent).toContain('wty-nl-nl');
    expect(radios[0].querySelector('details summary')?.textContent).toBe('1 voorbeeld');
    expect(radios[1].textContent).toContain('wty-nl-en');
    expect(container.querySelector('strong')?.textContent).toBe('ging → gaan');

    await act(async () => radios[1].click());
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 });
    await act(async () => radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 });
    await act(async () => radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'select-sense', candidate: 0, sense: 1 }); // wraps around
    act(() => root.unmount());
});
