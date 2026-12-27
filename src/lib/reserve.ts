// A file of nothing, set aside for a device that is completely full: given
// up, it makes the room the library needs to open again (mend.ts), and with
// the library open the player can remove a game. Chromium alone needs it.

import type { ReserveAnswer, ReserveRequest } from './reserve.worker';

const RESERVE_BYTES = 32 * 1024 * 1024;
const RESERVE_FILE = 'reserve';

/** Makes the file this long, in a worker. */
function resize(bytes: number): Promise<ReserveAnswer> {
    return new Promise((resolve) => {
        const worker = new Worker(new URL('./reserve.worker.ts', import.meta.url), { type: 'module', name: 'reserve' });
        const answer = (value: ReserveAnswer) => {
            worker.terminate();
            resolve(value);
        };
        worker.onmessage = ({ data }: MessageEvent<ReserveAnswer>) => answer(data);
        worker.onerror = (event) => {
            event.preventDefault();
            answer({ bytes: 0, error: event.message || 'the worker did not load' });
        };
        worker.postMessage({ file: RESERVE_FILE, bytes } satisfies ReserveRequest);
    });
}

/** Sets the reserve aside, unless it is there or the device has no room for it. */
export async function keepReserve(): Promise<void> {
    try {
        const root = await navigator.storage.getDirectory();
        const there = await root.getFileHandle(RESERVE_FILE).then((handle) => handle.getFile(), () => null);
        if (there !== null && there.size >= RESERVE_BYTES) return;
    } catch {
        // No such files here.
        return;
    }
    const { error } = await resize(RESERVE_BYTES);
    if (error !== undefined) console.info('[storage] no reserve set aside:', error);
}

/** Whether that made any room. */
export async function giveUpReserve(): Promise<boolean> {
    const { bytes } = await resize(0);
    if (bytes > 0) console.info('[storage] gave up the reserve');
    return bytes > 0;
}
