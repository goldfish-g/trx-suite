// When a game's saves are kept, and which one is the newest.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openTenStorage } from './storage';
import type { TombEngineModule } from './types';

const PATH = '/profiles/ten-1/jade';
let saves: Map<string, number>;
let links: Record<string, string>;
let synced: string[];
let engine: TombEngineModule;

beforeEach(() => {
    vi.useFakeTimers();
    saves = new Map();
    links = {};
    synced = [];
    const FS = {
        mkdirTree: () => {},
        mount: (_type: unknown, _options: object, path: string) => void synced.push(`mount ${path}`),
        symlink: (to: string, from: string) => void (links[from] = to),
        readdir: () => ['.', '..', ...saves.keys()],
        stat: (path: string) => ({ mtime: new Date(saves.get(path.slice(path.lastIndexOf('/') + 1))!) }),
        syncfs: (fromStorage: boolean, done: (error: unknown) => void) => {
            synced.push(fromStorage ? 'read' : 'keep');
            done(null);
        },
        getPath: (node: unknown) => node as string,
        close: () => {},
        unlink: () => {},
        rename: () => {},
    };
    engine = { FS, IDBFS: {} } as unknown as TombEngineModule;
});
afterEach(() => vi.useRealTimers());

const open = (onSaved = () => {}) => openTenStorage(engine, { path: PATH, gameRoot: '/games/jade', onSaved });
const WRITING = 0o1101;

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
});
