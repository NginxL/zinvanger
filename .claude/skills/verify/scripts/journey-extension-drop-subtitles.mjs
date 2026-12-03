// Journey: drop a local .vtt onto a page's <video> (the extension's drag zone, on by default via
// streamingSubsDragAndDrop) and prove the right cue renders over the video at its timestamp.
//   node journey-extension-drop-subtitles.mjs [--repo <checkout>] [--ext <build dir>] [--headed]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    args,
    extensionBuild,
    fixturesDir,
    launchWithExtension,
    serveFixtures,
    startRun,
    waitFor,
} from './harness.mjs';

const EXPECTED = 'Ik heb de trein naar Utrecht gemist.'; // the cue at 5-8 s in sample.nl.vtt
const a = args();
const run = startRun('extension-drop-subtitles');
const server = await serveFixtures();
let ctx;
let ok = false;
try {
    const ext = extensionBuild(a);
    run.note(`extension: ${ext}`);
    ctx = await launchWithExtension(ext, run.profile, { headless: !a.headed });
    const page = await ctx.newPage();
    await page.goto(server.url('video.html'));
    await page.evaluate(() => window.fixtureReady);

    // The content script adds its drop target once it binds to the <video>.
    const zone = page.locator('.asbplayer-drag-zone-initial');
    await zone.waitFor({ state: 'attached', timeout: 20000 });
    run.note('extension bound to the video (drag zone present)');

    // Same events a real OS drag fires: enter the page, then enter/over/drop on the zone.
    const vtt = readFileSync(join(fixturesDir, 'sample.nl.vtt'), 'utf8');
    const dataTransfer = await page.evaluateHandle((text) => {
        const dt = new DataTransfer();
        dt.items.add(new File([text], 'sample.nl.vtt', { type: 'text/vtt' }));
        return dt;
    }, vtt);
    await page.locator('body').dispatchEvent('dragenter', { dataTransfer });
    for (const type of ['dragenter', 'dragover', 'drop']) await zone.dispatchEvent(type, { dataTransfer });
    run.note('dropped sample.nl.vtt on the video');

    await page.evaluate(() => {
        const v = document.querySelector('video');
        v.currentTime = 6;
        v.pause();
    });
    const overlay = () =>
        page.evaluate(() =>
            [...document.querySelectorAll('.asbplayer-subtitles')].map((e) => e.textContent).join(' | ')
        );
    const shown = await waitFor(async () => ((await overlay()).includes(EXPECTED) ? overlay() : false), {
        timeout: 15000,
    });
    run.note(`overlay text at 6 s: ${JSON.stringify(shown || (await overlay()))}`);
    await page.mouse.move(640, 300);
    await page.screenshot({ path: join(run.dir, 'cue-at-6s.png') });
    ok = Boolean(shown);
} catch (error) {
    run.note(`error: ${error.stack ?? error}`);
} finally {
    await ctx?.close();
    server.close();
    run.finish(ok);
    process.exitCode = ok ? 0 : 1;
}
