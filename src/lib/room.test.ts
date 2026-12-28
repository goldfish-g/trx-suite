import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discardPartial } from './download';
import { noteStorageHurt } from './mend';
import { giveUpReserve } from './reserve';
import { makeRoom } from './room';
import { isTenKey } from './tenKeys';

const HOME = 'https://tombs.example/';
const PLAYING = `${HOME}engines/1.13/TRX.data`;
const OLDER = `${HOME}engines/1.12/TRX.data`;
const TOMB_ENGINE = `${HOME}ten-engines/2.0.2-72/TombEngine.data`;

/** Where the engine playing lies. */
const TRX = [`${HOME}engines/1.13/`];

const library = { stored: [] as string[], partials: [] as { key: string; url: string }[], opened: 0 };

vi.mock('./db', () => {
    /** One of the two libraries, which holds what is its own. */
    const open = async (ten: boolean) => {
        library.opened++;
        return {
            getAllKeys: async () => library.stored.filter((key) => isTenKey(key) === ten),
            getAll: async () => library.partials.filter(({ key }) => isTenKey(key) === ten),
            delete: async (_store: string, key: string) => {
                library.stored = library.stored.filter((kept) => kept !== key || isTenKey(key) !== ten);
            },
        };
    };
    return { getDb: () => open(false), getTenDb: () => open(true), dbOf: (key: string) => open(isTenKey(key)) };
});
vi.mock('./download', async (original) => ({ ...(await original<typeof import('./download')>()), discardPartial: vi.fn() }));
vi.mock('./reserve', () => ({ giveUpReserve: vi.fn(async () => true) }));

beforeEach(() => {
    Object.assign(library, { stored: [], partials: [], opened: 0 });
    vi.stubGlobal('location', { href: HOME });
    vi.stubGlobal('localStorage', undefined);
    vi.stubGlobal('navigator', {
        userAgentData: {},
        locks: { query: async () => ({ held: [{ name: 'trx-suite-storage' }, { name: 'trx-suite-download:gamedata:running' }] }) },
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('making room for a save', () => {
    it('drops the builds nobody plays first', async () => {
        library.stored = [`${PLAYING}?v=1`, `${OLDER}?v=1`];
        library.partials = [{ key: 'gamedata:stopped', url: '/api/tr2.zip' }];
        expect(await makeRoom(TRX)).toBe(true);
        expect(library.stored).toEqual([`${PLAYING}?v=1`]);
        expect(discardPartial).not.toHaveBeenCalled();
    });

    it('and those of the engine that is not playing', async () => {
        library.stored = [`${PLAYING}?v=1`, `${TOMB_ENGINE}?v=1`];
        expect(await makeRoom([`${HOME}ten-engines/2.0.2-72/`])).toBe(true);
        expect(library.stored).toEqual([`${TOMB_ENGINE}?v=1`]);
        library.stored = [`${PLAYING}?v=1`, `${TOMB_ENGINE}?v=1`];
        expect(await makeRoom(TRX)).toBe(true);
        expect(library.stored).toEqual([`${PLAYING}?v=1`]);
    });

    it('but keeps the data file the build playing has from an older one', async () => {
        vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'trx-suite:engine-data' ? '{"1.13":"1.12"}' : null) });
        library.stored = [`${PLAYING.replace('TRX.data', 'TRX.wasm')}?v=1`, `${OLDER}?v=1`, `${OLDER.replace('TRX.data', 'TRX.wasm')}?v=1`];
        vi.resetModules();
        const { engineAddresses } = await import('../engine/versions');
        expect(await makeRoom(engineAddresses('1.13'))).toBe(true);
        expect(library.stored).toEqual([`${PLAYING.replace('TRX.data', 'TRX.wasm')}?v=1`, `${OLDER}?v=1`]);
    });

    it('then downloads that stopped, but not those running, nor the parts the engine plays from', async () => {
        library.partials = [
            { key: `cache:${PLAYING}?v=1`, url: PLAYING },
            { key: 'gamedata:running', url: '/api/tr1.zip' },
            { key: 'gamedata:stopped', url: '/api/tr2.zip' },
            { key: 'gamedata:ten-stopped', url: '/api/trcustoms/files/9' },
        ];
        expect(await makeRoom(TRX)).toBe(true);
        expect(vi.mocked(discardPartial).mock.calls).toEqual([['gamedata:stopped'], ['gamedata:ten-stopped']]);
        expect(giveUpReserve).not.toHaveBeenCalled();
    });

    it('then the reserve', async () => {
        library.stored = [`${PLAYING}?v=1`];
        expect(await makeRoom(TRX)).toBe(true);
        expect(giveUpReserve).toHaveBeenCalledOnce();
    });

    it('opens nothing after the browser closed its databases on a full device', async () => {
        noteStorageHurt();
        expect(await makeRoom(TRX)).toBe(true);
        expect(library.opened).toBe(0);
        expect(giveUpReserve).toHaveBeenCalledOnce();
    });
});
