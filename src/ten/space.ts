// Whether the browser grants a game the space it takes. TombEngine's games
// are large: while one installs, its archive and its files are both there.

import { formatBytes } from '../ui/format';

export class SpaceError extends Error {
    constructor(needed: number, free: number) {
        super(`Not enough space: it needs ${formatBytes(needed)}, and this browser has ${formatBytes(Math.max(0, free))} left.`);
        this.name = 'SpaceError';
    }
}

/** What installing a game takes at most, by the size of its archive. */
export function spaceToInstall(archiveBytes: number): number {
    return archiveBytes * 2;
}

/** What the browser still grants this app, or null when it does not say. */
async function freeSpace(): Promise<number | null> {
    try {
        const { quota, usage } = await navigator.storage.estimate();
        return quota === undefined || usage === undefined ? null : quota - usage;
    } catch {
        return null;
    }
}

/** Throws a SpaceError when the browser has less than this left. */
export async function ensureSpace(needed: number): Promise<void> {
    let free = await freeSpace();
    if (free === null || free >= needed) return;
    // Some browsers grant more to an app that may keep its files for good.
    if (await navigator.storage.persist?.().catch(() => false)) free = (await freeSpace()) ?? free;
    if (free < needed) throw new SpaceError(needed, free);
}
