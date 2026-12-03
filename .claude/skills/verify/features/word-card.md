# Word card

Clicking a word in the overlay subtitle opens the word card (living-subtitle UI) with that word's dictionary entry, and the user can mark the word Known, which changes how it is highlighted.

## Sub-features

- `card-open` clicking a token opens the card for that word.
- `card-known` `Known` marks the word known; the token's highlight changes.

## How to get to it (user POV)

- With subtitles loaded and the video paused, click a word in the subtitle line over the video.

## Driving it with Playwright (`scripts/`)

Preconditions:

- Subtitles loaded with the [drop journey](./extension-load-subtitles.md) steps (seek to 6 s, paused).
- Annotations produce tokens: `[data-asb-token-start]` elements exist inside `.asbplayer-subtitles`. If none appear, report it; the dictionary setup the card needs is missing from a fresh profile.

- **Open the card.** Click the centre of `page.locator('[data-asb-token-start]:visible').nth(1)` with `page.mouse.click`. Wait for `extFrame(page, 'living-subtitle')`. Expect the frame and the clicked word in its text.
- **Mark Known.** In the card frame, wait until `getByRole('button', { name: /^Known$/ })` is enabled, click it. Expect the token's annotation class/attributes to change on the page and the card to show the known state. Screenshot before and after.
- Not yet scripted.

## Gotchas

- A fresh profile may have no dictionary configured. The card can open with no definition; that is a setup gap, not a pass.
- Click with the mouse at the token's bounding box: `locator.click()` may hit the overlay toolbar's hover layer instead.
