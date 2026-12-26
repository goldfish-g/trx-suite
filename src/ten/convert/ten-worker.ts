// Converts a TombEngine game off the page's thread (run.ts), and keeps its
// files in the library itself, so none of them passes through the page.

import { convertGame, UnplayableGameError } from 'ten-converter';
import { putGameDataFile } from '../../gamedata/store';
import { ArchiveError, DamagedArchiveError, readArchive } from '../../lib/archive';
import type { TenFailure, TenReply, TenRequest } from './protocol';
import { convertInto } from './run';

const reply = (message: TenReply) => (self as unknown as Worker).postMessage(message);

let go: (() => void) | null = null;
const turn = () =>
    new Promise<void>((resolve) => {
        go = resolve;
        reply({ kind: 'next' });
    });

function whyOf(error: unknown): TenFailure {
    if (error instanceof UnplayableGameError) return 'unplayable';
    if (error instanceof DamagedArchiveError) return 'damaged';
    if (error instanceof ArchiveError) return 'archive';
    if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'space';
    return 'other';
}

self.onmessage = async ({ data }: MessageEvent<TenRequest>) => {
    if (data.kind === 'go') {
        go?.();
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
            onProgress: (progress) => reply({ kind: 'progress', ...progress }),
        });
        reply({ kind: 'done', ...made });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const why = whyOf(error);
        reply({ kind: 'failed', why, message: why === 'other' && error instanceof Error ? (error.stack ?? message) : message });
    }
};
