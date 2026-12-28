// Files of nothing beside the databases, for a device that is completely full
// (mend.ts). One is written only to see whether there is room, once a save has
// been refused; Chromium alone needs that. The other is a reserve that test
// builds set aside: nothing makes one any more, and one still there is given up.

import type { FillerAnswer, FillerRequest } from './reserve.worker';

const RESERVE_FILE = 'reserve';
const ROOM_FILE = 'room';
/** Set while that file is there, as far as the page knows. */
const ROOM_FILE_KEY = 'trx-suite:room-file';

/** Has a worker write or empty such a file. */
function ask(request: FillerRequest): Promise<FillerAnswer> {
    return new Promise((resolve) => {
        const worker = new Worker(new URL('./reserve.worker.ts', import.meta.url), { type: 'module', name: 'reserve' });
        const answer = (value: FillerAnswer) => {
            worker.terminate();
            resolve(value);
        };
        worker.onmessage = ({ data }: MessageEvent<FillerAnswer>) => answer(data);
        worker.onerror = (event) => {
            event.preventDefault();
            // Nothing was found out, and going on without room is what must not happen.
            answer({ bytes: 0, full: true, error: event.message || 'the worker did not load' });
        };
        worker.postMessage(request);
    });
}

/**
 * Makes the file isThereRoom() writes, empty, while there is room for one.
 * Chromium cannot make it on a device without a byte left, and trying can
 * cost everything: when the browser was killed right after, 6 times of 52 the
 * next start lost every database. With the file there before, none of 40.
 */
export async function prepareRoomFile(): Promise<void> {
    try {
        await (await navigator.storage.getDirectory()).getFileHandle(ROOM_FILE, { create: true });
        noteRoomFile(true);
    } catch (error) {
        noteRoomFile(false);
        console.info('[storage] no file to look for room with:', error);
    }
}

/** A worker has no localStorage, and the page may not have any either. */
function noteRoomFile(there: boolean): void {
    try {
        if (there) localStorage.setItem(ROOM_FILE_KEY, '1');
        else localStorage.removeItem(ROOM_FILE_KEY);
    } catch {
        // Then a file out of reach counts as a full device.
    }
}

function wasRoomFileThere(): boolean {
    try {
        return localStorage.getItem(ROOM_FILE_KEY) !== null;
    } catch {
        return false;
    }
}

/** Takes a file out of reach for a full device again, for a write failed where that one was taken for room. */
export function doubtRoom(): void {
    noteRoomFile(false);
}

/** Whether that made any room. */
export async function giveUpReserve(): Promise<boolean> {
    const { bytes } = await ask({ file: RESERVE_FILE, bytes: 0 });
    if (bytes > 0) console.info('[storage] gave up the reserve');
    return bytes > 0;
}

/**
 * Whether the device has this much room, as far as the browser lets anyone
 * know. Once Chromium has cleared the whole site for want of room, it refuses
 * the site's files until it is started again. The file was there, so that is
 * what happened, and nothing is left that a write could harm: go on. Started
 * again on a device that is still full, it refuses them as well: then the
 * write fails, and whoever tried says so (doubtRoom).
 */
export async function isThereRoom(bytes: number): Promise<boolean> {
    const { full, outOfReach, error } = await ask({ file: ROOM_FILE, bytes });
    if (error !== undefined) console.warn('[storage] looked for room:', error);
    return full !== true || (outOfReach === true && wasRoomFileThere());
}
