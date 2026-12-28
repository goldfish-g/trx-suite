// Finds the custom levels a new converter makes something else of, so the
// custom levels screen offers to download only those again
// (src/custom/convert/offer.ts). Converts every level of a collection with
// the checker of the last release and with this one, compares the packages
// file by file and writes the levels that came out the same into
// src/custom/convert/same.json.
//
//   node scripts/compare-converters.mjs <older check.mjs> <newer check.mjs> <results.jsonl> <collection>... [--workers=2]
//
// A checker is what `vite build -c vite.checker.config.ts` makes. A
// collection is a folder with <level id>.zip files and a levels.tsv, whose
// columns are engine, level id, file id, size, date and name. The results
// file keeps one line per level: a run that was interrupted goes on where it
// was, and the lines of the others say which files changed.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const workers = Number(args.find((arg) => arg.startsWith('--workers='))?.slice(10) ?? 2);
const [older, newer, results, ...collections] = args.filter((arg) => !arg.startsWith('--'));
if (collections.length === 0) {
    console.error('usage: node scripts/compare-converters.mjs <older check.mjs> <newer check.mjs> <results.jsonl> <collection>... [--workers=2]');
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

async function compare(level) {
    const before = await convert(older, level);
    const after = before === null ? null : await convert(newer, level);
    if (after === null) return false;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => before[file] !== after[file]).sort();
    appendFileSync(results, `${JSON.stringify({ level: level.id, file: level.file, changed })}\n`);
    return true;
}

const from = JSON.parse((await run(older, '--version')).answer).version;
const to = JSON.parse((await run(newer, '--version')).answer).version;
const head = JSON.stringify({ from, to });
if (!existsSync(results)) writeFileSync(results, `${head}\n`);
const read = () => readFileSync(results, 'utf8').trim().split('\n');
if (read()[0] !== head) throw new Error(`${results} compares other converters: ${read()[0]}`);

const done = new Set(read().slice(1).map((line) => JSON.parse(line).level));
const levels = collections.flatMap((folder) =>
    readFileSync(join(folder, 'levels.tsv'), 'utf8').split('\n').map((line) => line.split('\t'))
        .filter((cells) => Number(cells[1]) > 0)
        .map((cells) => ({ id: Number(cells[1]), file: Number(cells[2]), name: cells[5] || `Level ${cells[1]}`, archive: join(folder, `${cells[1]}.zip`) })))
    .filter((level) => existsSync(level.archive) && !done.has(level.id));
console.log(`${from} -> ${to}: ${levels.length} levels to compare, ${done.size} done before`);

const again = [];
await Promise.all(Array.from({ length: workers }, async () => {
    for (let level = levels.shift(); level !== undefined; level = levels.shift()) {
        if (!(await compare(level))) again.push(level);
    }
}));
// A large level needs the memory for itself.
for (const level of again) {
    if (!(await compare(level))) console.log(`${level.id} was not compared: a converter ended early`);
}

const lines = read().slice(1).map((line) => JSON.parse(line));
const same = lines.filter((line) => line.changed.length === 0).map((line) => line.file);
const table = JSON.parse(readFileSync(TABLE, 'utf8'));
const kept = table.to === to ? table.from : {};
writeFileSync(TABLE, `${JSON.stringify({ to, from: { ...kept, [from]: [...new Set(same)].sort((a, b) => a - b) } })}\n`);
console.log(`${lines.length} compared: ${same.length} the same, ${lines.length - same.length} changed`);
