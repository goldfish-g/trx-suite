import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;

/** A device with so much room, and its files as a worker of Chromium finds them. */
const device = { free: 0, files: new Map<string, number>(), refuse: null as null | (() => unknown) };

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
    Object.assign(device, { free: 0, files: new Map(), refuse: null });
    vi.resetModules();
    vi.stubGlobal('navigator', { storage: { getDirectory } });
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('looking for room', () => {
    it.each([
        [20, 'yes'],
        [12, 'yes'],
        [11.5, 'no'],
        [0, 'no'],
    ])('on a device with %s MB takes none of it', async (free, room) => {
        device.free = free * MB;
        expect(await reserve.lookForRoom(12 * MB)).toBe(room);
        expect(device.free).toBe(free * MB);
    });

    it('has its file ready from before the device was full, and only once', async () => {
        await reserve.prepareRoomFile();
        await reserve.prepareRoomFile();
        expect([...device.files]).toEqual([['room', 0]]);
    });

    it.each([
        ['there is not a byte left', () => new DOMException('state cached', 'InvalidStateError'), 'no'],
        ['the page may not have files', () => new DOMException('no', 'SecurityError'), 'yes'],
        ['the browser knows none', () => new TypeError('not a function'), 'yes'],
    ])('goes by what the browser says when %s', async (_, refuse, room) => {
        device.refuse = refuse;
        expect(await reserve.lookForRoom(12 * MB)).toBe(room);
    });
});

describe('files the browser refuses since it cleared the site', () => {
    const refuse = () => new DOMException('state cached', 'InvalidStateError');

    it('are no sign of a full device, which would keep the library shut', async () => {
        device.free = 100 * MB;
        await reserve.prepareRoomFile();
        device.refuse = refuse;
        expect(await reserve.lookForRoom(12 * MB)).toBe('assumed');
    });

    it('are one again when there never was a file, or none could be made since', async () => {
        await reserve.prepareRoomFile();
        device.refuse = refuse;
        await reserve.prepareRoomFile();
        expect(await reserve.lookForRoom(12 * MB)).toBe('no');
    });
});

describe('the reserve of a test build', () => {
    it('gives its room back', async () => {
        device.files.set('reserve', 32 * MB);
        expect(await reserve.giveUpReserve()).toBe(true);
        expect(device.free).toBe(32 * MB);
        expect(await reserve.giveUpReserve()).toBe(false);
    });

    it('was never there for anyone else', async () => {
        expect(await reserve.giveUpReserve()).toBe(false);
        expect(device.files.size).toBe(0);
    });
});
