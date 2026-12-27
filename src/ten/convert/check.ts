// Whether a TombEngine game can be played, as its converter finds: the
// server's checker for these games, as src/custom/convert/check.ts is for
// TRX's levels, with the same questions and answers.
//
//   node check-ten.mjs <archive> <title> <modId>
//   node check-ten.mjs --version      answers { version }: the converter it runs
//
// A game reaches two gigabytes, so it is read a file at a time, and only what
// can stand in the way of playing it: its scripts, and its levels, each of
// which an older TombEngine's is converted in full. Films and shaders cannot,
// and take the longest.

import { openAsBlob } from 'node:fs';
import { convertGame, UnplayableGameError, type GameFile } from 'ten-converter';
import unrarWasm from 'virtual:unrar-wasm';
import { readArchive } from '../../lib/archive';
import { setUnrarWasm } from '../../lib/archive/rar';

type Answer = { verdict: 'unplayable'; reason: string } | { verdict: 'playable' } | { verdict: 'error'; message: string } | { version: string | null };

const PASSED_OVER = /\.(?:mp4|mkv|avi|webm|wmv|mov|m4v|mpe?g|ogv|flv|hlsli?|fx|h)$/i;

export async function checkGame(archive: GameFile[]): Promise<Answer> {
    try {
        const { files } = await convertGame(
            archive.filter(({ path }) => !PASSED_OVER.test(path)),
            {},
        );
        for (const file of files) if (file.migratedFrom !== undefined) await file.read();
        return { verdict: 'playable' };
    } catch (error) {
        if (error instanceof UnplayableGameError) return { verdict: 'unplayable', reason: error.message };
        return { verdict: 'error', message: error instanceof Error ? error.message : String(error) };
    }
}

async function main(args: string[]): Promise<void> {
    let answer: Answer;
    if (args[0] === '--version') {
        answer = { version: __TEN_CONVERTER_VERSION__ };
    } else if (args.length === 3) {
        setUnrarWasm(Uint8Array.from(atob(unrarWasm), (c) => c.charCodeAt(0)).buffer);
        answer = await openAsBlob(args[0]!)
            .then(readArchive)
            .then(checkGame, (error: Error) => ({ verdict: 'error', message: error.message }));
    } else {
        console.error('usage: node check-ten.mjs <archive> <title> <modId> | --version');
        process.exit(2);
    }
    if (process.send !== undefined) process.send(answer, () => process.exit(0));
    else process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0));
}

void main(process.argv.slice(2));
