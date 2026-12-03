# Web app: open local files

In the web app, the user opens a local video and subtitle file; the video plays in the player with the subtitle list beside it, and the current cue is highlighted and shown over the video.

## Sub-features

- `app-open` the hidden file input (from the app bar's open button or a drop on the landing page) accepts video + subtitle files together.
- `app-list` the subtitle list shows every cue.
- `app-sync` seeking highlights the cue for that time.

## How to get to it (user POV)

- Open `http://localhost:<port>/`, drop a video and a subtitle file onto the landing page.
- Or use the app bar's open-files button and pick both files.

## Driving it with Playwright (`scripts/`)

Preconditions:

- Your own dev server from the checkout under test: `pnpm --filter @project/client exec vite --port 3100 --strictPort`. Doctor with `--app http://localhost:3100/` shows `web app: ... (vite dev)`.
- A video file: open `fixtures/video.html` through `serveFixtures()`, await `window.fixtureReady`, and write `Buffer.from(await page.evaluate(() => window.fixtureWebm), 'base64')` to `runs/<run>/sample.webm`.
- The web app works without the extension, so use plain `chromium.launch()` unless the journey is about app ↔ extension behavior.

- **Open files.** `page.goto('http://localhost:3100/')`, then `page.locator('input[type=file]').first().setInputFiles([webm, 'scripts/fixtures/sample.nl.vtt'])`. Expect the landing page to disappear and three cue rows to appear in the subtitle list.
- **Seek.** Click the row `Ik heb de trein naar Utrecht gemist.`. Expect the video's `currentTime` near 5 s and that row highlighted.
- Not yet scripted.

## Gotchas

- `setInputFiles` on the hidden input skips the file chooser dialog. That is the same input the button opens, but say so in the report.
- Port 3000 is usually the user's own dev server, possibly from a different branch. Do not drive it.
- `client` scripts use POSIX env syntax: run them from Git Bash.
