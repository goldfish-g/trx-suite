// What a download that was stopped, was no archive, or did not fit leaves
// behind, and what one that came in finds again.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Kept = Record<string, unknown>;

/** The library in memory: what is kept, by store and key. */
let stores: Record<string, Map<string, Kept>>;
/** The store the browser has no room in, and how it says so. */
let full: { store: string; error: DOMException } | undefined;
const KEYS: Record<string, string[]> = { gamedata: ['id'], files: ['gamedataId', 'path'], partials: ['key'], partialParts: ['key', 'index'], profiles: ['id'] };
vi.mock('../lib/db', () => {
    const put = async (name: string, value: Kept) => {
        if (full?.store === name) throw full.error;
        stores[name]!.set(KEYS[name]!.map((part) => value[part]).join('|'), value);
    };
    const remove = async (name: string, key: unknown) => {
        const all = (key as { lower?: string[] }).lower?.[0];
        if (all === undefined) return void stores[name]!.delete([key].flat().join('|'));
        for (const each of [...stores[name]!.keys()]) if (each.startsWith(`${all}|`)) stores[name]!.delete(each);
    };
    const objectStore = (name: string) => ({
        put: (value: Kept) => put(name, value),
        getAll: async () => [...stores[name]!.values()],
        delete: (key: unknown) => remove(name, key),
    });
    const db = {
        get: async (name: string, key: unknown) => stores[name]!.get([key].flat().join('|')),
        getAll: async (name: string) => [...stores[name]!.values()],
        put,
        delete: remove,
        transaction: (names: string | string[]) => ({ objectStore, store: objectStore([names].flat()[0]!), done: Promise.resolve() }),
    };
    return { getDb: async () => db, newId: () => 'game' };
});
vi.mock('../stats/report', () => ({ reportInstall: () => {} }));
/** What the converter asks for of the original game. */
let needs: { kind: string; name: string; to: string }[];
vi.mock('../custom/convert', () => ({
    CONVERTER_VERSION: 'this one',
    UnplayableError: class extends Error {},
    convertLevel: async () => ({ entries: [{ path: 'games/custom-a-level-1/gameflow.json5', size: 2, read: async () => new Blob(['{}']) }], notes: [], engine: 2, extendsMod: 'tr2', needs }),
}));

beforeEach(() => {
    vi.resetModules();
    full = undefined;
    stores = Object.fromEntries(['gamedata', 'files', 'partials', 'partialParts', 'levelinfo', 'profiles'].map((name) => [name, new Map()]));
    vi.stubGlobal('IDBKeyRange', { bound: (lower: unknown) => ({ lower }) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const install = async (convert = false) => {
    const { importGameData } = await import('./imports');
    const source = { kind: 'trcustoms' as const, levelId: 1, fileId: 2, version: 1, url: '/api/trcustoms/files/2' };
    return importGameData({ name: 'A level', mod: 'custom-a-level-1', engine: 1, layout: convert ? 'custom' : 'level', source, startLevel: convert ? undefined : 'a.phd', convert }, { kind: 'download' });
};
const settled = async () => {
    const { useImports } = await import('./imports');
    await vi.waitFor(() => expect(useImports.getState().progress).toEqual({}));
};
const leftOfDownloads = () => stores.partials!.size + stores.partialParts!.size;

/** A tar archive with one file in it. */
function tar(name: string, data: string): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(2048);
    const write = (text: string, at: number) => bytes.set(new TextEncoder().encode(text), at);
    write(name, 0);
    write(data.length.toString(8).padStart(11, '0'), 124);
    write('0', 156);
    write('ustar', 257);
    write(data, 512);
    return bytes;
}

it('leaves nothing of a download that is stopped', async () => {
    vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('a piece of it'));
                signal!.addEventListener('abort', () => controller.error(signal!.reason));
            },
        });
        return new Response(body);
    });
    const { id } = await install();
    const { removeGameData, useImports } = await import('./imports');
    await vi.waitFor(() => expect(useImports.getState().progress[id]?.done).toBe(13));
    await removeGameData(id);
    // The download notices the stop on its own time.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stores.gamedata!.size + leftOfDownloads()).toBe(0);
});

it('downloads what was no archive afresh when it is tried again', async () => {
    const answers: BodyInit[] = ['<h1>Come back later</h1>', tar('a.phd', 'a level')];
    vi.stubGlobal('fetch', async () => new Response(answers.shift()));
    const { id } = await install();
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'failed', error: 'This is not a zip, RAR, tar or tar.gz archive.' });
    expect(leftOfDownloads()).toBe(0);
    const { retryImport } = await import('./imports');
    await retryImport(id);
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'ready', fileCount: 1 });
    expect(answers).toEqual([]);
});

