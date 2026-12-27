import { describe, expect, it, vi } from 'vitest';
import { writeStorage } from '../cloud/idbfs';
import { createAdapters } from './adapters';
import type { TrxEngine } from './types';

vi.mock('../profiles/store', async (original) => ({ ...(await original<typeof import('../profiles/store')>()), getProfile: async () => ({}) }));
vi.mock('../cloud/idbfs', async (original) => ({ ...(await original<typeof import('../cloud/idbfs')>()), writeStorage: vi.fn() }));

/**
 * An engine whose storages behave as IDBFS does: syncing makes one side match
 * the other outright, deleting what the source lacks. Writing out does the same.
 */
function fakeEngine(databases: Map<string, Map<string, string>>) {
    const local = new Map<string, Map<string, string>>();
    const links = new Set<string>();
    const engine = {
        fs: {
            mkdirTree: () => {},
            writeFile: () => {},
            symlink: (_target: string, path: string) => void links.add(path),
            analyzePath: (path: string) => ({ exists: links.has(path) }),
            mount: (_type: unknown, _options: unknown, mountpoint: string) => {
                local.set(mountpoint, new Map());
                return { mount: { mountpoint } };
            },
            syncfs: () => {
                throw new Error('FS.syncfs does every mount at once');
            },
        },
        idbfs: {
            syncfs: (mount: { mountpoint: string }, populate: boolean, callback: (error: unknown) => void) => {
                if (!populate) throw new Error('writeStorage writes out');
                local.set(mount.mountpoint, new Map(databases.get(mount.mountpoint)));
                setTimeout(() => callback(null));
            },
            getLocalSet: (mount: { mountpoint: string }, callback: (error: unknown, set: unknown) => void) => {
                const paths = [...local.get(mount.mountpoint)!.keys()].map((path) => `${mount.mountpoint}/${path}`);
                callback(null, { entries: Object.fromEntries(paths.map((path) => [path, { timestamp: new Date(1) }])) });
            },
        },
    };
    vi.mocked(writeStorage).mockImplementation(async (_idbfs, { mountpoint }) => void databases.set(mountpoint, new Map(local.get(mountpoint))));
    return { engine: engine as unknown as TrxEngine, local };
}

function session(databases: Map<string, Map<string, string>>) {
    const { engine, local } = fakeEngine(databases);
    const { adapters, flushNow } = createAdapters({
        profileId: 'p1',
        getEngine: () => engine,
        onGateOpen: () => {},
        onStorageMod: () => {},
        prepareMod: async () => {},
    });
    return { adapters, flushNow, local };
}

describe('saves', () => {
    it('are still there when the game starts again', async () => {
        const databases = new Map<string, Map<string, string>>();

        const first = session(databases);
        await first.adapters.mountPersistence('/persist/tr4');
        await first.adapters.syncPersistenceIn();
        first.local.get('/profiles/p1/tr4')!.set('saves/tr4/savegame_0.dat', 'Angkor Wat');
        await first.flushNow();

        const second = session(databases);
        await second.adapters.mountPersistence('/persist/tr4');
        await second.adapters.syncPersistenceIn();
        expect(second.local.get('/profiles/p1/tr4')!.get('saves/tr4/savegame_0.dat')).toBe('Angkor Wat');
        expect(databases.get('/profiles/p1/tr4')!.get('saves/tr4/savegame_0.dat')).toBe('Angkor Wat');
    });

    it('of one game survive switching to another and back', async () => {
        const databases = new Map([['/profiles/p1/tr2', new Map([['saves/tr2/savegame_0.dat', 'Great Wall']])]]);
        const { adapters, flushNow, local } = session(databases);
        await adapters.mountPersistence('/persist/tr4');
        await adapters.syncPersistenceIn();
        local.get('/profiles/p1/tr4')!.set('saves/tr4/savegame_0.dat', 'Angkor Wat');

        await adapters.mountPersistence('/persist/tr2');
        await adapters.syncPersistenceIn();
        expect(local.get('/profiles/p1/tr2')!.get('saves/tr2/savegame_0.dat')).toBe('Great Wall');
        await flushNow();
        expect(databases.get('/profiles/p1/tr4')!.get('saves/tr4/savegame_0.dat')).toBe('Angkor Wat');
        expect(databases.get('/profiles/p1/tr2')!.get('saves/tr2/savegame_0.dat')).toBe('Great Wall');
    });

    it('are written out as soon as the game asks', async () => {
        vi.useFakeTimers();
        try {
            const databases = new Map<string, Map<string, string>>();
            const { adapters, local } = session(databases);
            const mounted = adapters.mountPersistence('/persist/tr1');
            await vi.runAllTimersAsync();
            await mounted;
            const synced = adapters.syncPersistenceIn();
            await vi.runAllTimersAsync();
            await synced;
            local.get('/profiles/p1/tr1')!.set('saves/tr1/savegame_0.dat', 'Vilcabamba');
            adapters.flushPersistence();
            await vi.runAllTimersAsync();
            expect(databases.get('/profiles/p1/tr1')!.get('saves/tr1/savegame_0.dat')).toBe('Vilcabamba');
        } finally {
            vi.useRealTimers();
        }
    });
});
