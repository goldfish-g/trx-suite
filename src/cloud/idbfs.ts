// A profile's saves where the engine keeps them: Emscripten's IDBFS, one
// IndexedDB database per storage, named after its mount point
// (/profiles/<id>/<mod>), with a FILE_DATA store keyed by absolute path. The
// engine reads it in when a game starts and writes it out as the game saves,
// going by each entry's timestamp, so files written here with their own time
// come into the game next time it starts.

import { CLOUD_SAVE_PATH } from '../../shared/cloud.ts';
import { isNoRoom, noteStorageHurt, storageMended } from '../lib/mend';

const DB_VERSION = 21;
const STORE = 'FILE_DATA';
/** A regular file, read and write for all, as Emscripten makes them. */
const FILE_MODE = 0o100666;
const DIR_MODE = 0o40777;

interface IdbfsEntry {
    timestamp: Date;
    mode: number;
    contents?: Uint8Array;
}

/** The part of Emscripten's IDBFS object the app uses. */
export interface Idbfs {
    syncfs(mount: Mount, populate: boolean, callback: (error: unknown) => void): void;
    /** Every file and directory of a mount in memory, and when it was last written. Calls back at once. */
    getLocalSet(mount: Mount, callback: (error: unknown, set?: { entries: Record<string, { timestamp: Date }> }) => void): void;
    /** One of them, as the database holds it. Calls back at once. */
    loadLocalEntry(path: string, callback: (error: unknown, entry?: IdbfsEntry) => void): void;
}

export interface Mount {
    mountpoint: string;
}

/** The browser gave no reason for not keeping a change. Safari gives none on a full device. */
class RefusedError extends Error {}

export interface SaveFileData {
    /** Within the storage, such as saves/save_tr1_00.dat. */
    path: string;
    bytes: Uint8Array;
    /** ms since 1970. */
    mtime: number;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        // A failed request ends in this too, and only here is the reason known.
        tx.onabort = () => reject(tx.error ?? new RefusedError('The browser storage refused the change.'));
    });
}

/** Whether a change was refused because the device, or what this site may use of it, is full. */
export function isStorageFull(error: unknown): boolean {
    return error instanceof RefusedError || isNoRoom(error);
}

/** Opens a storage as IDBFS does, making it as IDBFS would when it is new. */
async function open(root: string): Promise<IDBDatabase> {
    await storageMended();
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(root, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            const store = db.objectStoreNames.contains(STORE) ? req.transaction!.objectStore(STORE) : db.createObjectStore(STORE);
            if (!store.indexNames.contains('timestamp')) store.createIndex('timestamp', 'timestamp', { unique: false });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
            reject(req.error);
            noteStorageHurt();
        };
        // Another page with an older version would hold it; IDBFS never changes its version.
        req.onblocked = () => reject(new Error('The saves are open elsewhere.'));
    });
}

function savesRange(root: string): IDBKeyRange {
    return IDBKeyRange.bound(`${root}/saves/`, `${root}/saves/￿`);
}

/** The save files of a storage: the files in its saves/ directory, where TRX keeps a directory per game. */
export async function readSaveFiles(root: string): Promise<SaveFileData[]> {
    const db = await open(root);
    try {
        const tx = db.transaction(STORE, 'readonly');
        const store = tx.objectStore(STORE);
        const [keys, values] = await Promise.all([
            request(store.getAllKeys(savesRange(root))),
            request(store.getAll(savesRange(root)) as IDBRequest<IdbfsEntry[]>),
        ]);
        const files: SaveFileData[] = [];
        keys.forEach((key, index) => {
            const entry = values[index];
            if (typeof key !== 'string' || entry?.contents === undefined) return;
            const path = key.slice(root.length + 1);
            if (!CLOUD_SAVE_PATH.test(path)) return;
            const bytes = entry.contents instanceof Uint8Array ? entry.contents : new Uint8Array(entry.contents);
            files.push({ path, bytes, mtime: entry.timestamp instanceof Date ? entry.timestamp.getTime() : Number(entry.timestamp) });
        });
        return files;
    } finally {
        db.close();
    }
}

/** Whether nothing was ever written to a storage: one a game wrote to keeps its directories, saves or none. */
export async function isStorageNew(root: string): Promise<boolean> {
    const db = await open(root);
    try {
        return (await request(db.transaction(STORE, 'readonly').objectStore(STORE).count())) === 0;
    } finally {
        db.close();
    }
}

