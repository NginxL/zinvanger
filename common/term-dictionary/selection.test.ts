import { placeDictionaries, withImported, withMoved } from '@project/common/term-dictionary/selection';
import type { DictionaryEntry } from '@project/common/term-dictionary/selection';

const entry = (title: string): DictionaryEntry => ({ title, revision: '1', sourceLanguage: 'nl', status: 'ready' });

describe('dictionary placement', () => {
    it("keeps the profile's order, drops removed titles and adds other profiles' imports switched off", () => {
        const settings = [
            { title: 'nl-en', enabled: false },
            { title: 'gone', enabled: true },
            { title: 'nl-nl', enabled: true },
        ];
        expect(placeDictionaries(settings, [entry('nl-nl'), entry('de-de'), entry('nl-en')])).toEqual([
            { title: 'nl-en', enabled: false },
            { title: 'nl-nl', enabled: true },
            { title: 'de-de', enabled: false },
        ]);
    });

    it('appends a new import switched on, and keeps a replaced one in place', () => {
        const settings = [{ title: 'nl-nl', enabled: false }];
        expect(withImported(settings, 'nl-en')).toEqual([...settings, { title: 'nl-en', enabled: true }]);
        expect(withImported(settings, 'nl-nl')).toEqual(settings);
    });

    it('moves a dictionary one place, and not past either end', () => {
        const settings = ['a', 'b', 'c'].map((title) => ({ title, enabled: true }));
        expect(withMoved(settings, 'c', -1).map((s) => s.title)).toEqual(['a', 'c', 'b']);
        expect(withMoved(settings, 'a', -1).map((s) => s.title)).toEqual(['a', 'b', 'c']);
        expect(withMoved(settings, 'c', 1).map((s) => s.title)).toEqual(['a', 'b', 'c']);
    });
});
