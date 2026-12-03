// Shared helpers for the verify journeys. Each journey owns one run directory:
//   runs/<stamp>-<journey>/            evidence (kept after cleanup)
//   runs/<stamp>-<journey>/profile/    throwaway Chromium profile (removed in cleanup)
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const fixturesDir = join(skillDir, 'scripts', 'fixtures');

/** `--name value` pairs from argv. */
export function args() {
    const out = {};
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i++)
        if (argv[i].startsWith('--'))
            out[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : (argv[++i] ?? true);
    return out;
}

/** The checkout under test: --repo, else the git toplevel of the current directory. */
export function repoRoot(a = args()) {
    return resolve(a.repo ?? execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
}

export function extensionBuild(a = args()) {
    return resolve(a.ext ?? join(repoRoot(a), 'extension', '.output', 'chrome-mv3'));
}

export function startRun(journey) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = join(skillDir, 'runs', `${stamp}-${journey}`);
    mkdirSync(join(dir, 'profile'), { recursive: true });
    const log = [];
    return {
        dir,
        profile: join(dir, 'profile'),
        note(line) {
            log.push(line);
            console.log(line);
        },
        save(name, data) {
            writeFileSync(join(dir, name), data);
            return join(dir, name);
        },
        finish(ok) {
            log.push(ok ? 'RESULT: PASS' : 'RESULT: FAIL');
            writeFileSync(join(dir, 'transcript.txt'), log.join('\n') + '\n');
            rmSync(join(dir, 'profile'), { recursive: true, force: true });
            console.log(`${ok ? 'PASS' : 'FAIL'} — evidence in ${dir}`);
        },
    };
}

/** Serves scripts/fixtures on a free localhost port. The extension's content script matches <all_urls>, so it binds here. */
export async function serveFixtures() {
    const types = {
        '.html': 'text/html; charset=utf-8',
        '.vtt': 'text/vtt; charset=utf-8',
        '.srt': 'text/plain; charset=utf-8',
    };
    const server = createServer((req, res) => {
        const file = join(fixturesDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
        if (!file.startsWith(fixturesDir) || !existsSync(file)) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(
            readFileSync(file)
        );
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: (path) => `http://127.0.0.1:${server.address().port}/${path}`, close: () => server.close() };
}

/** Playwright's bundled Chromium with one unpacked extension. Never the user's Brave profile or folder. */
export async function launchWithExtension(extDir, profile, { headless = true } = {}) {
    if (!existsSync(join(extDir, 'manifest.json')))
        throw new Error(`No extension build at ${extDir}. Build it first (see SKILL.md Launch).`);
    return chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        headless,
        viewport: { width: 1280, height: 800 },
        args: [
            `--disable-extensions-except=${extDir}`,
            `--load-extension=${extDir}`,
            '--autoplay-policy=no-user-gesture-required',
        ],
    });
}

/** Extension UIs render in chrome-extension:// iframes; `part` is the entrypoint name, e.g. 'video-data-sync'. */
export function extFrame(page, part) {
    return page.frames().find((f) => f.url().startsWith('chrome-extension:') && f.url().includes(part));
}

export async function waitFor(fn, { timeout = 20000, step = 250 } = {}) {
    const end = Date.now() + timeout;
    for (;;) {
        const value = await fn();
        if (value) return value;
        if (Date.now() > end) return value;
        await new Promise((r) => setTimeout(r, step));
    }
}
