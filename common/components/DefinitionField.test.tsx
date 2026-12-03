import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, it, jest } from '@jest/globals';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import DefinitionField from '@project/common/components/DefinitionField';
import en from '@project/common/locales/en.json';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const i18n = createInstance();
beforeAll(() => i18n.init({ lng: 'en', resources: { en: { translation: en } } }));

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

const mount = async (text: string) => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onTextChange = jest.fn<(text: string) => void>();
    const render = (value: string) =>
        act(async () =>
            root.render(
                <I18nextProvider i18n={i18n}>
                    <DefinitionField text={value} onTextChange={onTextChange} />
                </I18nextProvider>
            )
        );
    await render(text);
    cleanup = () => {
        act(() => root.unmount());
        container.remove();
    };
    const click = (element: Element) => act(async () => (element as HTMLElement).click());
    return { container, onTextChange, render, click, textarea: () => container.querySelector('textarea') };
};

it('edits plain text in a text field', async () => {
    const { container, textarea } = await mount('to live');
    expect(textarea()?.value).toBe('to live');
    expect(container.querySelector('[role="button"]')).toBeNull();
});

it('renders a mined HTML definition instead of showing its tags', async () => {
    const { container, textarea } = await mount('<i>leven</i><br><ol><li>to live</li><li>to be alive</li></ol>');
    expect(textarea()).toBeNull();
    expect(container.querySelector('i')?.textContent).toBe('leven');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.textContent).not.toContain('<li>');
    expect(container.textContent).toContain('Definition');
});

it('drops scripts and handlers from the rendered definition', async () => {
    const { container } = await mount(
        '<img src=x onerror="alert(1)"><script>alert(2)</script><b onclick="x()">to live</b>'
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onerror], [onclick]')).toBeNull();
    expect(container.querySelector('b')?.textContent).toBe('to live');
});

it('switches to the raw HTML on click, and back to the rendered view on blur', async () => {
    const html = '<ol><li>to live</li></ol>';
    const { container, onTextChange, click, textarea } = await mount(html);
    await click(container.querySelector('li')!);
    expect(textarea()?.value).toBe(html);
    expect(document.activeElement).toBe(textarea());
    expect(onTextChange).not.toHaveBeenCalled(); // viewing it does not change the stored value

    await act(async () => textarea()!.blur());
    expect(textarea()).toBeNull();
    expect(container.querySelector('li')?.textContent).toBe('to live');
});

it('opens the raw HTML from the keyboard', async () => {
    const { container, textarea } = await mount('<b>to live</b>');
    await act(async () =>
        container
            .querySelector('[role="button"]')!
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(textarea()?.value).toBe('<b>to live</b>');
});

it('lets a collapsible heading or a link be clicked without opening the editor', async () => {
    const { container, click, textarea } = await mount(
        '<details><summary>2 examples</summary>Ik wil leven.</details><a href="#x">Wiktionary</a>'
    );
    await click(container.querySelector('summary')!);
    await click(container.querySelector('a')!);
    expect(textarea()).toBeNull();
});

it('follows a new definition from the dialog', async () => {
    const { container, render, textarea } = await mount('to live');
    await render('<b>to live</b>');
    expect(textarea()).toBeNull();
    expect(container.querySelector('b')?.textContent).toBe('to live');
});
