import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;

/** A device with so much room, and its files as a worker of Chromium finds them. */
const device = { free: 0, files: new Map<string, number>(), refuse: null as null | (() => unknown), looks: 0 };

/** The locks of a browser, as far as they are used here. */
function lockManager() {
    let shared = 0;
    let alone: Promise<unknown> | null = null;
    return {
        request: async (_: string, options: { mode?: string; ifAvailable?: boolean }, task: (lock: unknown) => Promise<unknown>) => {
            if (options.mode === 'shared') {
                if (alone !== null) await alone;
                shared++;
                return task({}).finally(() => shared--);
            }
            if (shared > 0) return task(null);
            alone = task({});
            return alone.finally(() => (alone = null));
        },
    };
}

function openInPlace(name: string) {
    const size = () => device.files.get(name)!;
    const resize = (to: number) => {
        device.free -= to - size();
        device.files.set(name, to);
    };
    return {
        getSize: size,
        truncate: resize,
        write(data: Uint8Array, { at }: { at: number }) {
            if (name === 'room' && at === 0) device.looks++;
            const fits = Math.min(data.length, device.free);
            resize(at + fits);
            // As Chromium answers when there is no room at all.
            return fits === 0 ? data.length : fits;
        },
        flush() {},
        close() {},
    };
}

const getDirectory = async () => {
    if (device.refuse !== null) throw device.refuse();
    return {
        getFileHandle: async (name: string, { create = false } = {}) => {
            if (!device.files.has(name)) {
                if (!create) throw new DOMException('none', 'NotFoundError');
                device.files.set(name, 0);
            }
            return { getFile: async () => ({ size: device.files.get(name)! }), createSyncAccessHandle: async () => openInPlace(name) };
        },
    };
};

let reserve: typeof import('./reserve');

beforeEach(async () => {
    Object.assign(device, { free: 0, files: new Map(), refuse: null, looks: 0 });
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubGlobal('navigator', { storage: { getDirectory }, locks: lockManager() });
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    // The worker's own module, which listens on self and answers through it.
    const inside = { onmessage: (_: unknown) => {}, postMessage: (_: unknown) => {} };
    vi.stubGlobal('self', inside);
    await import('./reserve.worker');
    vi.stubGlobal(
        'Worker',
        class {
            onmessage = (_: unknown) => {};
            terminate() {}
            postMessage(data: unknown) {
                inside.postMessage = (answer) => this.onmessage({ data: answer });
                inside.onmessage({ data });
            }
        },
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    reserve = await import('./reserve');
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('looking for room', () => {
    it.each([
        [20, true],
        [12, true],
        [11.5, false],
        [0, false],
    ])('on a device with %s MB takes none of it', async (free, room) => {
        device.free = free * MB;
        expect(await reserve.isThereRoom(12 * MB)).toBe(room);
        expect(device.free).toBe(free * MB);
    });

    it.each([
        ['there is not a byte left', () => new DOMException('state cached', 'InvalidStateError'), false],
        ['the page may not have files', () => new DOMException('no', 'SecurityError'), true],
        ['the browser knows none', () => new TypeError('not a function'), true],
    ])('goes by what the browser says when %s', async (_, refuse, room) => {
        device.refuse = refuse;
        expect(await reserve.isThereRoom(12 * MB)).toBe(room);
    });
});

describe('the reserve', () => {
    it('is set aside once, and gives its room back', async () => {
        device.free = 100 * MB;
        await reserve.keepReserve();
        await reserve.keepReserve();
        expect(device.free).toBe(68 * MB);
        expect(await reserve.giveUpReserve()).toBe(true);
        expect(device.free).toBe(100 * MB);
        expect(await reserve.giveUpReserve()).toBe(false);
    });

    it.each([20, 38, 95])('takes nothing of %s MB, which a device had better keep', async (free) => {
        device.free = free * MB;
        await reserve.keepReserve();
        expect(device.free).toBe(free * MB);
        expect(await reserve.giveUpReserve()).toBe(false);
    });

    it('looks for room once a day at most', async () => {
        device.free = 60 * MB;
        for (let visit = 0; visit < 3; visit++) await reserve.keepReserve();
        expect(device.looks).toBe(1);
        vi.advanceTimersByTime(23 * 3600_000);
        await reserve.keepReserve();
        expect(device.looks).toBe(1);
        vi.advanceTimersByTime(3600_000);
        device.free = 200 * MB;
        await reserve.keepReserve();
        expect(device.looks).toBe(2);
        expect(device.files.get('reserve')).toBe(32 * MB);
    });

    it('does not look while a download or a game writes, in whichever tab', async () => {
        device.free = 200 * MB;
        const { gameOpened } = await import('./gameOpen');
        const close = gameOpened();
        await reserve.keepReserve();
        let arrived = () => {};
        const download = reserve.whileWriting(() => new Promise<void>((resolve) => (arrived = resolve)));
        close();
        await reserve.keepReserve();
        expect(device.looks).toBe(0);
        arrived();
        await download;
        await reserve.keepReserve();
        expect(device.files.get('reserve')).toBe(32 * MB);
    });

    it.each([
        ['locks', () => vi.stubGlobal('navigator', { storage: { getDirectory } })],
        ['memory of the day', () => vi.stubGlobal('localStorage', undefined)],
    ])('does not look where the browser has no %s', async (_, without) => {
        without();
        device.free = 200 * MB;
        await reserve.keepReserve();
        expect(device.looks).toBe(0);
        expect(device.free).toBe(200 * MB);
    });

    it('empties what a browser closed while it looked has left', async () => {
        Object.assign(device, { free: 4 * MB, files: new Map([['room', 56 * MB]]) });
        await reserve.keepReserve();
        expect(device.free).toBe(60 * MB);
    });
});
