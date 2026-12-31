// Installing TombEngine's games, with a stand-in for their converter: what is
// kept, what a failure or a stop leaves, and what a new conversion replaces.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenConverted, TenConvertOptions } from '../ten/convert';
import { fakeDb, fakeLibrary, type FakeLibrary } from '../lib/db.fake';

let trx: FakeLibrary;
let ten: FakeLibrary;
vi.mock('../lib/db', () => fakeDb(() => trx, () => ten));
vi.mock('../stats/report', () => ({ reportInstall: () => {} }));

const TRAITS = { levels: ['1.7.0'], shaders: false, videos: [], documents: false };

/** What the stand-in does with an archive: keeps files, or fails. */
let convert: (archive: Blob, options: TenConvertOptions) => Promise<TenConverted>;
let version = '1';
vi.mock('../ten/convert', () => ({
    get TEN_CONVERTER_VERSION() {
        return version;
    },
    convertTenGame: (archive: Blob, options: TenConvertOptions) => convert(archive, options),
}));

const ARCHIVE = 'the archive of a game';
const META = { name: 'The Jade Coin', mod: 'custom-the-jade-coin-3939', source: { kind: 'trcustoms' as const, levelId: 3939, fileId: 1, version: 1, url: '/api/trcustoms/files/1' }, sizeBytes: ARCHIVE.length };

let free: number;
let requests: string[];
const files = () => [...ten.stores.files!.values()].map((file) => `${file.gamedataId as string} ${file.path as string}`);
const record = () => [...ten.stores.gamedata!.values()][0];
const settled = async () => {
    const { useImports } = await import('./imports');
    await vi.waitFor(() => expect(useImports.getState().progress).toEqual({}));
};
/** Keeps these files, as the converter's worker does. */
const keeping = (...paths: string[]) => async (_archive: Blob, { place }: TenConvertOptions) => {
    const { putGameDataFile } = await import('./store');
    for (const path of paths) await putGameDataFile({ gamedataId: place, path, blob: new Blob(['x']) });
    return { sizeBytes: paths.length, fileCount: paths.length, documents: [], traits: TRAITS };
};
/** Keeps one file and then fails, or waits for what never comes. */
const keepingThen = (then: (options: TenConvertOptions) => Promise<never>) => async (archive: Blob, options: TenConvertOptions) => {
    await keeping('half')(archive, options);
    return then(options);
};