/** When each file and directory of a storage was last written, in ms since 1970. */
export function storageTimes(idbfs: Idbfs, mount: Mount): Map<string, number> {
    const times = new Map<string, number>();
    idbfs.getLocalSet(mount, (error, set) => {
        if (set === undefined) throw error;
        for (const [path, entry] of Object.entries(set.entries)) times.set(path, entry.timestamp.getTime());
    });
    return times;
}

/**
 * Brings a storage's files into the engine. Each is brought in on its own, and
 * before it is ever written out: FS.syncfs, which does every mount at once,
 * would wipe one mounted but not read.
 */
export function readStorage(idbfs: Idbfs, mount: Mount): Promise<void> {
    return new Promise((resolve, reject) => idbfs.syncfs(mount, true, (error) => (error ? reject(error) : resolve())));
}

/**
 * Writes what a game changed in its directory since `known`, when it was last
 * like the database, all of it or nothing. A tab beside it may play the same
 * profile or bring in saves from the cloud, so what the game did not touch
 * stays as the database has it; IDBFS.syncfs would put it back, and delete
 * what the game does not know. IDBFS itself also goes on with the connection
 * it opened first after the browser dropped it, so that no later save is
 * kept, and never answers when the browser refuses in a way it did not think
 * of, as Firefox and Safari do on a full device. This opens the database anew
 * each time.
 */
export async function writeStorage(idbfs: Idbfs, mount: Mount, known: Map<string, number>): Promise<void> {
    const db = await open(mount.mountpoint);
    try {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        const cursors = store.index('timestamp').openKeyCursor();
        const there = new Map<string, number>();
        let here = new Map<string, number>();
        let failure: unknown;
        cursors.onsuccess = () => {
            const cursor = cursors.result;
            if (cursor !== null) {
                there.set(String(cursor.primaryKey), Number(cursor.key));
                cursor.continue();
                return;
            }
            try {
                here = storageTimes(idbfs, mount);
                for (const [path, time] of here) {
                    if (there.get(path) === time || (there.has(path) && known.get(path) === time)) continue;
                    idbfs.loadLocalEntry(path, (error, entry) => {
                        if (entry === undefined) throw error;
                        store.put(entry, path);
                    });
                }
                for (const [path, time] of known) if (!here.has(path) && there.get(path) === time) store.delete(path);
            } catch (error) {
                failure = error;
                tx.abort();
            }
        };
        await done(tx).catch((error: unknown) => {
            throw failure ?? error;
        });
        known.clear();
        for (const [path, time] of here) known.set(path, time);
    } catch (error) {
        // More than a plain refusal: the browser may have closed every database over it.
        if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) noteStorageHurt();
        throw error;
    } finally {
        db.close();
    }
}

/**
 * Writes and deletes save files of a storage, for the engine to read in next
 * time. One that is no longer as it was `seen`, since a game in another tab
 * has saved, stays: it is the newer.
 */
export async function writeSaveFiles(
    root: string,
    writes: readonly SaveFileData[],
    deletes: readonly string[],
    seen: Readonly<Record<string, { mtime: number }>>,
): Promise<void> {
    if (writes.length === 0 && deletes.length === 0) return;
    const db = await open(root);
    try {
        const tx = db.transaction(STORE, 'readwrite');
        const finished = done(tx);
        const store = tx.objectStore(STORE);
        // The engine reads a file in only once its directory is there: saves/, and the game's own in it.
        const dirs = new Set<string>();
        for (const file of writes) {
            const parts = file.path.split('/').slice(0, -1);
            parts.forEach((_, index) => dirs.add(`${root}/${parts.slice(0, index + 1).join('/')}`));
        }
        for (const dir of [...dirs].sort()) {
            if ((await request(store.get(dir))) === undefined) store.put({ timestamp: new Date(), mode: DIR_MODE } satisfies IdbfsEntry, dir);
        }
        const asSeen = async (path: string) => {
            const entry = (await request(store.get(`${root}/${path}`))) as IdbfsEntry | undefined;
            return (entry && Number(entry.timestamp)) === seen[path]?.mtime;
        };
        for (const file of writes) {
            if (!(await asSeen(file.path))) continue;
            store.put({ timestamp: new Date(file.mtime), mode: FILE_MODE, contents: file.bytes } satisfies IdbfsEntry, `${root}/${file.path}`);
        }
        for (const path of deletes) if (await asSeen(path)) store.delete(`${root}/${path}`);
        await finished;
    } finally {
        db.close();
    }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
