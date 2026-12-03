# Streaming auto-load

On supported streaming sites (YouTube, Netflix, NPO Start and the others in `extension/src/pages.json` with `autoSync.enabled`), the extension discovers the site's subtitle tracks. With no remembered choice it opens the track picker; after a confirmed pick with "Remember these track choices" on, later videos on that site load those tracks with no picker.

## Sub-features

- `auto-first` first video on a site, nothing remembered: the picker opens on its own; no empty tracks load.
- `auto-remembered` remembered language present: that track loads, no picker.
- `auto-missing` remembered language absent: nothing loads, no picker (unless prompt-on-failure is on).
- `auto-none` remembered "no subtitles": nothing loads.

## How to get to it (user POV)

- Open a video on a supported site with the extension installed. Nothing else: the behavior is automatic.
- In the picker, tick `Remember these track choices` and confirm a track; open the next video.

## Driving it with Playwright (`scripts/`)

Preconditions:

- Baseline preconditions from the README.
- Network access to the site. YouTube works without login; Netflix and NPO Start need an account and are reported unverified without one.
- A public YouTube video with a Dutch caption track (pick one and record its URL in the transcript).

- **First video.** Launch with `launchWithExtension`, `page.goto` the YouTube URL, reject cookie consent if shown (`button` with text `Reject all` or `Alles weigeren`). Wait up to 20 s for `extFrame(page, 'video-data-sync')`. Expect the frame to appear and `.asbplayer-subtitles` to stay empty.
- **Remember and confirm.** In the picker frame, pick the `nl` track, tick `Remember these track choices`, confirm. Expect Dutch cue text in `.asbplayer-subtitles` after seeking into speech.
- **Next video.** In the same context, open a second Dutch-captioned video. Expect no picker frame within 20 s and Dutch cue text on the overlay.
- Not yet scripted; this was proven only by `binding.test.ts` unit tests (PR #118).

## Gotchas

- The local fixture page is not in `pages.json`, so auto-load never runs there. This feature needs a real site.
- The remembered choice is per site host and per profile. A fresh profile always starts at `auto-first`.
- YouTube's consent page and ads delay the `<video>`; allow 20 s before judging that no picker appeared.
