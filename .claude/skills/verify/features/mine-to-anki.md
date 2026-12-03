# Mine a card to Anki

The user mines the current subtitle line into an Anki note through AnkiConnect: the Anki dialog opens prefilled (sentence, word, audio, image), and exporting creates the note in the configured deck.

## Sub-features

- `mine-dialog` the mine action opens the Anki dialog iframe with the current cue as the sentence.
- `mine-export` Export creates a note whose fields hold the sentence, audio and image.
- `mine-update-last` "Update last card" adds media to the last created note.

## How to get to it (user POV)

- The toolbar's mining button over the video.
- `Ctrl+Shift+X` (mine and open dialog) and `Ctrl+Shift+U` (update last card): browser commands, not drivable.

## Driving it with Playwright (`scripts/`)

Preconditions:

- Subtitles loaded with the [drop journey](./extension-load-subtitles.md).
- An AnkiConnect endpoint at the configured URL (default `http://127.0.0.1:8765`). The user's real Anki may be on that port: never write to it. Run a fake AnkiConnect HTTP server on a free port that records `addNote` requests, and set the extension's Anki URL to it through the settings UI (options page), not storage.
- Deck and note type configured in settings to names the fake server reports from `deckNames` and `modelNames`.

- **Open the dialog.** Hover the video, click the mining button in `extFrame(page, 'mobile-video-overlay')`. Expect `extFrame(page, 'anki-ui')` with the sentence field equal to the 6 s cue.
- **Export.** Click `Export` in the dialog. Expect the fake server to have recorded one `addNote` whose sentence field is the cue and whose audio and picture entries are non-empty.
- Not yet scripted.

## Gotchas

- The success toast is not proof. Read the recorded `addNote` payload.
- Audio capture records from the playing video; the clip must play through the cue window, so do not pause during capture.
- Never point the extension at the user's real AnkiConnect during verification.
