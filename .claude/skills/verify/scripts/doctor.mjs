// Read-only: is this checkout worth driving? Exits 1 if any required check fails.
//   node doctor.mjs [--repo <checkout>] [--ext <unpacked build dir>]
import { chromium } from 'playwright-core';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { args, extensionBuild, repoRoot } from './harness.mjs';

const a = args();
const checks = [];
const check = (name, ok, detail, required = true) => checks.push({ name, ok, detail, required });

const repo = repoRoot(a);
const project = JSON.parse(readFileSync(join(repo, 'project.json'), 'utf8'));
check('checkout', true, `${repo} (project version ${project.version})`);

const major = Number(process.versions.node.split('.')[0]);
check(
    'node',
    major >= Number(project.development.node.split('.')[0]),
    `node ${process.versions.node}, project wants ${project.development.node}`
);

const browser = chromium.executablePath();
check(
    'chromium',
    existsSync(browser),
    existsSync(browser) ? browser : `missing: run "npx playwright-core install chromium" in scripts/`
);

const ext = extensionBuild(a);
const manifestPath = join(ext, 'manifest.json');
if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const built = statSync(manifestPath).mtime;
    check(
        'extension build',
        manifest.version === project.version,
        `${ext}: v${manifest.version}, built ${built.toISOString()}`
    );
} else {
    check('extension build', false, `no build at ${ext}: pnpm --filter @project/extension build`);
}

// The web app is optional: only the web-app journeys need it.
const appUrl = a.app ?? `http://${project.development.host}:${project.development.port}/`;
try {
    const res = await fetch(appUrl, { signal: AbortSignal.timeout(3000) });
    const body = await res.text();
    check(
        'web app',
        res.ok && body.includes('/src/'),
        `${appUrl} answered ${res.status}${body.includes('/src/') ? ' (vite dev)' : ' but is not a vite dev server'}`,
        false
    );
} catch {
    check('web app', false, `${appUrl} not running (only needed for web-app journeys)`, false);
}

for (const c of checks) console.log(`${c.ok ? 'ok  ' : c.required ? 'FAIL' : 'warn'} ${c.name}: ${c.detail}`);
process.exit(checks.some((c) => c.required && !c.ok) ? 1 : 0);
