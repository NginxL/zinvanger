// Exhaustive bounded check of the streaming auto-load decision (see .claude/skills/auto-load-decision/SKILL.md).
// Runs the real VideoDataSyncController._handleAutoSync and _matchLastSyncedWithAvailableTracks on every input
// up to the bound below and checks each outcome against the spec. Only the two effects are stubbed: _syncData
// (load these tracks) and show (open the picker), so the check records what the code decided to do.
import { describe, expect, it, jest } from '@jest/globals';
import { VideoDataUiOpenReason } from '@project/common';
import type { VideoDataSubtitleTrack } from '@project/common';

jest.mock('@qgustavor/srt-parser', () => ({ __esModule: true, default: class {} })); // ESM-only; never parsed here
jest.mock('i18next', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@project/extension/src/services/localization-fetcher', () => ({ fetchLocalization: async () => ({}) }));
jest.mock('@project/extension/src/services/ui-frame', () => ({
    __esModule: true,
    default: jest.fn(),
    uiFrameForHtml: jest.fn(),
}));
jest.mock('@project/extension/src/services/pages', () => ({
    currentPageDelegate: async () => ({ canAutoSync: () => true }),
}));
jest.mock('@/services/extension-global-state-provider', () => ({ ExtensionGlobalStateProvider: jest.fn() }));
jest.mock('@/services/build-flags', () => ({ isFirefoxBuild: false }));

import VideoDataSyncController from '@project/extension/src/controllers/video-data-sync-controller';

// Bound: up to 3 remembered entries (the picker has 3 slots) and up to 3 offered tracks, with repeats and order.
const REMEMBERED_ALPHABET = ['nl', 'en', 'fr', '-']; // 'fr' is never offered; '-' means "no subtitles" for that slot
const OFFERED_ALPHABET = ['nl', 'en', 'ja'];
const MAX = 3;

const lists = (alphabet: string[]): string[][] => {
    const out: string[][] = [[]];
    for (let n = 1; n <= MAX; n++) {
        let level: string[][] = [[]];
        for (let i = 0; i < n; i++) level = level.flatMap((l) => alphabet.map((x) => [...l, x]));
        out.push(...level);
    }
    return out;
};

const track = (language: string, index: number): VideoDataSubtitleTrack => ({
    id: `${language}-${index}`,
    language,
    label: `${language} ${index}`,
    url: `https://example.com/${language}-${index}.vtt`,
    extension: 'vtt',
});

interface Outcome {
    loaded?: VideoDataSubtitleTrack[];
    openedWith?: VideoDataUiOpenReason;
    effects: number;
}

async function decide(remembered: string[], offered: VideoDataSubtitleTrack[], prompt: boolean, pickerOpen: boolean) {
    const host = 'site.example';
    const outcome: Outcome = { effects: 0 };
    const c = Object.create(VideoDataSyncController.prototype);
    Object.assign(c, {
        _domain: host,
        _context: { video: {} },
        _autoSync: true,
        _autoSyncAttempted: false,
        _lastLanguagesSynced: { [host]: remembered },
        _syncedData: { subtitles: offered, basename: 'ep1', error: '' },
        // Same value the constructor builds; only id/language/url matter to the decision.
        _emptySubtitle: { id: '-', language: '-', url: '-', label: 'empty', extension: 'srt' },
        _frame: { hidden: !pickerOpen, clientIfLoaded: undefined },
        _settings: {
            getSingle: async (key: string) => (key === 'streamingAutoSyncPromptOnFailure' ? prompt : undefined),
        },
        _syncData: async (tracks: VideoDataSubtitleTrack[]) => {
            outcome.loaded = tracks;
            outcome.effects++;
        },
        show: async ({ reason }: { reason: VideoDataUiOpenReason }) => {
            outcome.openedWith = reason;
            outcome.effects++;
        },
    });
    await c._handleAutoSync(false);
    await c._handleAutoSync(false); // a second data event for the same video must not act again
    return outcome;
}

describe('auto-load decision, exhaustive to 3 remembered x 3 offered', () => {
    it('meets the spec on every input in the bound', async () => {
        const violations: string[] = [];
        let cases = 0;
        for (const remembered of lists(REMEMBERED_ALPHABET)) {
            for (const offeredLanguages of lists(OFFERED_ALPHABET)) {
                const offered = offeredLanguages.map(track);
                for (const prompt of [false, true]) {
                    for (const pickerOpen of [false, true]) {
                        cases++;
                        const o = await decide(remembered, offered, prompt, pickerOpen);
                        const name = `remembered=${JSON.stringify(remembered)} offered=${JSON.stringify(offeredLanguages)} prompt=${prompt} pickerOpen=${pickerOpen}`;
                        const fail = (rule: string, detail: unknown) =>
                            violations.push(`${rule}: ${name} -> ${JSON.stringify(detail)}`);
                        const summary = {
                            loaded: o.loaded?.map((t) => t.id),
                            openedWith: o.openedWith,
                            effects: o.effects,
                        };
                        const real = remembered.filter((l) => l !== '-');
                        const nothingRemembered = remembered.length === 0;

                        // S5: at most one effect, even across two data events.
                        if (o.effects > 1) fail('S5 one effect', summary);

                        // S3: load exactly when the picker is closed, something is remembered, the page offers
                        // tracks, and every remembered language is offered.
                        const shouldLoad =
                            !pickerOpen &&
                            !nothingRemembered &&
                            offered.length > 0 &&
                            real.every((l) => offeredLanguages.includes(l));
                        if (Boolean(o.loaded) !== shouldLoad) fail('S3 loads iff fully matched', summary);

                        if (o.loaded) {
                            // S1: never load three empty tracks unless the user remembered "no subtitles".
                            const allEmpty = o.loaded.every((t) => t.id === '-');
                            const rememberedNoSubtitles = remembered.length > 0 && real.length === 0;
                            if (allEmpty && !rememberedNoSubtitles) {
                                fail(
                                    'S1 no empty load',
                                    o.loaded.map((t) => t.id)
                                );
                            }
                            // S2: slot i carries the first offered track in remembered[i]'s language; others empty.
                            const expected = [0, 1, 2].map((i) => {
                                const l = remembered[i];
                                return l === undefined || l === '-' ? '-' : offered.find((t) => t.language === l)!.id;
                            });
                            const got = o.loaded.map((t) => t.id);
                            if (JSON.stringify(got) !== JSON.stringify(expected)) {
                                fail('S2 right tracks', { got, expected });
                            }
                        }

                        // S4: open the picker exactly when not loading, the picker is closed, and either this is the
                        // first choice on the site (with tracks to pick) or prompt-on-failure is on. A first choice
                        // opens it plainly; otherwise it says auto-load failed.
                        const firstChoice = nothingRemembered && offered.length > 0;
                        const shouldOpen = !shouldLoad && !pickerOpen && (firstChoice || prompt);
                        if ((o.openedWith !== undefined) !== shouldOpen) fail('S4 picker opens iff unmatched', summary);
                        if (o.openedWith !== undefined) {
                            const reason = firstChoice
                                ? VideoDataUiOpenReason.userRequested
                                : VideoDataUiOpenReason.failedToAutoLoadPreferredTrack;
                            if (o.openedWith !== reason) fail('S4 reason', summary);
                        }
                    }
                }
            }
        }
        expect(cases).toBe(85 * 40 * 2 * 2);
        expect(violations.slice(0, 10)).toEqual([]);
    });
});
