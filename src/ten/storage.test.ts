// When a game's saves are kept, which one is the newest, and what the player hears of one that is not.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeStorage } from '../cloud/idbfs';
import type { SaveNews } from '../engine/keeping';
import { openTenStorage } from './storage';
import type { TombEngineModule } from './types';

vi.mock('../profiles/store', () => ({ getProfile: async () => ({}) }));
vi.mock('../cloud/idbfs', async (original) => ({ ...(await original<typeof import('../cloud/idbfs')>()), writeStorage: vi.fn() }));

const PATH = '/profiles/ten-1/jade';
let saves: Map<string, number>;
let links: Record<string, string>;
let synced: string[];
let news: SaveNews[];
let engine: TombEngineModule;

beforeEach(() => {
    vi.useFakeTimers();
    saves = new Map();
    links = {};
    synced = [];
    news = [];
    vi.mocked(writeStorage).mockImplementation(async () => void synced.push('keep'));
    const FS = {
        mkdirTree: () => {},
        mount: (_type: unknown, _options: object, path: string) => (synced.push(`mount ${path}`), { mount: { mountpoint: path } }),
        symlink: (to: string, from: string) => void (links[from] = to),
        readdir: () => ['.', '..', ...saves.keys()],
        stat: (path: string) => ({ mtime: new Date(saves.get(path.slice(path.lastIndexOf('/') + 1))!) }),
        getPath: (node: unknown) => node as string,
        close: () => {},
        unlink: () => {},
        rename: () => {},
    };
    const IDBFS = {
        syncfs: (_mount: unknown, _populate: boolean, done: (error: unknown) => void) => {
            synced.push('read');
            done(null);
        },
        getLocalSet: (_mount: unknown, answer: (error: unknown, set: unknown) => void) =>
            answer(null, { entries: Object.fromEntries([...saves].map(([name, time]) => [`${PATH}/saves/${name}`, { timestamp: new Date(time) }])) }),
    };
    engine = { FS, IDBFS } as unknown as TombEngineModule;
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const open = (onSaved = () => {}) =>
    openTenStorage(engine, { profileId: 'ten-1', path: PATH, gameRoot: '/games/jade', onSaved, onKept: () => {}, makeRoom: async () => false, onSaveNews: (kind) => void news.push(kind) });
const WRITING = 0o1101;
/** The engine writes one of its files. */
const write = (name: string, time: number) => {
    saves.set(name, time);
    engine.FS.close({ node: `${PATH}/saves/${name}`, flags: WRITING });
};

describe('openTenStorage', () => {
    it('reads what is kept, and leads the engine’s folders there', async () => {
        await open();
        expect(synced).toEqual([`mount ${PATH}`, 'read']);
        expect(links).toEqual({ '/games/jade/Save': `${PATH}/saves`, '/libsdl': `${PATH}/cfg` });
    });

    it('keeps a save soon after it is written, once for all its files', async () => {
        await open();
        engine.FS.close({ node: `${PATH}/saves/savegame.1`, flags: WRITING });
        engine.FS.close({ node: `${PATH}/saves/savegame.global`, flags: WRITING });
        await vi.advanceTimersByTimeAsync(1000);
        expect(synced.filter((step) => step === 'keep')).toHaveLength(1);
    });

    it('leaves reading, and files of the game’s own, alone', async () => {
        await open();
        engine.FS.close({ node: `${PATH}/saves/savegame.1`, flags: 0 });
        engine.FS.close({ node: '/games/jade/Data/a.ten', flags: WRITING });
        await vi.advanceTimersByTimeAsync(1000);
        expect(synced).not.toContain('keep');
    });

    it('knows the newest save, and tells once that there is one', async () => {
        const onSaved = vi.fn();
        const storage = await open(onSaved);
        expect(storage.newestSave()).toBeNull();
        saves.set('savegame.global', 9);
        await storage.keepNow();
        expect(onSaved).not.toHaveBeenCalled();
        saves.set('savegame.2', 5);
        saves.set('savegame.11', 3);
        await storage.keepNow();
        await storage.keepNow();
        expect(storage.newestSave()).toBe('2');
        expect(onSaved).toHaveBeenCalledOnce();
    });

    describe('on a full device', () => {
        beforeEach(() => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            vi.spyOn(console, 'error').mockImplementation(() => {});
            vi.mocked(writeStorage).mockRejectedValue(new DOMException('The device is full.', 'QuotaExceededError'));
        });

        it('says that a save is not kept, and that it is once there is room', async () => {
            const onSaved = vi.fn();
            await open(onSaved);
            write('savegame.3', 5);
            await vi.advanceTimersByTimeAsync(5000);
            expect(news).toEqual(['full']);
            expect(onSaved).not.toHaveBeenCalled();
            vi.mocked(writeStorage).mockResolvedValue();
            await vi.advanceTimersByTimeAsync(20_000);
            expect(news).toEqual(['full', 'kept']);
            expect(onSaved).toHaveBeenCalledOnce();
        });

        it('says nothing of what the engine writes by itself', async () => {
            await open();
            write('savegame.global', 5);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(news).toEqual([]);
        });
    });
});
