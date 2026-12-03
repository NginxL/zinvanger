// Proves the auto-load check can fail: applies each breakage to the real controller, runs the check,
// expects it to FAIL, then restores the file byte for byte. Run from the repo root:
//   node .claude/skills/auto-load-decision/mutants.mjs
// Exit 0 = every mutant was caught and the file is restored. A mutant whose `from` text is gone means the
// controller changed: update the mutant to break the same rule in the new code.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'extension/src/controllers/video-data-sync-controller.ts';
const CHECK = [
    '--filter',
    '@project/extension',
    'exec',
    'jest',
    'src/controllers/video-data-sync-controller.auto-sync.test.ts',
];
const mutants = [
    {
        name: 'issue #97: empty remembered list counts as a complete match',
        rule: 'S1',
        from: 'if (this.lastLanguagesSynced.length > 0 && matches === this.lastLanguagesSynced.length) {',
        to: 'if (matches === this.lastLanguagesSynced.length) {',
    },
    {
        name: 'a remembered "no subtitles" slot stops counting as matched',
        rule: 'S3',
        from: "if (language === '-') {\n                    matches++;",
        to: "if (language === '-') {",
    },
    {
        name: 'a matched track goes into the wrong slot',
        rule: 'S2',
        from: 'tracks.autoSelectedTracks[i] = subtitleTrackChoices[j];',
        to: 'tracks.autoSelectedTracks[j] = subtitleTrackChoices[j];',
    },
    {
        name: 'a page with no tracks still pops the picker on a first visit',
        rule: 'S4',
        from: 'this.lastLanguagesSynced.length === 0 && this._syncedData.subtitles.length > 0;',
        to: 'this.lastLanguagesSynced.length === 0;',
    },
    {
        name: 'a second data event for the same video acts again',
        rule: 'S5',
        from: 'if (this._autoSyncAttempted) return true;\n        this._autoSyncAttempted = true;',
        to: 'if (this._autoSyncAttempted) return true;',
    },
];

const original = readFileSync(FILE);
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const passes = () => {
    try {
        execFileSync(pnpm, CHECK, { stdio: 'pipe', shell: process.platform === 'win32' });
        return true;
    } catch {
        return false;
    }
};

let ok = true;
try {
    if (!passes()) throw new Error('The check fails on the unmodified code. Fix or report that first.');
    for (const m of mutants) {
        const text = original.toString('utf8');
        if (!text.includes(m.from)) {
            console.log(`STALE  ${m.name}: its target text is gone from ${FILE}`);
            ok = false;
            continue;
        }
        writeFileSync(FILE, text.replace(m.from, m.to));
        const caught = !passes();
        writeFileSync(FILE, original);
        console.log(`${caught ? 'caught' : 'MISSED'} ${m.rule.padEnd(6)} ${m.name}`);
        ok &&= caught;
    }
} finally {
    writeFileSync(FILE, original);
}
const restored = Buffer.compare(readFileSync(FILE), original) === 0;
console.log(restored ? 'controller restored byte for byte' : 'CONTROLLER NOT RESTORED');
process.exit(ok && restored ? 0 : 1);
