// Whether the browser grants a game the space it takes. TombEngine's games
// are large: while one installs, its archive and its files are both there.

import { formatBytes } from '../ui/format';

export class SpaceError extends Error {
    constructor(needed: number, free?: number) {
        super(
            free === undefined
                ? `Not enough space: it needs ${formatBytes(needed)} free.`
                : `Not enough space: it needs ${formatBytes(needed)}, and this browser has ${formatBytes(Math.max(0, free))} left.`,
        );
        this.name = 'SpaceError';
    }
}

/** Games unpack to at most a third more than their archive (90 of them measured). */
const UNPACKING = 1.35;

/** What installing a game takes at most: its archive, and its files, whose size the server tells for most. */
export function spaceToInstall(archiveBytes: number, installedBytes = Math.round(archiveBytes * UNPACKING)): number {
    return archiveBytes + installedBytes;
}

/** What the browser says it still grants this app, or null when it does not say. */
async function freeSpace(): Promise<number | null> {
    try {
        const { quota, usage } = await navigator.storage.estimate();
        return quota === undefined || usage === undefined ? null : quota - usage;
    } catch {
        return null;
    }
}

/**
 * Whether the browser lets this much be stored. Chrome says that 10 GB are
 * left whatever the device has, and is held to the truth by making a file of
 * that size for a moment; nothing is written into it (space-worker.ts).
 */
async function grants(bytes: number): Promise<boolean> {
    if (typeof Worker === 'undefined') return true;
    const worker = new Worker(new URL('./space-worker.ts', import.meta.url), { type: 'module', name: 'space' });
    try {
        return await new Promise<boolean>((resolve) => {
            worker.onmessage = ({ data }: MessageEvent<boolean>) => resolve(data);
            worker.onerror = () => resolve(true);
            setTimeout(() => resolve(true), 5000);
            worker.postMessage(bytes);
        });
    } finally {
        worker.terminate();
    }
}

/** Throws a SpaceError when the browser has less than this left. */
export async function ensureSpace(needed: number): Promise<void> {
    if (needed <= 0) return;
    let free = await freeSpace();
    if (free !== null && free < needed) {
        // Some browsers grant more to an app that may keep its files for good.
        if (await navigator.storage.persist?.().catch(() => false)) free = (await freeSpace()) ?? free;
        if (free < needed) throw new SpaceError(needed, free);
    }
    if (!(await grants(needed))) throw new SpaceError(needed);
}
