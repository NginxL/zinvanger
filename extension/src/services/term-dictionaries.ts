import type { SettingsProvider } from '@project/common/settings';
import { TermDictionary } from '@project/common/term-dictionary';
import { localTermDictionaryClient } from '@project/common/term-dictionary/client';

/**
 * The extension's dictionary store, opened directly by its own pages, which share the background's IndexedDB.
 * Undefined without Web Locks (desktop Firefox before 96), which the store needs.
 */
export const extensionTermDictionaries = (settings: SettingsProvider) =>
    'locks' in navigator ? localTermDictionaryClient(new TermDictionary(), settings, 'extension') : undefined;
