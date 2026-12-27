import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeStorage, type Idbfs } from '../cloud/idbfs';
import { DeviceFullError } from '../lib/mend';
import { createKeeping, type SaveNews } from './keeping';

vi.mock('../cloud/idbfs', async (original) => ({ ...(await original<typeof import('../cloud/idbfs')>()), writeStorage: vi.fn() }));

const ROOT = '/profiles/p1/tr2';
const full = () => new DOMException('The device is full.', 'QuotaExceededError');

/**
 * A game's files in memory, and a browser that refuses to store them the way
 * `refuse` says: with an error for every try, or by never answering.
 */
function setup() {
    const memory = new Map<string, number>();
    const device = new Map<string, number>();
    const news: SaveNews[] = [];
    const state = {
        refuse: null as null | 'silence' | (() => unknown),
        /** What can still be dropped to make room. */
        room: 0,
        /** What the library says of the profile. */
        profile: async (): Promise<boolean> => true,
        written: 0,
        /** Whether what was written out last had a save in it. */
        saved: false,
        writes: 0,
        askedForRoom: 0,
    };
    vi.mocked(writeStorage).mockImplementation(async () => {
        state.writes++;
        const { refuse } = state;
        await new Promise((resolve) => (refuse === 'silence' ? null : setTimeout(resolve, 5)));
        if (typeof refuse === 'function') throw refuse();
        device.clear();
        for (const [path, time] of memory) device.set(path, time);
    });
    const idbfs = {
        getLocalSet: (_mount: unknown, callback: (error: unknown, set: unknown) => void) =>
            callback(null, { entries: Object.fromEntries([...memory].map(([path, time]) => [path, { timestamp: new Date(time) }])) }),
    } as unknown as Idbfs;
    const keeping = createKeeping({
        idbfs: () => idbfs,
        mounts: () => [{ mountpoint: ROOT }],
        profileThere: () => state.profile(),
        makeRoom: async () => {
            state.askedForRoom++;
            if (state.room === 0) return false;
            if (--state.room === 0) state.refuse = null;
            return true;
        },
        onWritten: (saved) => {
            state.written++;
            state.saved = saved;
        },
        onSaveNews: (item) => news.push(item),
    });
    /** The game writes a file and asks for it to be kept, as TRX does for saves and settings alike. */
    const write = (path: string) => {
        vi.advanceTimersByTime(1);
        memory.set(`${ROOT}/${path}`, Date.now());
        keeping.noteWritten();
        void keeping.flush();
    };
    return { keeping, state, memory, device, news, write };
}

const SAVE = 'saves/tr2/save_tr2_00.dat';

beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('keeping a save', () => {
    it('says nothing when it works', async () => {
        const { device, news, state, write } = setup();
        write(SAVE);
        await vi.advanceTimersByTimeAsync(20);
        expect(device.has(`${ROOT}/${SAVE}`)).toBe(true);
        expect(state).toMatchObject({ written: 1, writes: 1, saved: true });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(news).toEqual([]);
        expect(state.writes).toBe(1);
        write('cfg/settings.json5');
        await vi.advanceTimersByTimeAsync(20);
        expect(state).toMatchObject({ written: 2, saved: false });
    });

    it('tries again at once when the database is out of reach', async () => {
        const { device, news, state, write } = setup();
        state.refuse = () => new DOMException('Connection to Indexed Database server lost.', 'UnknownError');
        write(SAVE);
        await vi.advanceTimersByTimeAsync(100);
        state.refuse = null;
        await vi.advanceTimersByTimeAsync(300);
        expect(device.has(`${ROOT}/${SAVE}`)).toBe(true);
        expect(news).toEqual([]);
    });

    it('makes room on a full device, and says nothing when that is enough', async () => {
        const { device, news, state, write } = setup();
        state.refuse = full;
        state.room = 2;
        write(SAVE);
        await vi.advanceTimersByTimeAsync(5000);
        expect(device.has(`${ROOT}/${SAVE}`)).toBe(true);
        expect(news).toEqual([]);
    });

    it('tells once that storage is full, keeps trying, and tells when it worked', async () => {
        const { device, news, state, write } = setup();
        state.refuse = full;
        write(SAVE);
        await vi.advanceTimersByTimeAsync(1500);
        expect(news).toEqual(['full']);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(news).toEqual(['full']);
        expect(state.written).toBe(0);
        state.refuse = null;
        await vi.advanceTimersByTimeAsync(40_000);
        expect(news).toEqual(['full', 'kept']);
        expect(device.has(`${ROOT}/${SAVE}`)).toBe(true);
        expect(state.written).toBe(1);
    });

    it('looks for room once a round, and leaves the device alone for longer and longer', async () => {
        const { state, write } = setup();
        // What a save meets once the browser closed its databases, and the device was looked at.
        state.refuse = () => new DeviceFullError();
        write(SAVE);
        const looks: number[] = [];
        for (let second = 0, before = 0; second < 600; second++) {
            await vi.advanceTimersByTimeAsync(1000);
            for (; before < state.writes; before++) looks.push(second);
        }
        expect(looks).toEqual([0, 10, 30, 70, 150, 270, 390, 510]);
        expect(state.askedForRoom).toBe(0);
    });

    it('tells again for another save', async () => {
        const { news, state, write } = setup();
        state.refuse = full;
        write(SAVE);
        await vi.advanceTimersByTimeAsync(1500);
        write(SAVE);
        await vi.advanceTimersByTimeAsync(1500);
        expect(news).toEqual(['full', 'full']);
    });

    it('names no reason it does not know', async () => {
        const { news, state, write } = setup();
        state.refuse = () => new DOMException('Internal error.', 'UnknownError');
        write(SAVE);
        await vi.advanceTimersByTimeAsync(6000);
        expect(news).toEqual(['lost']);
    });

    it('does not wait for ever on a browser that never answers', async () => {
        const { news, state, write } = setup();
        state.refuse = 'silence';
        write(SAVE);
        await vi.advanceTimersByTimeAsync(4000);
        state.refuse = null;
        await vi.advanceTimersByTimeAsync(2000);
        expect(news).toEqual([]);
        expect(state.written).toBe(1);
    });

    it('says nothing of settings, nor of the deaths the game counts in a save', async () => {
        const { memory, news, state, write } = setup();
        write(SAVE);
        await vi.advanceTimersByTimeAsync(20);
        state.refuse = full;
        // Lara dies: the game counts it in the save, and asks for nothing.
        memory.set(`${ROOT}/${SAVE}`, Date.now());
        write('cfg/tr2.json5');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(news).toEqual([]);
        expect(state.written).toBe(1);
    });

    it('does not call a save kept that nothing leads back to', async () => {
        const { news, state, write } = setup();
        state.refuse = full;
        write(SAVE);
        await vi.advanceTimersByTimeAsync(100);
        // Chrome makes room by clearing the site, profile and all.
        state.profile = async () => false;
        state.refuse = null;
        await vi.advanceTimersByTimeAsync(30_000);
        expect(news).toEqual(['full']);
        expect(state.written).toBe(0);
    });

    it('answers whether it is on the device', async () => {
        const { keeping, state, write } = setup();
        write(SAVE);
        const good = keeping.flush();
        await vi.advanceTimersByTimeAsync(20);
        expect(await good).toBe(true);
        state.refuse = full;
        write(SAVE);
        const bad = keeping.flush();
        await vi.advanceTimersByTimeAsync(1500);
        expect(await bad).toBe(false);
    });

    it.each([
        ['does not answer', () => new Promise<never>(() => {})],
        ['answers with an error', () => Promise.reject(new DOMException('A newer version is there.', 'VersionError'))],
    ])('keeps saves, and says nothing, while the library %s', async (_, answer) => {
        const { device, news, state, write } = setup();
        state.profile = answer;
        write(SAVE);
        await vi.advanceTimersByTimeAsync(100);
        write('saves/tr2/save_tr2_01.dat');
        await vi.advanceTimersByTimeAsync(5000);
        expect([...device.keys()]).toEqual([`${ROOT}/${SAVE}`, `${ROOT}/saves/tr2/save_tr2_01.dat`]);
        expect(news).toEqual([]);
        expect(state.written).toBe(2);
    });

    it('takes the file just written for it, though another is dated later', async () => {
        const { keeping, memory, news, state, write } = setup();
        // From a device whose clock runs an hour ahead.
        memory.set(`${ROOT}/saves/tr2/save_tr2_05.dat`, Date.now() + 3_600_000);
        keeping.noteRead({ mountpoint: ROOT });
        state.refuse = full;
        write('cfg/tr2.json5');
        await vi.advanceTimersByTimeAsync(1500);
        expect(news).toEqual([]);
        write(SAVE);
        await vi.advanceTimersByTimeAsync(1500);
        write('saves/tr2/save_tr2_05.dat');
        await vi.advanceTimersByTimeAsync(1500);
        expect(news).toEqual(['full', 'full']);
    });
});
