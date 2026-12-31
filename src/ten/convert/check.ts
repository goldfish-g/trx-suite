// Whether a TombEngine game can be played, as its converter finds: the
// server's checker for these games, as src/custom/convert/check.ts is for
// TRX's levels, with the same questions and answers.
//
//   node check-ten.mjs <archive> <title> <modId>
//   node check-ten.mjs --look <address> <size>
//   node check-ten.mjs --version      answers { version }: the converter it runs
//
// A game reaches two gigabytes, so it is read a file at a time, and only what
// can stand in the way of playing it: its scripts, and its levels, each of
// which an older TombEngine's is converted in full. Films and shaders cannot,
// and take the longest.
//
// A look reads a few megabytes of an archive where TRCustoms keeps it: enough for
// all the converter refuses a game for by its scripts and by how its levels begin,
// and for what a game needs that not every device has. Levels
// of an older TombEngine are not converted then, so a player's report still counts.
//
// Both tell what the game takes once installed. Its films count as they were sent,
// but for those the beginning of which says that they are made smaller.

import { openAsBlob } from 'node:fs';
import { convertGame, sizeFromHead, UnplayableGameError, type GameFile, type GameNeeds } from 'ten-converter';
import unrarWasm from 'virtual:unrar-wasm';
import { readArchive } from '../../lib/archive';
import { setUnrarWasm } from '../../lib/archive/rar';
import { rangesOf, remoteBlob } from './remote';

type Answer =
    | { verdict: 'unplayable'; reason: string }
    | { verdict: 'playable'; needs: GameNeeds & { installedBytes: number } }
    | { verdict: 'error'; message: string }
    | { version: string | null };

const FILM = /\.(?:mp4|mkv|avi|webm|wmv|mov|m4v|mpe?g|ogv|flv)$/i;
const SHADER = /\.(?:hlsli?|fx|h)$/i;
/** Films under this are not worth a look at their beginning. */
const LARGE_FILM = 8 * 2 ** 20;
const FILM_HEAD = 256 * 1024;
/** All a look may read: of the 90 games known, most take 3 MB and one takes 12. */
const LOOK_BYTES = 96 * 2 ** 20;

async function filmBytes({ size, head }: GameFile): Promise<number> {
    if (size < LARGE_FILM || head === undefined) return size;
    try {
        // Of a file elsewhere it is no real Blob (remote.ts), which the converter wants.
        const beginning = await (await head(FILM_HEAD)).arrayBuffer();
        return await sizeFromHead(new Blob([beginning]), size);
    } catch {
        return size;
    }
}

export async function checkGame(archive: GameFile[], { levels = true } = {}): Promise<Answer> {
    try {
        const { files, needs, root } = await convertGame(
            archive.filter(({ path }) => !FILM.test(path) && !SHADER.test(path)),
            {},
        );
        if (levels) for (const file of files) if (file.migratedFrom !== undefined) await file.read();
        let installedBytes = files.reduce((sum, { size }) => sum + size, 0);
        const inGame = root === '' ? '' : `${root}/`;
        for (const file of archive) if (FILM.test(file.path) && file.path.startsWith(inGame)) installedBytes += await filmBytes(file);
        return { verdict: 'playable', needs: { ...needs, installedBytes } };
    } catch (error) {
        if (error instanceof UnplayableGameError) return { verdict: 'unplayable', reason: error.message };
        return { verdict: 'error', message: error instanceof Error ? error.message : String(error) };
    }
}

async function main(args: string[]): Promise<void> {
    let answer: Answer;
    if (args[0] === '--version') {
        answer = { version: __TEN_CONVERTER_VERSION__ };
    } else if (args[0] === '--look' && args.length === 3) {
        answer = await readArchive(remoteBlob(rangesOf(args[1]!), Number(args[2]), LOOK_BYTES)).then(
            (archive) => checkGame(archive, { levels: false }),
            (error: Error) => ({ verdict: 'error', message: error.message }),
        );
    } else if (args.length === 3) {
        setUnrarWasm(Uint8Array.from(atob(unrarWasm), (c) => c.charCodeAt(0)).buffer);
        answer = await openAsBlob(args[0]!)
            .then(readArchive)
            .then((archive) => checkGame(archive), (error: Error) => ({ verdict: 'error', message: error.message }));
    } else {
        console.error('usage: node check-ten.mjs <archive> <title> <modId> | --look <address> <size> | --version');
        process.exit(2);
    }
    if (process.send !== undefined) process.send(answer, () => process.exit(0));
    else process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0));
}

void main(process.argv.slice(2));