it.each([
    ['while it downloads', 'partialParts', new DOMException('Quota exceeded.', 'QuotaExceededError')],
    ['while it is unpacked', 'files', new DOMException('Quota exceeded.', 'QuotaExceededError')],
    ['on a device without a byte left', 'files', new DOMException('The transaction was aborted, so the request cannot be fulfilled.', 'AbortError')],
    ['on such a device, for a large file', 'files', new DOMException('Failed to write blobs (IOError)', 'DataError')],
])('says in plain words that there is no room, %s, and keeps nothing of it', async (_, store, error) => {
    const fetched = vi.fn(async () => new Response(tar('a.phd', 'a level')));
    vi.stubGlobal('fetch', fetched);
    full = { store, error };
    const { id } = await install();
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'failed', error: 'Storage is full. This level does not fit.' });
    expect(leftOfDownloads() + stores.files!.size).toBe(0);
    expect(fetched).toHaveBeenCalledTimes(1);
});

it('lets the lists look again when the browser cleared the library for want of room', async () => {
    const fetched = async () => {
        stores.gamedata!.clear();
        return new Response(tar('a.phd', 'a level'));
    };
    vi.stubGlobal('fetch', fetched);
    full = { store: 'files', error: new DOMException('Failed to write blobs (IOError)', 'DataError') };
    const { onLibraryChange } = await import('../lib/changes');
    const seen: number[] = [];
    onLibraryChange(() => seen.push(stores.gamedata!.size));
    await install();
    await settled();
    expect(seen).toEqual([1, 0]);
});

it('finds the profiles of the same level again', async () => {
    stores.profiles!.set('old', { id: 'old', gamedataId: 'removed', title: 'custom-a-level-1', mod: 'tr1-level' });
    vi.stubGlobal('fetch', async () => new Response(tar('a.phd', 'a level')));
    const { id } = await install();
    await settled();
    expect(stores.profiles!.get('old')).toMatchObject({ gamedataId: id });
});

it('lets the cloud know while the browser still waits for the player to say whether it may keep the files', async () => {
    vi.stubGlobal('navigator', { storage: { persist: () => new Promise(() => {}) } });
    vi.stubGlobal('fetch', async () => new Response(tar('a.phd', 'a level')));
    const { onCloudSyncRequest } = await import('../lib/changes');
    const asked = vi.fn();
    onCloudSyncRequest(asked);
    await install();
    await settled();
    expect(asked).toHaveBeenCalled();
});

/** A server that does not give these files of the original game. */
const lacks = (names: string[], status = 404) => async (url: string) =>
    !url.startsWith('/api/original/')
        ? new Response(tar('a.tr2', 'a level'))
        : names.some((name) => url.endsWith(name))
          ? new Response('', { status })
          : new Response('the file', { headers: { 'x-file-name': url.includes('/music/') ? '2.flac' : 'a.file' } });
const pathsOf = (id: string) => [...stores.files!.values()].filter((file) => file.gamedataId === id).map((file) => (file.path as string).replace('games/custom-a-level-1/', ''));

it('does without a film the server lacks, but not without a level', async () => {
    needs = ['logo.rpl', 'end.rpl'].map((name) => ({ kind: 'fmv', name, to: `fmv/${name}` }));
    vi.stubGlobal('fetch', lacks(['logo.rpl']));
    const { id } = await install(true);
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'ready' });
    expect(pathsOf(id)).toEqual(['gameflow.json5', 'fmv/end.rpl']);

    needs = [{ kind: 'level', name: 'boat.tr2', to: 'levels/boat.tr2' }];
    vi.stubGlobal('fetch', lacks(['boat.tr2']));
    await install(true);
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'failed' });
});

it('brings a level in without the music that cannot be had now, and fetches it later', async () => {
    needs = ['2', '57'].map((name) => ({ kind: 'music', name, to: `music/${name}` }));
    vi.stubGlobal('fetch', lacks(['/57'], 500));
    const { id } = await install(true);
    await settled();
    const { fetchLacking } = await import('./imports');
    expect(pathsOf(id)).toEqual(['gameflow.json5', 'music/2.flac']);
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'ready', fileCount: 2, lacks: [{ game: 'tr2', kind: 'music', name: '57', path: 'games/custom-a-level-1/music/57' }] });

    // Not yet, and then it is there.
    await fetchLacking();
    expect(pathsOf(id)).toHaveLength(2);
    vi.stubGlobal('fetch', lacks([]));
    await fetchLacking();
    expect(pathsOf(id)).toEqual(['gameflow.json5', 'music/2.flac', 'music/57.flac']);
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'ready', fileCount: 3, sizeBytes: 18, lacks: undefined });
});

it('keeps no music for a level that was removed meanwhile', async () => {
    needs = [{ kind: 'music', name: '2', to: 'music/2' }];
    vi.stubGlobal('fetch', lacks(['/2'], 500));
    const { id } = await install(true);
    await settled();
    const { fetchLacking } = await import('./imports');
    vi.stubGlobal('fetch', async (url: string) => {
        stores.gamedata!.delete(id);
        stores.files!.clear();
        return lacks([])(url);
    });
    await fetchLacking();
    expect(stores.files!.size).toBe(0);
});
