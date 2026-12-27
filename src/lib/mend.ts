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
// again, make Chromium begin a new one. The app itself may hold what fills
// the device, and could not be opened to remove a game; the reserve
// (reserve.ts) makes the room for that.

import { create } from 'zustand';
import { giveUpReserve } from './reserve';

/** Set from the failure until the journal is replaced; every page of the app goes by it. */
const HURT_KEY = 'trx-suite:storage-hurt';
/** One page at a time looks for room and replaces the journal. */
const LOCK = 'trx-suite-storage';
/** Room for the journal's replacement, and some to spare. */
const ROOM_BYTES = 16 * 1024 * 1024;
const ROOM_FILE = 'room';
const JOURNAL_BYTES = 5 * 1024 * 1024;
/** Small enough to go into the journal, rather than into files of their own. */
const PIECE_BYTES = 32 * 1024;
const JOURNAL_DB = 'trx-suite-journal';
/** How long to wait before looking for room again, longer each time. */
const LOOK_AGAIN_MS = 10_000;
const LOOK_AGAIN_MAX_MS = 60_000;

export const isChromium = () => typeof navigator !== 'undefined' && 'userAgentData' in navigator;

/** Whether the library waits for room on the device, which the player should know. */
export const useStorageFull = create<{ full: boolean }>(() => ({ full: false }));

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

function isStorageHurt(): boolean {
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
        try {
            await storageMended();
            if (useStorageFull.getState().full) useStorageFull.setState({ full: false });
            return;
        } catch (error) {
            // A worker's page hears of it instead.
            if (!isNoRoom(error) || typeof document === 'undefined') throw error;
        }
        useStorageFull.setState({ full: true });
        await comeBackOr(wait);
    }
}

/** Waits, but no longer than until the player comes back to the page, perhaps from making room. */
function comeBackOr(ms: number): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', seen);
            resolve();
        };
        const seen = () => {
            if (!document.hidden) done();
        };
        const timer = setTimeout(done, ms);
        document.addEventListener('visibilitychange', seen);
    });
}

async function mend(): Promise<void> {
    if (!(await isThereRoom()) && !((await giveUpReserve()) && (await isThereRoom()))) {
        throw new DOMException('The device is full.', 'QuotaExceededError');
    }
    await replaceJournal();
    noteStorageMended();
    console.info('[storage] there is room again, and the databases have a new journal');
}

/** Tries with a file outside the databases, which a full device refuses without harm. */
async function isThereRoom(): Promise<boolean> {
    const root = await navigator.storage.getDirectory().catch(() => null);
    // No such files here, so nothing to go by.
    if (root === null) return true;
    try {
        const file = await root.getFileHandle(ROOM_FILE, { create: true });
        const out = await file.createWritable();
        await out.write(new Uint8Array(ROOM_BYTES));
        await out.close();
        return true;
    } catch (error) {
        console.warn('[storage] no room yet to go on:', error);
        // Anything but the browser's refusal, such as a file it cannot write this way, says nothing of room.
        return !(error instanceof DOMException);
    } finally {
        await root.removeEntry(ROOM_FILE).catch(() => {});
    }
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
