// Chromium on a device that is completely full.
//
// A write that fails there for want of space closes every database of the
// site, and leaves half a record at the end of the journal they share. What
// comes next decides whether the player's games and saves survive. Opening a
// database while the device is still full can lose them all. So can the first
// write once there is room: it goes behind the half record, and the next time
// the browser starts, it takes the journal for damaged and begins with empty
// databases. (Chromium 151, tried on a full disk. Firefox and Safari refuse
// the write and lose nothing.)
//
// So no database opens until there is room, and before anything else is
// written the journal is replaced: a few megabytes, written and deleted
// again, make Chromium begin a new one. That room must come from outside the
// app, which cannot be opened to remove a game before.

import { create } from 'zustand';
import { giveUpReserve, lookForRoom } from './reserve';

/** Set from the failure until the journal is replaced; every page of the app goes by it. */
const HURT_KEY = 'trx-suite:storage-hurt';
/** One page at a time looks for room and replaces the journal. */
const LOCK = 'trx-suite-storage';
/** Room for the journal's replacement, and some to spare. */
const ROOM_BYTES = 12 * 1024 * 1024;
const JOURNAL_BYTES = 5 * 1024 * 1024;
/** Small enough to go into the journal, rather than into files of their own. */
const PIECE_BYTES = 32 * 1024;
const JOURNAL_DB = 'trx-suite-journal';
/**
 * How long to wait before looking for room again, longer each time: a look
 * takes what is left on the device for a moment.
 */
export const LOOK_AGAIN_MS = 10_000;
export const LOOK_AGAIN_MAX_MS = 120_000;

/** The device was looked at just now, and has no room. */
export class DeviceFullError extends DOMException {
    /** Whether the browser would not notice room before it is started again. */
    readonly untilRestart: boolean;

    constructor(untilRestart = false) {
        super('The device is full.', 'QuotaExceededError');
        this.untilRestart = untilRestart;
    }
}

export const isChromium = () => typeof navigator !== 'undefined' && 'userAgentData' in navigator;

/** Whether the library waits for room on the device, and whether room alone will do: the player should know. */
export const useStorageFull = create<{ full: boolean; restart: boolean }>(() => ({ full: false, restart: false }));

/** Stands in for the mark where the page may not keep one, and in a worker, which has no localStorage. */
let hurtHere = false;
let mending: Promise<void> | null = null;

/** Whether a change was refused because the device, or what this site may use of it, is full. */
export function isNoRoom(error: unknown): boolean {
    return error instanceof DOMException && (error.name === 'QuotaExceededError' || error.message.includes('NO_SPACE'));
}

/** The browser closed the databases, or could not open one: more than a plain refusal. Never throws. */
export function noteStorageHurt(): void {
    if (!isChromium()) return;
    try {
        localStorage.setItem(HURT_KEY, '1');
    } catch {
        hurtHere = true;
    }
}

/** Whether that was so, and nothing has been written since. */
export function isStorageHurt(): boolean {
    if (!isChromium()) return false;
    try {
        return hurtHere || localStorage.getItem(HURT_KEY) !== null;
    } catch {
        return hurtHere;
    }
}

function noteStorageMended(): void {
    hurtHere = false;
    try {
        localStorage.removeItem(HURT_KEY);
    } catch {
        // Then it was never set.
    }
}

/** Runs a task while no other page of the app runs one. */
async function alone(task: () => Promise<void>): Promise<void> {
    await (navigator.locks === undefined ? task() : navigator.locks.request(LOCK, task));
}

/** To be awaited before a database is opened. Rejects while the device is full, after such a failure. */
export function storageMended(): Promise<void> {
    if (!isStorageHurt()) return Promise.resolve();
    mending ??= alone(async () => {
        // Another page may have been at it meanwhile.
        if (isStorageHurt()) await mend();
    }).finally(() => {
        mending = null;
    });
    return mending;
}

/** The same for the library, which nothing shows without: waits until there is room, and says so meanwhile. */
export async function storageMendedAtLast(): Promise<void> {
    for (let wait = LOOK_AGAIN_MS; ; wait = Math.min(2 * wait, LOOK_AGAIN_MAX_MS)) {
        const error = await storageMended().then(() => null, (reason: unknown) => reason);
        // A worker's page hears of it instead.
        const full = isNoRoom(error) && typeof document !== 'undefined';
        const restart = full && error instanceof DeviceFullError && error.untilRestart;
        const shown = useStorageFull.getState();
        if (shown.full !== full || shown.restart !== restart) useStorageFull.setState({ full, restart });
        if (error === null) return;
        if (!full) throw error;
        await comeBackOr(wait);
    }
}

/** Waits, but no longer than until the player comes back to the page, perhaps from making room. */
function comeBackOr(ms: number): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', seen);
            window.removeEventListener('focus', seen);
            resolve();
        };
        const seen = () => {
            if (!document.hidden) done();
        };
        const timer = setTimeout(done, ms);
        document.addEventListener('visibilitychange', seen);
        window.addEventListener('focus', seen);
    });
}

async function mend(): Promise<void> {
    let room = await lookForRoom(ROOM_BYTES);
    if (room === 'no' && (await giveUpReserve())) room = await lookForRoom(ROOM_BYTES);
    if (room === 'no') throw new DeviceFullError();
    try {
        await replaceJournal();
    } catch (error) {
        console.warn('[storage] the journal could not be replaced:', error);
        // With room for it, the browser cannot open its databases at all, and says why.
        if (room === 'yes' && (await lookForRoom(ROOM_BYTES)) === 'yes') throw error;
        // Assumed room was none, or it went to something else meanwhile. Nothing may open yet. A browser that
        // refuses its files goes on refusing the databases too, with room or without, until it is started again.
        throw new DeviceFullError(room === 'assumed');
    }
    noteStorageMended();
    console.info('[storage] there is room again, and the databases have a new journal');
}

async function replaceJournal(): Promise<void> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(JOURNAL_DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore('pieces');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('pieces', 'readwrite');
            // Noise, which does not compress to nothing.
            const piece = crypto.getRandomValues(new Uint8Array(PIECE_BYTES));
            for (let at = 0; at < JOURNAL_BYTES; at += PIECE_BYTES) tx.objectStore('pieces').put(piece, at);
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
        indexedDB.deleteDatabase(JOURNAL_DB);
    }
}