beforeEach(() => {
    vi.resetModules();
    trx = fakeLibrary();
    ten = fakeLibrary();
    version = '1';
    free = 1_000_000;
    requests = [];
    convert = keeping('Scripts/Gameflow.lua', 'Data/a.ten');
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('IDBKeyRange', { bound: (lower: unknown) => ({ lower }) });
    vi.stubGlobal('navigator', { onLine: true, storage: { estimate: async () => ({ quota: free, usage: 0 }), persist: async () => true } });
    vi.stubGlobal('fetch', async (url: string) => {
        requests.push(url);
        return new Response(ARCHIVE);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const install = async (installedBytes?: number) => {
    const { importTenGame } = await import('./imports');
    return importTenGame({ ...META, installedBytes }, { kind: 'download' });
};

describe('installing a TombEngine game', () => {
    it('downloads it, keeps its files, and lets the archive go', async () => {
        let given = '';
        convert = async (archive, options) => {
            given = await archive.text();
            return keeping('Data/a.ten')(archive, options);
        };
        const { id } = await install();
        await settled();
        expect(given).toBe(ARCHIVE);
        expect(record()).toMatchObject({ engineKind: 'ten', status: 'ready', sizeBytes: 1, fileCount: 1, convertedWith: '1', filesIn: `${id}/a`, documents: [], traits: TRAITS });
        expect(files()).toEqual([`${id}/a Data/a.ten`]);
        expect(ten.stores.partials!.size + ten.stores.partialParts!.size).toBe(0);
        expect(Object.values(trx.stores).every((store) => store.size === 0)).toBe(true);
    });

    it('does not start without the space it takes', async () => {
        free = 48;
        await expect(install()).rejects.toThrow(/^Not enough space: it needs 49 B, and this browser has 48 B left\.$/);
        // Where the server told what it takes once installed, that counts beside the archive.
        await expect(install(30)).rejects.toThrow(/^Not enough space: it needs 51 B, and this browser has 48 B left\.$/);
        expect(record()).toBeUndefined();
        expect(requests).toEqual([]);
        await install(27);
        await settled();
        expect(record()).toMatchObject({ status: 'ready', sizeBytes: 2, installedBytes: undefined });
        ten.stores.gamedata!.clear();
        // A browser that does not say how much it grants is given the chance.
        vi.stubGlobal('navigator', { onLine: true, storage: {} });
        await install();
        await settled();
        expect(record()).toMatchObject({ status: 'ready' });
    });

    it('says why it failed, and keeps nothing of it', async () => {
        convert = keepingThen(() => Promise.reject(new DOMException('full', 'QuotaExceededError')));
        await install();
        await settled();
        expect(record()).toMatchObject({ status: 'failed', error: 'Storage is full. This game does not fit.' });
        expect(files()).toEqual([]);
    });

    it('tells the server that one cannot play, which checks it itself', async () => {
        const { UnplayableError } = await import('../custom/convert');
        convert = () => Promise.reject(new UnplayableError('It needs a newer TombEngine.'));
        await install();
        await settled();
        expect(record()).toMatchObject({ status: 'failed', error: 'It needs a newer TombEngine.' });
        expect(requests).toEqual(['/api/trcustoms/files/1', '/api/trcustoms/levels/3939/unplayable']);
    });

    it('downloads a damaged archive once more', async () => {
        const { DamagedArchiveError } = await import('../lib/archive');
        convert = vi.fn(convert).mockRejectedValueOnce(new DamagedArchiveError('It is damaged.'));
        await install();
        await settled();
        expect(record()).toMatchObject({ status: 'ready' });
        expect(requests).toHaveLength(2);
    });

    it('downloads what was no archive afresh when it is tried again', async () => {
        const { ArchiveError } = await import('../lib/archive');
        convert = vi.fn(convert).mockRejectedValueOnce(new ArchiveError('This is not a zip.'));
        const { id } = await install();
        await settled();
        expect(record()).toMatchObject({ status: 'failed', error: 'This is not a zip.' });
        expect(ten.stores.partials!.size + ten.stores.partialParts!.size).toBe(0);
        const { retryImport } = await import('./imports');
        await retryImport(id);
        await settled();
        expect(record()).toMatchObject({ status: 'ready' });
        expect(requests).toHaveLength(2);
    });

    it('leaves nothing when it is cancelled as it downloads', async () => {
        vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('the arch'));
                    signal!.addEventListener('abort', () => controller.error(signal!.reason));
                },
            });
            return new Response(body);
        });
        const { id } = await install();
        const { removeGameData, useImports } = await import('./imports');
        await vi.waitFor(() => expect(useImports.getState().progress[id]?.done).toBe(8));
        await removeGameData(id);
        await settled();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(ten.stores.gamedata!.size + ten.stores.partials!.size + ten.stores.partialParts!.size).toBe(0);
    });

    it('leaves nothing when it is cancelled as it converts', async () => {
        convert = keepingThen(({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
        const { id } = await install();
        await vi.waitFor(() => expect(files()).toHaveLength(1));
        const { removeGameData } = await import('./imports');
        await removeGameData(id);
        await settled();
        expect(record()).toBeUndefined();
        expect(files()).toEqual([]);
        expect(ten.stores.partials!.size + ten.stores.partialParts!.size).toBe(0);
    });

    it('starts again after the page was closed halfway, over what that left', async () => {
        ten = fakeLibrary({
            gamedata: [{ id: 'ten-1', engineKind: 'ten', layout: 'ten', ...META, status: 'importing', fileCount: 0, createdAt: '2026-12-26T10:00:00.000Z' }],
            files: [
                { gamedataId: 'ten-1/a', path: 'half', blob: new Blob(['x']) },
                { gamedataId: 'ten-gone/b', path: 'left', blob: new Blob(['x']) },
            ],
            partialParts: [{ key: 'gamedata:ten-gone', index: 0, blob: new Blob(['x']) }],
        });
        const { resumeInterruptedImports } = await import('./imports');
        await resumeInterruptedImports();
        await settled();
        expect(record()).toMatchObject({ status: 'ready', filesIn: 'ten-1/a' });
        expect(files()).toEqual(['ten-1/a Scripts/Gameflow.lua', 'ten-1/a Data/a.ten']);
        expect(ten.stores.partialParts!.size).toBe(0);
    });

    it('goes with all its files', async () => {
        const { id } = await install();
        await settled();
        const { removeGameData } = await import('./imports');
        await removeGameData(id);
        expect(record()).toBeUndefined();
        expect(files()).toEqual([]);
    });
});

describe('converting an installed TombEngine game again', () => {
    beforeEach(async () => {
        await install();
        await settled();
        version = '2';
    });
    const again = async () => {
        const { redownloadGameData } = await import('./imports');
        await redownloadGameData(record()!.id as string, { source: META.source, sizeBytes: ARCHIVE.length });
    };

    it('swaps the new files for the old ones once they are whole', async () => {
        const during: string[] = [];
        convert = async (archive, options) => {
            const made = await keeping('Data/new.ten')(archive, options);
            during.push(...files());
            return made;
        };
        const id = record()!.id as string;
        await again();
        await settled();
        expect(during).toEqual([`${id}/a Scripts/Gameflow.lua`, `${id}/a Data/a.ten`, `${id}/b Data/new.ten`]);
        expect(files()).toEqual([`${id}/b Data/new.ten`]);
        expect(record()).toMatchObject({ status: 'ready', filesIn: `${id}/b`, convertedWith: '2', sizeBytes: 1 });
        // And the next one goes back to the first place.
        convert = keeping('Data/newer.ten');
        await again();
        await settled();
        expect(files()).toEqual([`${id}/a Data/newer.ten`]);
    });

    it('keeps the game as it was when it fails', async () => {
        convert = keepingThen(() => Promise.reject(new Error('This game could not be converted.')));
        const before = files();
        await again();
        await settled();
        expect(files()).toEqual(before);
        expect(record()).toMatchObject({ status: 'ready', convertedWith: '1', sizeBytes: 2, reimportError: 'This game could not be converted.' });
    });

    it('keeps the game as it was when it is stopped', async () => {
        convert = keepingThen(({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
        const before = files();
        await again();
        await vi.waitFor(() => expect(files()).toHaveLength(3));
        const { cancelRedownload } = await import('./imports');
        await cancelRedownload(record()!.id as string);
        await settled();
        expect(files()).toEqual(before);
        expect(record()).toMatchObject({ status: 'ready', convertedWith: '1', sizeBytes: 2 });
        expect(record()!.replacing).toBeUndefined();
    });
});
