// The pass: doctor, then every proven journey (journey-*.mjs) against one build, one after another.
// Prints a Markdown summary to paste into the PR. Exits 1 if doctor or any journey fails, or no journey ran.
// A journey passes only if it exits 0 and its own transcript ends in RESULT: PASS.
//   node .claude/skills/verify/scripts/pass.mjs [--repo <checkout>] [--ext <build dir>]
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = dirname(fileURLToPath(import.meta.url));
// A fresh worktree has no harness dependency yet (node_modules is gitignored); install it once.
if (!existsSync(join(scripts, 'node_modules', 'playwright-core'))) {
    const install = spawnSync('npm', ['i', '--no-audit', '--no-fund'], {
        cwd: scripts,
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    if (install.status !== 0) {
        console.error('npm i in the verify scripts folder failed; the pass did not run.');
        process.exit(1);
    }
}
const { args, extensionBuild, repoRoot } = await import('./harness.mjs');

const a = args();
const forward = ['--repo', repoRoot(a), '--ext', extensionBuild(a)];

function run(file, { journey }) {
    const result = spawnSync(process.execPath, [join(scripts, file), ...forward], { encoding: 'utf8' });
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    const evidence = /evidence in (.+)$/m.exec(result.stdout ?? '')?.[1]?.trim();
    const transcript = evidence && join(evidence, 'transcript.txt');
    const recorded =
        transcript && existsSync(transcript) && readFileSync(transcript, 'utf8').trim().endsWith('RESULT: PASS');
    return { file, ok: result.status === 0 && (!journey || Boolean(recorded)), evidence };
}

const journeys = readdirSync(scripts)
    .filter((f) => /^journey-.*\.mjs$/.test(f))
    .sort();
const doctor = run('doctor.mjs', { journey: false });
const results = doctor.ok ? journeys.map((f) => run(f, { journey: true })) : [];

const lines = [
    '',
    '### Verify pass',
    '',
    `Build: \`${forward[3]}\``,
    '',
    '| Check | Result | Evidence |',
    '|---|---|---|',
];
for (const r of [doctor, ...results])
    lines.push(`| ${r.file} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.evidence ? `\`${r.evidence}\`` : ''} |`);
if (!doctor.ok) lines.push('', 'Doctor failed, so no journey ran.');
if (!journeys.length) lines.push('', 'No journey-*.mjs found, so nothing was verified.');
console.log(lines.join('\n'));
process.exitCode = doctor.ok && results.length > 0 && results.every((r) => r.ok) ? 0 : 1;
