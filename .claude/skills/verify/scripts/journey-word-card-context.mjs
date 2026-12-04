// Journey: a built-in dictionary word card shows only the meaning that fits the cue, hides grammar and etymology by default,
// keeps an explicitly chosen meaning when collapsing All meanings, and restores the details through the persisted setting.
//   node journey-word-card-context.mjs [--repo <checkout>] [--ext <build dir>]
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
    args,
    extensionBuild,
    extensionId,
    extFrame,
    repoRoot,
    fakeAnkiConnect,
    launchWithExtension,
    serveFixtures,
    setExtensionSettings,
    startRun,
    waitFor,
} from './harness.mjs';

const a = args();
const repo = repoRoot(a);
const require = createRequire(join(repo, 'common/package.json'));
const { strToU8, zipSync } = require('fflate');
const extension = extensionBuild(a);
const run = startRun('contextual-word-card');
const title = 'Dutch bank fixture';
const matching = 'instelling die geld uitleent';
const alternate = 'meubel om op te zitten';
const cueText = 'Ik haal geld bij de bank.';
const gloss = {
    type: 'structured-content',
    content: [
        {
            tag: 'details',
            data: { content: 'details-entry-Grammar' },
            content: [{ tag: 'summary', content: 'Grammar' }, 'noun'],
        },
        {
            tag: 'details',
            data: { content: 'details-entry-Etymology' },
            content: [{ tag: 'summary', content: 'Etymology' }, 'word history'],
        },
        {
            tag: 'ol',
            data: { content: 'glosses' },
            content: [
                { tag: 'li', content: alternate },
                { tag: 'li', content: matching },
            ],
        },
    ],
};
const zip = zipSync({
    'index.json': strToU8(
        JSON.stringify({ title, revision: '1', format: 3, sourceLanguage: 'nl', targetLanguage: 'nl' })
    ),
    'term_bank_1.json': strToU8(JSON.stringify([['bank', '', 'n', '', 0, [gloss], 0, '']])),
});

const server = await serveFixtures();
const anki = await fakeAnkiConnect();
let ctx;
let ok = false;
try {
    ctx = await launchWithExtension(extension, run.profile);
    await setExtensionSettings(ctx, extension, { ankiConnectUrl: anki.url });
    const settings = await ctx.newPage();
    await settings.goto('chrome-extension://' + extensionId(extension) + '/options.html');
    const lookupSettings = settings.locator('#word-lookup');
    await lookupSettings.getByRole('combobox').first().click();
    await settings.getByRole('option', { name: 'Built-in dictionaries' }).click();
    await lookupSettings.locator('input[type="file"][multiple]').setInputFiles({
        name: 'bank-context.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(zip),
    });
    await lookupSettings.getByText(title, { exact: true }).waitFor({ timeout: 15000 });
    const language = lookupSettings.locator('input[role=combobox]');
    await language.fill('nl');
    await language.press('Tab');
    await settings.reload();
    await lookupSettings.getByRole('combobox', { name: 'Built-in dictionaries' }).count();
    await lookupSettings.getByText(title, { exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await lookupSettings.locator('input[role=combobox]').inputValue(), 'nl');
    run.note('Imported a fixture dictionary and selected Dutch in the extension options.');

    const page = await ctx.newPage();
    await page.goto(server.url('video.html'));
    await page.evaluate(() => window.fixtureReady);
    const zone = page.locator('.asbplayer-drag-zone-initial');
    await zone.waitFor({ state: 'attached', timeout: 20000 });
    const dataTransfer = await page.evaluateHandle((cue) => {
        const dt = new DataTransfer();
        dt.items.add(
            new File(['WEBVTT\n\n00:00:05.000 --> 00:00:08.000\n' + cue + '\n'], 'context.nl.vtt', { type: 'text/vtt' })
        );
        return dt;
    }, cueText);
    await page.locator('body').dispatchEvent('dragenter', { dataTransfer });
    for (const type of ['dragenter', 'dragover', 'drop']) await zone.dispatchEvent(type, { dataTransfer });
    await page.evaluate(() => {
        const v = document.querySelector('video');
        v.currentTime = 6;
        v.pause();
    });
    const subtitle = page.locator('.asbplayer-subtitles').getByText(cueText, { exact: true }).first();
    await subtitle.waitFor({ timeout: 15000 });
    const clickWord = async () => {
        const at = await subtitle.evaluate((e) => {
            const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const start = node.textContent.indexOf('bank');
                if (start < 0) continue;
                const range = new Range();
                range.setStart(node, start);
                range.setEnd(node, start + 4);
                const r = range.getBoundingClientRect();
                return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            }
            throw new Error('No bank token in visible cue');
        });
        await page.mouse.click(at.x, at.y);
    };
    await clickWord();
    const card = await waitFor(() => extFrame(page, 'living-subtitle'));
    const selected = card.getByRole('radio');
    await selected.first().waitFor({ timeout: 10000 });
    const actual = await selected.allTextContents();
    run.note('Clicked bank in the Dutch cue. Best Matches: ' + JSON.stringify(actual));
    assert.equal(actual.length, 1);
    assert.equal(await card.getByRole('button', { name: /^(Add|Remove) ·/ }).count(), 0);
    assert.equal(await card.getByRole('button', { name: 'Show selected', exact: true }).count(), 0);
    assert.ok(actual[0].includes(matching));
    assert.ok(!actual[0].includes(alternate));
    assert.equal(await card.getByText('Etymology', { exact: true }).count(), 0);
    assert.equal(await card.getByText('Grammar', { exact: true }).count(), 0);
    await page.screenshot({ path: join(run.dir, 'best-contextual-meaning.png') });
    await card.getByRole('button', { name: 'All meanings', exact: true }).click();
    await card.getByText(alternate, { exact: true }).waitFor();
    assert.equal(await selected.count(), 2);
    run.note('All meanings retained both definitions.');
    await selected.filter({ hasText: alternate }).click();
    await card.getByRole('button', { name: 'Best matches', exact: true }).click();
    assert.equal(await selected.count(), 1);
    assert.ok((await selected.first().textContent()).includes(alternate));
    assert.equal(await selected.first().getAttribute('aria-checked'), 'true');
    run.note('Collapsing kept the explicitly selected meaning active for Mine.');
    await card.getByRole('button', { name: /close/i }).click();

    await settings.bringToFront();
    await lookupSettings.getByLabel(/grammar and etymology/i).check();
    await settings.reload();
    assert.equal(await lookupSettings.getByLabel(/grammar and etymology/i).isChecked(), true);
    await page.bringToFront();
    await clickWord();
    await card.getByText('Etymology', { exact: true }).waitFor();
    await card.getByText('Grammar', { exact: true }).waitFor();
    run.note('The option persisted after reload and restored both sections on the video.');
    await page.screenshot({ path: join(run.dir, 'details-enabled.png') });
    ok = true;
} catch (error) {
    run.note(String(error.stack ?? error));
} finally {
    await ctx?.close();
    await anki.close();
    server.close();
    run.finish(ok);
    process.exitCode = ok ? 0 : 1;
}
