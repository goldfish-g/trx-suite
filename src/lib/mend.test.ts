import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MB = 1024 * 1024;

vi.mock('./reserve', () => ({ giveUpReserve: async () => device.giveUp() }));

/** A device with so much room, as Chromium's files and databases find it. */
const device = {
    free: 0,
    reserve: 0,
    journals: 0,
    probes: 0,
    giveUp() {
        const given = device.reserve;
        device.free += given;
        device.reserve = 0;
        return given > 0;
    },
};

let marks: Map<string, string>;
let locked: Promise<unknown>;

/** Another page of the app: a module of its own over the same browser. */
async function page() {
    vi.resetModules();
    return import('./mend');
}

beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(device, { free: 0, reserve: 0, journals: 0, probes: 0 });
    marks = new Map();
    locked = Promise.resolve();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => marks.get(key) ?? null,
        setItem: (key: string, value: string) => void marks.set(key, value),
        removeItem: (key: string) => void marks.delete(key),
    });
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
    const root = {
        getFileHandle: async () => ({
            createWritable: async () => ({
                write: async (data: Uint8Array) => {
                    device.probes++;
                    await new Promise((resolve) => setTimeout(resolve, 5));
                    if (data.length > device.free) throw new DOMException('no room', 'QuotaExceededError');
                },
                close: async () => {},
            }),
        }),
        removeEntry: async () => {},
    };
    vi.stubGlobal('navigator', {
        userAgentData: {},
        storage: { getDirectory: async () => root },
        locks: {
            request: (_name: string, task: () => Promise<void>) => {
                const run = locked.then(task);
                locked = run.catch(() => {});
                return run;
            },
        },
    });
    const later = (act: () => void) => void setTimeout(act, 1);
    vi.stubGlobal('indexedDB', {
        open: () => {
            const request = { result: { close() {}, transaction: () => transaction() }, onsuccess: () => {} };
            const transaction = () => {
                const tx = { objectStore: () => ({ put() {} }), oncomplete: () => {} };
                later(() => {
                    device.journals++;
                    tx.oncomplete();
                });
                return tx;
            };
            later(() => request.onsuccess());
            return request;
        },
        deleteDatabase: () => {},
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** Lets time pass, and tells whether a promise is settled by then. */
async function settled(promise: Promise<unknown>, ms: number): Promise<string> {
    let state = 'waiting';
    promise.then(() => (state = 'done'), () => (state = 'refused'));
    await vi.advanceTimersByTimeAsync(ms);
    return state;
}

describe('storage after a full device', () => {
    it('writes nothing when nothing went wrong', async () => {
        const { storageMended } = await page();
        expect(await settled(storageMended(), 0)).toBe('done');
        expect(device).toMatchObject({ probes: 0, journals: 0 });
    });

    it('opens nothing until there is room, then gets a new journal, once', async () => {
        const { noteStorageHurt, storageMended } = await page();
        noteStorageHurt();
        expect(await settled(storageMended(), 100)).toBe('refused');
        expect(device.journals).toBe(0);
        device.free = 100 * MB;
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(device.journals).toBe(1);
    });

    it('gives up the reserve for it', async () => {
        const { noteStorageHurt, storageMended } = await page();
        device.reserve = 32 * MB;
        noteStorageHurt();
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(device).toMatchObject({ reserve: 0, journals: 1 });
    });

    it('keeps the reserve while there is room without it', async () => {
        const { noteStorageHurt, storageMended } = await page();
        Object.assign(device, { reserve: 32 * MB, free: 100 * MB });
        noteStorageHurt();
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(device.reserve).toBe(32 * MB);
    });

    it('goes on where the browser has no way to look for room', async () => {
        const { noteStorageHurt, storageMended } = await page();
        vi.stubGlobal('navigator', { ...navigator, storage: { getDirectory: async () => ({ getFileHandle: async () => ({}), removeEntry: async () => {} }) } });
        noteStorageHurt();
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(device.journals).toBe(1);
    });

    it('lets one page at a time see to it, and the others find it done', async () => {
        const [menu, game, tab] = [await page(), await page(), await page()];
        device.free = 100 * MB;
        menu.noteStorageHurt();
        const all = Promise.all([menu, game, tab, menu].map((each) => each.storageMended()));
        expect(await settled(all, 100)).toBe('done');
        expect(device).toMatchObject({ probes: 1, journals: 1 });
    });

    it('says that storage is full while the library waits, and goes on by itself', async () => {
        const { noteStorageHurt, storageMendedAtLast, useStorageFull } = await page();
        noteStorageHurt();
        const library = storageMendedAtLast();
        expect(await settled(library, 100)).toBe('waiting');
        expect(useStorageFull.getState().full).toBe(true);
        device.free = 100 * MB;
        expect(await settled(library, 10_000)).toBe('done');
        expect(useStorageFull.getState().full).toBe(false);
    });

    it('goes on as the player comes back to the page', async () => {
        const { noteStorageHurt, storageMendedAtLast } = await page();
        noteStorageHurt();
        const library = storageMendedAtLast();
        expect(await settled(library, 100)).toBe('waiting');
        device.free = 100 * MB;
        document.dispatchEvent(new Event('visibilitychange'));
        expect(await settled(library, 100)).toBe('done');
    });

    it.each([
        ['the page may not keep a mark', () => vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })],
        ['there is no localStorage, as in a worker', () => vi.stubGlobal('localStorage', undefined)],
    ])('does the same where %s', async (_, forbid) => {
        forbid();
        const { noteStorageHurt, storageMended } = await page();
        expect(await settled(storageMended(), 0)).toBe('done');
        expect(noteStorageHurt).not.toThrow();
        expect(await settled(storageMended(), 100)).toBe('refused');
        device.free = 100 * MB;
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(await settled(storageMended(), 100)).toBe('done');
        expect(device.journals).toBe(1);
    });
});

function refuse(): never {
    throw new DOMException('Access is denied.', 'SecurityError');
}
