---
name: auto-load-decision
description: Exhaustive check of the extension's streaming subtitle auto-load decision (VideoDataSyncController._handleAutoSync and _matchLastSyncedWithAvailableTracks): which remembered tracks load, when the track picker opens, and that empty tracks never load (issue #97). Use when a change touches those functions, the remembered-track settings (streamingAutoSync, streamingAutoSyncPromptOnFailure, streamingLastLanguagesSynced), or how confirmed picks are remembered.
---

# Auto-load decision check

## What it promises

When a supported streaming site offers subtitle tracks, the extension either loads the user's remembered tracks, opens the track picker, or does nothing, and it does the right one. **Harm if broken:** every episode loads three empty tracks or the wrong language, or the picker pops up on every video, and the user loses the automatic loading that #97 fixed.

## What is verified, and how

The real code, not a model. `extension/src/controllers/video-data-sync-controller.auto-sync.test.ts` runs the real `_handleAutoSync` (which calls the real `_matchLastSyncedWithAvailableTracks`) on **every** combination in this bound, 13,600 cases in under a second:

- remembered list: length 0-3 over `nl`, `en`, `fr` (never offered) and `-` ("no subtitles" for that slot), 85 lists;
- offered tracks: length 0-3 over `nl`, `en`, `ja`, with order and repeats, 40 lists;
- `streamingAutoSyncPromptOnFailure` on/off; picker already open or closed.

Only the two effects are stubbed, recording what the code decided: `_syncData` (load these tracks) and `show` (open the picker). Each case runs the decision twice, as when a page sends its track data again.

Rules, each in plain words:

- **S1** Never load all-empty tracks, unless the user remembered "no subtitles" for every slot.
- **S2** When loading, slot _i_ gets the first offered track in the remembered language _i_; `-` slots and unused slots stay empty.
- **S3** Load exactly when the picker is closed, something is remembered, the page offers at least one track, and every remembered language (other than `-`) is offered.
- **S4** Open the picker exactly when not loading, the picker is closed, and either nothing is remembered yet and the page offers tracks (opens plainly, `userRequested`) or prompt-on-failure is on (opens with the "failed to auto-load" message).
- **S5** At most one effect per video, however many times the track data arrives.

S3's "page offers at least one track" covers a deliberate choice: a remembered "no subtitles" on a page with no tracks still counts as unmatched (asserted separately in `binding.test.ts`, "opens the picker instead of auto-syncing when …").

## Run it

From the repo root (Git Bash; pnpm via corepack):

```bash
pnpm --filter @project/extension exec jest src/controllers/video-data-sync-controller.auto-sync.test.ts
```

It also runs in `pnpm --filter @project/extension run test` and so in `pnpm run verify` and CI.

Prove it can still fail (after any change to the controller or the check):

```bash
node .claude/skills/auto-load-decision/mutants.mjs
```

It applies five breakages to the real controller one at a time (the #97 bug, `-` slots no longer matching, a track in the wrong slot, the picker opening on pages with no tracks, acting twice), expects the check to fail on each, and restores the file byte for byte. Every line must say `caught`. `STALE` means the code a mutant targets was rewritten: update that mutant so it breaks the same rule in the new code.

## Reading a failure

Failures list up to 10 cases like:

```
S3 loads iff fully matched: remembered=[] offered=["nl"] prompt=false pickerOpen=false -> {"loaded":["-","-","-"],"effects":1}
```

Read it as: nothing remembered for the site, the page offers a Dutch track, prompt-on-failure off, picker closed, and the code loaded three empty tracks. Then decide:

- **Real bug**: the outcome contradicts what a user should see (the case above is #97). Report it with that sentence. Don't change product code unless asked.
- **Intended behavior change**: the change deliberately alters a rule (say, auto-picking Dutch with nothing remembered). Update the rule's wording here and its assertion in the test in the same change, and say so in the PR. Never loosen a rule only to make the check pass.
- **Harness drift**: a `TypeError` from `decide` (for example, a new field the decision reads, like `_context.video`) means the controller reads state the harness doesn't set. Add that field to `decide`'s `Object.assign` with a value matching the constructor or a real page.

## Coverage record

Synced at commit `22196298` (origin/main, 2026-12-03). Covered code in `extension/src/controllers/video-data-sync-controller.ts`:

- `_handleAutoSync`: whole method.
- `_matchLastSyncedWithAvailableTracks`: whole method.
- `_canAutoSync`: runs for real with `currentPageDelegate().canAutoSync` stubbed to `true`.
- The `_emptySubtitle` shape the constructor builds (`id`/`language`/`url` `'-'`), copied into the harness.

To see whether a change needs a recheck:

```bash
git log --oneline 22196298..HEAD -- extension/src/controllers/video-data-sync-controller.ts
```

If any commit touched the functions above, rerun the check and `mutants.mjs`, read the diff against the rules, and only then move the sync commit here forward to that HEAD.

## Not covered

- Whether streaming site scripts report track languages correctly (`extension/src/entrypoints/*-page.ts`, `pages.json` `autoSync`), and `canAutoSync` per page.
- Remembered lists longer than 3 or language codes outside the alphabet. The logic treats codes as opaque strings, so other codes behave like these.
- The remembered-file path (`_loadRememberedFile`), which runs before auto-load, and the picker-already-open branch beyond "do nothing".
- How a confirmed pick is saved. `confirm` drops tracks with no `language` before saving `streamingLastLanguagesSynced`, so a remembered list can shift slots (a local file in slot 1 plus Dutch in slot 2 is remembered as `['nl']`, loading Dutch as the primary track). This was noticed while building the check and isn't verified.
- The end-to-end path on a real site: see the `verify` skill, feature `streaming-auto-load`.
