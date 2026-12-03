---
name: verify
description: Drive zinvanger the way a user does to prove a change works. Loads the built Chromium extension (asbplayer fork) into Playwright's own Chromium on a local video page, and drives the Vite web app (common/app via client). Use after changing the extension, the overlay, subtitle loading, the track picker, the word card, or the web app, before saying it works or before merging.
---

# Verify zinvanger

zinvanger has two user surfaces. The primary one is the **browser extension**: a content script binds to every `<video>`, draws the subtitle overlay and a toolbar, and opens extension UIs (track picker, word card, Anki dialog) in `chrome-extension://` iframes. The second is the **web app** (`client/`, a Vite shell around `common/app`) at `http://localhost:3000`. Pick the feature in [features/README.md](features/README.md) and follow its recipe.

The harness is `scripts/`: Playwright (`playwright-core` 1.65.0, installed with npm, outside the pnpm workspace) driving Playwright's bundled Chromium. It never touches the user's Brave, its profile, or `D:\src\github\a-mcmasters\zinvanger-main` (the folder Brave loads; that is the "test extension before merge" step, not this skill).

All commands below are Git Bash. pnpm comes from `corepack`; if `pnpm` is not on PATH, run `corepack enable --install-directory <scratch>/bin` and prepend that dir.

## Launch

One-time per machine (from the repo root):

```bash
cd .claude/skills/verify/scripts && npm i --no-audit --no-fund && npx playwright-core install chromium
```

Per change, build the checkout under test (a PR worktree or the main checkout). The unpacked production build lands in `<checkout>/extension/.output/chrome-mv3`:

```bash
pnpm --filter @project/extension build      # ~1 min; writes only extension/.output (gitignored)
```

Each journey launches its own headless Chromium with a fresh profile under `runs/<stamp>-<journey>/profile`, loads the build with `--load-extension`, and serves `scripts/fixtures/` on a random `127.0.0.1` port. Ready = the fixture page's `window.fixtureReady` resolved (it records a 12 s canvas video, so no binary fixture exists) **and** `.asbplayer-drag-zone-initial` is attached (the content script bound to the video). Teardown is in each journey's `finally`.

Web app: the user usually has a dev server on port 3000. Never start, restart, or kill that one. For a web-app journey against a checkout, start your own on another port from that checkout and stop it yourself:

```bash
pnpm --filter @project/client exec vite --port 3100 --strictPort   # ready when it prints "Local:   http://localhost:3100/"
```

## Doctor

Run first, and again whenever anything looks off. Read-only; exits 1 if a required check fails.

```bash
node .claude/skills/verify/scripts/doctor.mjs [--repo <checkout>] [--ext <build dir>] [--app http://localhost:3100/]
```

It checks Node against `project.json`, the Playwright Chromium binary, that the extension build exists and its `manifest.json` version equals `project.json` `version` (and prints its build time: rebuild if it predates your change), and whether a Vite dev server answers at the web-app URL (a warning only).

## Drive

Proven journey (run from anywhere inside the checkout under test, or pass `--repo`):

```bash
node .claude/skills/verify/scripts/journey-extension-drop-subtitles.mjs [--repo <checkout>] [--ext <build dir>] [--headed]
```

To write a new journey, copy that file and reuse `scripts/harness.mjs`:

- `launchWithExtension(extDir, profile)`: persistent Chromium context with only this extension.
- `serveFixtures()`: `url('video.html')` is a page with one bound-able `<video>`; `window.fixtureWebm` holds the clip as base64 if a journey needs a video file (web app).
- `extFrame(page, part)`: the extension iframe whose URL contains `part`: `video-data-sync` (track picker), `mobile-video-overlay` (toolbar), `living-subtitle` (word card), `anki-ui` (Anki dialog).
- `startRun(name)`: evidence dir, `note()` transcript lines, `finish(ok)` writes `transcript.txt` and deletes only the profile.

Stable handles: overlay cue text is `.asbplayer-subtitles`; word tokens are `[data-asb-token-start]`; the drop target is `.asbplayer-drag-zone-initial`; toolbar buttons are named by their tooltip (`Load Subtitles`, `Toggle subtitles`); picker buttons by visible text (`Open Files`). Strings are the `en` locale.

Not drivable from Playwright: the manifest `commands` shortcuts (`Ctrl+Shift+F` track picker, `Ctrl+Shift+X` mine, `Ctrl+Shift+U` update last card). Chrome handles those in the browser process, so a synthetic key press never reaches them. Pressing `Ctrl+Shift+F` on the page was tried and does nothing. Use the toolbar button instead, and say in the report which entry point you used.

## Evidence

Each run writes `.claude/skills/verify/runs/<stamp>-<journey>/` (gitignored): `transcript.txt` (every step, the observed overlay text, and `RESULT: PASS|FAIL`) plus screenshots. Cite that path in the report.

Proof standards:

- Go through a user path: a drop on the video, a toolbar click, a picker button, a file chooser. Never call `binding.loadSubtitles`, post extension messages, or set settings storage to skip a step the user would take.
- Capture the action and the resulting state: the transcript records each action; the screenshot shows the result in place (cue over the video at the stated time).
- Assert the specific content (the exact cue for the timestamp), not just that "something rendered".
- Side effects: for mining, read the note back from AnkiConnect, not the success toast. For settings, reopen the settings UI and read the value.
- Mocks: only at an existing boundary (a fake AnkiConnect HTTP server, a fake Yomitan API). Streaming sites are not mocked: those journeys need the real site and are reported as unreachable when it is unavailable.

## Cleanup

Journeys clean up after themselves: close the browser context they launched, close their fixture server, delete their `profile/`. Evidence stays in `runs/`. If a journey was killed mid-run, delete only that run's `profile/` and close the Chromium whose command line contains that profile path; never kill `chrome`/`brave`/`node` by name. Stop a `vite --port 3100` you started with Ctrl+C (or kill its PID), never the user's port-3000 server. Delete old `runs/` directories only when the user asks.

## Isolation

Runs are independent: each has its own profile and random fixture port, so several can run in parallel. The only shared resource is a web-app port; give each its own `--port`.
