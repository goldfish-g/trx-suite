// Finds the custom levels a new converter makes something else of, so the
// custom levels screen offers to download only those again
// (src/custom/convert/offer.ts). Converts every level of a collection with
// the checker of the last release and with this one, compares the packages
// file by file and writes the levels that came out the same into
// src/custom/convert/same.json.
//
//   node scripts/compare-converters.mjs <older check.mjs> <newer check.mjs> <results folder> <collection>... [--workers=2]
//
// A checker is what `vite build -c vite.checker.config.ts` makes. A
// collection is a folder with <level id>.zip files and a levels.tsv, whose
// columns are engine, level id, file id, size, date and name. The results
// folder keeps what each converter made, one line per level in
// <converter>.jsonl: a run that was interrupted goes on where it was, and the
// next release needs only its own converter run. <older>-<newer>.txt says
// which files of which level changed.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const workers = Number(args.find((arg) => arg.startsWith('--workers='))?.slice(10) ?? 2);
const [older, newer, results, ...collections] = args.filter((arg) => !arg.startsWith('--'));
if (collections.length === 0) {
    console.error('usage: node scripts/compare-converters.mjs <older check.mjs> <newer check.mjs> <results folder> <collection>... [--workers=2]');
    process.exit(2);
}
const TABLE = fileURLToPath(new URL('../src/custom/convert/same.json', import.meta.url));

/** Runs a checker; `died` when it was killed, for want of memory as a rule. */
function run(checker, ...rest) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [checker, ...rest], { stdio: ['ignore', 'pipe', 'ignore'] });
        let text = '';
        child.stdout.on('data', (data) => (text += data));
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ died: signal !== null || code === 134 || code === 137, answer: text.trim().split('\n').at(-1) ?? '' }));
    });
}

function hashOf(path) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        createReadStream(path).on('data', (data) => hash.update(data)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
    });
}

/** What a checker makes of a level: its answer, which names the files the server adds, and a hash of each file. */
async function convert(checker, level) {
    const out = mkdtempSync(join(tmpdir(), 'compare-'));
    try {
        const { died, answer } = await run(checker, '--package', level.archive, level.name, `custom-${level.id}`, out);
        if (died) return null;
        const files = { '(answer)': answer };
        for (const entry of readdirSync(out, { recursive: true, withFileTypes: true })) {
            const path = join(entry.parentPath, entry.name);
            if (entry.isFile()) files[relative(out, path)] = await hashOf(path);
        }
        return files;
    } finally {
        rmSync(out, { recursive: true, force: true });
    }
}

/** Converts the levels that are not in the converter's results yet, and returns those results by level. */
async function convertAll(checker, version, levels) {
    const file = join(results, `${version}.jsonl`);
    const read = () => new Map((existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []).filter(Boolean).map((line) => [JSON.parse(line).level, JSON.parse(line)]));
    const done = read();
    const todo = levels.filter((level) => done.get(level.id)?.file !== level.file);
    console.log(`${version}: ${todo.length} levels to convert, ${levels.length - todo.length} done before`);
    const one = async (level) => {
        const files = await convert(checker, level);
        if (files !== null) appendFileSync(file, `${JSON.stringify({ level: level.id, file: level.file, files })}\n`);
        return files !== null;
    };
    const again = [];
    await Promise.all(Array.from({ length: workers }, async () => {
        for (let level = todo.shift(); level !== undefined; level = todo.shift()) {
            if (!(await one(level))) again.push(level);
        }
    }));
    // A large level needs the memory for itself.
    for (const level of again) {
        if (!(await one(level))) console.log(`${level.id} was not converted: the converter ended early`);
    }
    return read();
}

const levels = collections.flatMap((folder) =>
    readFileSync(join(folder, 'levels.tsv'), 'utf8').split('\n').map((line) => line.split('\t'))
        .filter((cells) => Number(cells[1]) > 0)
        .map((cells) => ({ id: Number(cells[1]), file: Number(cells[2]), name: cells[5] || `Level ${cells[1]}`, archive: join(folder, `${cells[1]}.zip`) })))
    .filter((level) => existsSync(level.archive));
const from = JSON.parse((await run(older, '--version')).answer).version;
const to = JSON.parse((await run(newer, '--version')).answer).version;
mkdirSync(results, { recursive: true });
const before = await convertAll(older, from, levels);
const after = await convertAll(newer, to, levels);

const same = [];
const report = [];
for (const { id, file, name } of levels) {
    const [a, b] = [before.get(id)?.files, after.get(id)?.files];
    if (a === undefined || b === undefined) continue;
    const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((path) => a[path] !== b[path]).sort();
    if (changed.length === 0) same.push(file);
    else report.push(`${id} ${name}: ${changed.join(', ')}`);
}
writeFileSync(join(results, `${from}-${to}.txt`), `${report.join('\n')}\n`);
const table = JSON.parse(readFileSync(TABLE, 'utf8'));
const kept = table.to === to ? table.from : {};
writeFileSync(TABLE, `${JSON.stringify({ to, from: { ...kept, [from]: [...new Set(same)].sort((x, y) => x - y) } })}\n`);
console.log(`${same.length} levels come out the same, ${report.length} change`);
