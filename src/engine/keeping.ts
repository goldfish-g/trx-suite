// Keeps what a game writes in the browser's storage, and knows when a save
// the player made is not there.
//
// A game's files live in memory, and writeStorage copies them to a database.
// The browser can refuse that, or never answer:
// - There is no room. This site has all it gets of the device, and then what
//   the app can download again makes way for the save; or the device itself
//   is full, and then nothing can be deleted either.
// - The database is out of reach. Safari drops the connection while the app is
//   in the background. Or the browser has cleared the site's data, which
//   Chrome does by itself on a full device; then the profile is gone too, and
//   nothing would lead back to a save written now.
// So it tries again a few times, at once. Only a save still not kept after
// that is news for the player, and it is tried again every few seconds, and
// with everything the game writes, until it is.

import { isStorageFull, storageTimes, writeStorage, type Idbfs, type Mount } from '../cloud/idbfs';

/**
 * What the player should know of a save: it is not on the device because
 * storage is full, or for a reason unknown; or it is by now, after all.
 */
export type SaveNews = 'full' | 'lost' | 'kept';

export interface KeepingOptions {
    idbfs(): Idbfs;
    /** The storages to write out: those read in before. */
    mounts(): Mount[];
    /** Whether the player's profile is still there, without which nobody finds the saves again. */
    profileThere(): Promise<boolean>;
    /** Drops something that can be downloaded again. False once there is nothing left. */
    makeRoom(): Promise<boolean>;
    /** Everything written so far is on the device. */
    onWritten(): void;
    onSaveNews(news: SaveNews): void;
}

export interface Keeping {
    /** The game has just written a file, a save or its settings. */
    noteWritten(): void;
    /** Writes everything out. Resolves with whether it is on the device. */
    flush(): Promise<boolean>;
}

/** How long to wait before each further try. */
const TRIES_MS = [300, 1200, 3000];
/** How long until the next round of tries for a save the player heard is not kept, longer each time. */
const LATER_MS = 10_000;
const LATER_MAX_MS = 60_000;
/** How long the storage may take to answer. */
const ANSWER_MS = 5000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What the storage answers, or an error when it does not. */
async function answerOf<T>(asked: Promise<T>): Promise<T> {
    let limit: ReturnType<typeof setTimeout> | undefined;
    const silence = new Promise<never>((_, reject) => {
        limit = setTimeout(() => reject(new Error('The browser storage did not answer.')), ANSWER_MS);
    });
    try {
        return await Promise.race([asked, silence]);
    } finally {
        clearTimeout(limit);
    }
}

export function createKeeping(options: KeepingOptions): Keeping {
    /** The saves not known to be on the device: when each was made, and whether the player heard. */
    const waiting = new Map<string, { time: number; told: boolean }>();
    /** Whether the last the player heard is that a save is not kept. */
    let badNews = false;
    /** Whether something was refused for want of room since the last time all went well. */
    let full = false;
    let later: ReturnType<typeof setTimeout> | undefined;
    let laterMs = LATER_MS;
    let last: Promise<boolean> = Promise.resolve(true);
    /** Whether the last flush asked for has yet to begin, and will take in what is written until then. */
    let queued = false;

    const attempt = async () => {
        const going = new Map(waiting);
        const idbfs = options.idbfs();
        for (const mount of options.mounts()) await answerOf(writeStorage(idbfs, mount));
        if (!(await answerOf(options.profileThere()))) throw new Error("The browser has cleared this site's storage.");
        full = false;
        // One made meanwhile waits for the flush it asked for.
        for (const [path, save] of going) if (waiting.get(path) === save) waiting.delete(path);
    };

    /** Tries until it works or there is no use: null, or the last error. */
    const tryAll = async (): Promise<unknown> => {
        for (let tries = 0; ; tries++) {
            try {
                await attempt();
                return null;
            } catch (error) {
                console.warn('[storage] saving failed:', error);
                full ||= isStorageFull(error);
                if (tries === TRIES_MS.length) return error;
                if (isStorageFull(error) && !(await answerOf(options.makeRoom()).catch(() => false)) && tries > 0) return error;
                await sleep(TRIES_MS[tries]!);
            }
        }
    };

    const flush = () => {
        if (queued) return last;
        queued = true;
        last = last.then(async () => {
            queued = false;
            clearTimeout(later);
            const error = await tryAll();
            if (error === null) {
                if (badNews && waiting.size === 0) {
                    badNews = false;
                    options.onSaveNews('kept');
                }
                laterMs = LATER_MS;
                options.onWritten();
                return true;
            }
            console.error('[storage] not saved:', error);
            const untold = [...waiting.values()].filter((save) => !save.told);
            if (untold.length > 0) {
                for (const save of untold) save.told = true;
                badNews = true;
                options.onSaveNews(full ? 'full' : 'lost');
                laterMs = LATER_MS;
            }
            later = setTimeout(() => void flush(), laterMs);
            laterMs = Math.min(2 * laterMs, LATER_MAX_MS);
            return false;
        });
        return last;
    };

    return {
        noteWritten() {
            const idbfs = options.idbfs();
            for (const mount of options.mounts()) {
                const times = storageTimes(idbfs, mount);
                const newest = Math.max(0, ...times.values());
                // The file just written is the newest: a save, or else the settings.
                for (const [path, time] of times) {
                    if (time !== newest || !path.startsWith(`${mount.mountpoint}/saves/`)) continue;
                    if (waiting.get(path)?.time !== time) waiting.set(path, { time, told: false });
                }
            }
        },
        flush,
    };
}
