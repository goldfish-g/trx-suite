// Files of nothing beside the databases, for a device that is completely full
// (mend.ts). One is written only to see whether there is room, once a save has
// been refused; Chromium alone needs that. The other is a reserve that test
// builds set aside: nothing makes one any more, and one still there is given up.

import type { FillerAnswer, FillerRequest } from './reserve.worker';

const RESERVE_FILE = 'reserve';
const ROOM_FILE = 'room';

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
    } catch (error) {
        console.info('[storage] no file to look for room with:', error);
    }
}

/** Whether that made any room. */
export async function giveUpReserve(): Promise<boolean> {
    const { bytes } = await ask({ file: RESERVE_FILE, bytes: 0 });
    if (bytes > 0) console.info('[storage] gave up the reserve');
    return bytes > 0;
}

/** Whether the device has this much room, as far as the browser lets anyone know. */
export async function isThereRoom(bytes: number): Promise<boolean> {
    const { full, error } = await ask({ file: ROOM_FILE, bytes });
    if (error !== undefined) console.warn('[storage] looked for room:', error);
    return full !== true;
}
