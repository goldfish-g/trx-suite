// Converts a TombEngine game off the page's thread (run.ts), and keeps its
// files in the library itself, so none of them passes through the page.

import { convertGame, UnplayableGameError } from 'ten-converter';
import { putGameDataFile } from '../../gamedata/store';
import { ArchiveError, DamagedArchiveError, readArchive } from '../../lib/archive';
import { isNoRoom } from '../../lib/noRoom';
import type { TenFailure, TenReply, TenRequest } from './protocol';
import { convertInto } from './run';

const reply = (message: TenReply) => (self as unknown as Worker).postMessage(message);

let go: (() => void) | null = null;
const turn = () =>
    new Promise<void>((resolve) => {
        go = resolve;
        reply({ kind: 'next' });
    });

/** A worker has no <video>, so the page tries the films. */
let tried: ((shown: boolean) => void) | null = null;
const showsVideo = (film: Blob, width: number, height: number) =>
    new Promise<boolean>((resolve) => {
        tried = resolve;
        reply({ kind: 'try', film, width, height });
    });

function whyOf(error: unknown): TenFailure {
    if (error instanceof UnplayableGameError) return 'unplayable';
    if (error instanceof DamagedArchiveError) return 'damaged';
    if (error instanceof ArchiveError) return 'archive';
    if (isNoRoom(error)) return 'space';
    return 'other';
}

self.onmessage = async ({ data }: MessageEvent<TenRequest>) => {
    if (data.kind === 'go') {
        go?.();
        return;
    }
    if (data.kind === 'tried') {
        tried?.(data.shown);
        return;
    }
    const { archive, place } = data;
    try {
        const files =
            archive instanceof Blob ? await readArchive(archive) : archive.map(({ path, blob }) => ({ path, size: blob.size, read: async () => blob }));
        const made = await convertInto({
            archive: files,
            convertGame,
            store: (path, blob) => putGameDataFile({ gamedataId: place, path, blob }),
            turn,
            showsVideo,
            onProgress: (progress) => reply({ kind: 'progress', ...progress }),
        });
        reply({ kind: 'done', ...made });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const why = whyOf(error);
        reply({ kind: 'failed', why, message: why === 'other' && error instanceof Error ? (error.stack ?? message) : message });
    }
};
