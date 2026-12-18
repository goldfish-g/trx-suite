// Whether TRX can play a level's archive, as the page's converter finds: the
// server runs this as a child process (server/src/unplayable.ts) before it
// believes a player's report that TRX cannot play a level. It reads the
// archive as the page does (lib/archive) and converts it the same way
// (run.ts), then answers through the IPC channel, or prints, one of
//   { verdict: 'unplayable', reason }   the converter says TRX cannot play it
//   { verdict: 'playable' }             it converts
//   { verdict: 'error', message }       it fails some other way
//
//   node check.mjs <archive> <title> <modId>
//   node check.mjs --version      answers { version }: the converter it runs
//
// With --package it also keeps the result, for devices that cannot convert
// for themselves (server/src/packages.ts): the package's files go into
// <outDir> by their paths there (games/<modId>/…), and it answers
//   { verdict: 'packaged', engine, extendsMod, needs }
//
//   node check.mjs --package <archive> <title> <modId> <outDir>
//
// vite.checker.config.ts builds it, with everything it uses, into
// server-dist/checker/check.mjs, as the server's image has none of the
// page's packages. Type-checked by tsconfig.converter.json.

import { openAsBlob } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { readModMeta } from '../../games/detect';
import unrarWasm from 'virtual:unrar-wasm';
import { readArchive } from '../../lib/archive';
import { setUnrarWasm } from '../../lib/archive/rar';
import type { BaseNeed, ConvertFile } from './protocol.ts';
import { convertFiles, UnplayableLevelError } from './run.ts';

declare const __CONVERTER_VERSION__: string;

export type CheckAnswer =
    | { verdict: 'unplayable'; reason: string }
    | { verdict: 'playable' }
    | { verdict: 'error'; message: string }
    | { verdict: 'packaged'; engine: number; extendsMod: string | null; needs: BaseNeed[] }
    | { version: string };

async function check(archive: string, title: string, modId: string, outDir?: string): Promise<CheckAnswer> {
    try {
        const entries = await readArchive(await openAsBlob(archive));
        const files: ConvertFile[] = [];
        for (const entry of entries) {
            if (entry.path.endsWith('/')) continue;
            files.push({ path: entry.path, data: new Uint8Array(await (await entry.read()).arrayBuffer()) });
        }
        const converted = await convertFiles({ title, modId, files });
        if (outDir === undefined) return { verdict: 'playable' };

        const root = resolve(outDir);
        for (const file of converted.files) {
            const to = resolve(root, file.path);
            if (!to.startsWith(root + sep)) throw new Error(`The converter made a file outside the package: ${file.path}`);
            await mkdir(dirname(to), { recursive: true });
            await writeFile(to, file.data);
        }
        const gameflow = converted.files.find((file) => file.path === `games/${modId}/gameflow.json5`);
        if (gameflow === undefined) throw new Error('The converter made no game flow for this level.');
        const meta = readModMeta(new TextDecoder().decode(gameflow.data));
        const engine = meta.engine === 1 || meta.engine === 2 || meta.engine === 3 || meta.engine === 4 ? meta.engine : converted.gameVersion;
        return { verdict: 'packaged', engine, extendsMod: meta.extendsMod ?? null, needs: converted.needs };
    } catch (error) {
        if (error instanceof UnplayableLevelError) return { verdict: 'unplayable', reason: error.message };
        return { verdict: 'error', message: error instanceof Error ? error.message : String(error) };
    }
}

async function main(): Promise<void> {
    // The converter tells the console what it changes; the answer alone goes out.
    console.log = console.error;
    console.info = console.error;
    const args = process.argv.slice(2);
    let answer: CheckAnswer;
    if (args[0] === '--version') {
        answer = { version: __CONVERTER_VERSION__ };
    } else if (args.length === 3) {
        setUnrarWasm(Uint8Array.from(atob(unrarWasm), (c) => c.charCodeAt(0)).buffer);
        answer = await check(args[0], args[1], args[2]);
    } else if (args.length === 5 && args[0] === '--package') {
        setUnrarWasm(Uint8Array.from(atob(unrarWasm), (c) => c.charCodeAt(0)).buffer);
        answer = await check(args[1], args[2], args[3], args[4]);
    } else {
        console.error('usage: node check.mjs <archive> <title> <modId> | --package <archive> <title> <modId> <outDir> | --version');
        process.exit(2);
    }
    if (process.send !== undefined) {
        // Whatever the converter left running, the answer is all there is to wait for.
        process.send(answer, () => process.exit(0));
    } else {
        process.stdout.write(JSON.stringify(answer) + '\n', () => process.exit(0));
    }
}

void main();
