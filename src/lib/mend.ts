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
// again, make Chromium begin a new one.

/** Set from the failure until the journal is replaced; every page of the app goes by it. */
const HURT_KEY = 'trx-suite:storage-hurt';
/** Room for the journal's replacement, and some to spare. */
const ROOM_BYTES = 32 * 1024 * 1024;
const ROOM_FILE = 'room';
const JOURNAL_BYTES = 5 * 1024 * 1024;
/** Small enough to go into the journal, rather than into files of their own. */
const PIECE_BYTES = 32 * 1024;
const JOURNAL_DB = 'trx-suite-journal';

export const isChromium = () => typeof navigator !== 'undefined' && 'userAgentData' in navigator;

let mending: Promise<void> | null = null;

/** The browser closed the databases, or could not open one: more than a plain refusal. */
export function noteStorageHurt(): void {
    if (isChromium()) localStorage.setItem(HURT_KEY, '1');
}

/** To be awaited before a database is opened. Rejects while the device is full, after such a failure. */
export function storageMended(): Promise<void> {
    if (!isChromium() || localStorage.getItem(HURT_KEY) === null) return Promise.resolve();
    mending ??= mend().finally(() => {
        mending = null;
    });
    return mending;
}

async function mend(): Promise<void> {
    await checkRoom();
    await replaceJournal();
    localStorage.removeItem(HURT_KEY);
    console.info('[storage] there is room again, and the databases have a new journal');
}

/** Writes a file outside the databases, which a full device refuses without harm. */
async function checkRoom(): Promise<void> {
    const root = await navigator.storage.getDirectory().catch(() => null);
    // No such files here, so nothing to go by.
    if (root === null) return;
    try {
        const file = await root.getFileHandle(ROOM_FILE, { create: true });
        const out = await file.createWritable();
        await out.write(new Uint8Array(ROOM_BYTES));
        await out.close();
    } catch (error) {
        console.warn('[storage] no room yet to go on:', error);
        throw new DOMException('The device is full.', 'QuotaExceededError');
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
