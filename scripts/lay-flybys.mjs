// Lays the menu's flybys: the camera flights scripts/flights/<game>.json
// describes, a few points and what to look at from them for each, through the
// levels of the official games in data/catalog.json. Writes them to
// src/flyby/planned/<game>.json for the app to ship (src/flyby/planned.ts).
// Run it after changing a flight, and look at the result (dev/flyby.html):
//
//   node scripts/lay-flybys.mjs [--jobs 4] [--only tr1,tr4/karnak1.tr4]
//
// Levels are laid in parallel, in child processes of this script.

import { fork } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const { games = {} } = readJson('data/catalog.json');

function option(name, fallback) {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 ? process.argv[at + 1] : fallback;
}

if (process.env.LAY_FLYBYS_CHILD) {
    // A child: lays the flights of the levels it is sent, one at a time.
    const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
    const { layLevel } = await server.ssrLoadModule('/scripts/flights/level.ts');
    process.on('message', async (job) => {
        if (job === null) process.exit(0);
        try {
            process.send({ job, ...(await layLevel(resolve(root, 'data', games[job.mod]), job.file, job.flights)) });
        } catch (error) {
            process.send({ job, error: String(error?.message ?? error) });
        }
    });
    process.send({ ready: true });
} else {
    const only = option('only', '').toLowerCase().split(',').filter(Boolean);
    const jobs = [];
    for (const mod of Object.keys(games)) {
        if (!existsSync(join(root, `scripts/flights/${mod}.json`))) continue;
        for (const [file, flights] of Object.entries(readJson(`scripts/flights/${mod}.json`))) {
            if (only.length === 0 || only.includes(mod) || only.includes(`${mod}/${file}`)) jobs.push({ mod, file, flights });
        }
    }
    const children = Math.min(jobs.length, Number(option('jobs', Math.max(1, Math.min(4, availableParallelism() - 2)))));
    console.log(`Laying the flights of ${jobs.length} levels in ${children} processes.`);

    const laid = new Map(); // game -> level file -> what is stored for it
    const queue = [...jobs];
    let done = 0;
    let failed = 0;
    await Promise.all(
        Array.from({ length: children }, () =>
            new Promise((resolveChild) => {
                const child = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, LAY_FLYBYS_CHILD: '1' } });
                child.on('message', ({ ready, job, stored, report, error }) => {
                    if (!ready) {
                        done++;
                        if (error === undefined) laid.set(job.mod, { ...laid.get(job.mod), [job.file]: stored });
                        else failed++;
                        console.log(`[${done}/${jobs.length}] ${job.mod}/${job.file}: ${error === undefined ? report : `FAILED, ${error}`}`);
                    }
                    child.send(queue.shift() ?? null);
                });
                child.on('exit', resolveChild);
            }),
        ),
    );

    // Levels laid now replace the old ones; those the lists no longer name go.
    for (const [mod, levels] of laid) {
        const path = `src/flyby/planned/${mod}.json`;
        const old = existsSync(join(root, path)) ? readJson(path).levels : {};
        const named = Object.keys(readJson(`scripts/flights/${mod}.json`)).sort();
        const all = Object.fromEntries(named.map((file) => [file, levels[file] ?? old[file]]).filter(([, level]) => level !== undefined));
        writeFileSync(join(root, path), `${JSON.stringify({ version: 1, levels: all })}\n`);
        console.log(`Wrote ${path}`);
    }
    if (failed > 0) process.exitCode = 1;
}
