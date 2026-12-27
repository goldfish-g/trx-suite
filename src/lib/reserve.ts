// Files of nothing beside the databases, for a device that is completely full
// (mend.ts). One is written only to see whether there is room. The other is a
// reserve, set aside while there is room: given up, it lets the library open
// again, and with the library open the player can remove a game. Chromium
// alone needs either.

import type { FillerAnswer, FillerRequest } from './reserve.worker';

const RESERVE_BYTES = 32 * 1024 * 1024;
/** Less would leave a device short of room that had enough, and the next save is refused. */
const ROOM_FOR_RESERVE_BYTES = 3 * RESERVE_BYTES;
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

/** Sets the reserve aside, unless it is there or the device has not clearly more room than it takes. */
export async function keepReserve(): Promise<void> {
    try {
        const root = await navigator.storage.getDirectory();
        const there = await root.getFileHandle(RESERVE_FILE).then((handle) => handle.getFile(), () => null);
        if (there !== null && there.size >= RESERVE_BYTES) return;
    } catch {
        // No such files here.
        return;
    }
    if (!(await isThereRoom(ROOM_FOR_RESERVE_BYTES))) return;
    const { error } = await ask({ file: RESERVE_FILE, bytes: RESERVE_BYTES, keep: true });
    if (error !== undefined) console.info('[storage] no reserve set aside:', error);
}

/** Whether that made any room. */
export async function giveUpReserve(): Promise<boolean> {
    const { bytes } = await ask({ file: RESERVE_FILE, bytes: 0, keep: false });
    if (bytes > 0) console.info('[storage] gave up the reserve');
    return bytes > 0;
}

/** Whether the device has this much room, as far as the browser lets anyone know. */
export async function isThereRoom(bytes: number): Promise<boolean> {
    const { full, error } = await ask({ file: ROOM_FILE, bytes, keep: false });
    if (error !== undefined) console.warn('[storage] looked for room:', error);
    return full !== true;
}
