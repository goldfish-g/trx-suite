// The two libraries in memory, for tests: vi.mock('./db', …) hands them out
// (fakeDb) instead of the browser's. They do what the app asks of the real
// ones, by key and by game.

import { isTenKey } from './tenKeys';

type Kept = Record<string, unknown>;

export interface FakeLibrary {
    /** Everything kept, by store and key, to look at as it is. */
    stores: Record<string, Map<string, Kept>>;
    /** The store the browser has no room in, and how it says so. */
    full?: { store: string; error: DOMException };
    db: unknown;
}

const KEYS: Record<string, string | string[]> = {
    profiles: 'id',
    gamedata: 'id',
    levelinfo: 'gamedataId',
    cloudsaves: 'key',
    files: ['gamedataId', 'path'],
    partials: 'key',
    partialParts: ['key', 'index'],
};

/** A key of several parts as one. */
const joined = (key: unknown) => (Array.isArray(key) ? key.join('|') : (key as string));

export function fakeLibrary(kept: Record<string, Kept[]> = {}): FakeLibrary {
    const keyOf = (name: string, entry: Kept) => [KEYS[name]!].flat().map((part) => entry[part]).join('|');
    const stores: FakeLibrary['stores'] = {};
    for (const name of Object.keys(KEYS)) stores[name] = new Map((kept[name] ?? []).map((entry) => [keyOf(name, entry), entry]));
    const entries = (name: string) => stores[name]!;
    const get = async (name: string, key: unknown) => entries(name).get(joined(key));
    const put = async (name: string, value: Kept) => {
        if (library.full?.store === name) throw library.full.error;
        entries(name).set(keyOf(name, value), value);
    };
    // One key, or all that begin as a range does: the parts of one download, the files of one game.
    const remove = async (name: string, key: unknown) => {
        const { lower } = key as { lower?: [string] };
        if (lower === undefined) return void entries(name).delete(joined(key));
        for (const each of [...entries(name).keys()]) if (each.startsWith(`${lower[0]}|`)) entries(name).delete(each);
    };
    const objectStore = (name: string) => ({
        get: (key: unknown) => get(name, key),
        put: (value: Kept) => put(name, value),
        getAll: async () => [...entries(name).values()],
        delete: (key: unknown) => remove(name, key),
    });
    const db = {
        getAll: async (name: string) => [...entries(name).values()],
        getAllKeys: async (name: string) => [...entries(name).values()].map((entry) => [KEYS[name]!].flat().map((part) => entry[part])),
        getAllKeysFromIndex: async (name: string, _index: string, gamedataId: string) =>
            [...entries(name).values()].filter((entry) => entry.gamedataId === gamedataId).map((entry) => [entry.gamedataId, entry.path]),
        get,
        put,
        delete: remove,
        transaction: (names: string | string[]) => ({ objectStore, store: objectStore([names].flat()[0]!), done: Promise.resolve() }),
    };
    const library: FakeLibrary = { stores, db };
    return library;
}

/** What stands in for lib/db.ts, over the libraries of the moment. */
export function fakeDb(library: () => FakeLibrary, ten: () => FakeLibrary = fakeLibrary) {
    let ids = 0;
    return {
        getDb: async () => library().db,
        getTenDb: async () => ten().db,
        dbOf: async (key: string) => (isTenKey(key) ? ten() : library()).db,
        newId: () => `new-${++ids}`,
        newTenId: () => `ten-new-${++ids}`,
    };
}

/** What a version of the app that keeps TombEngine's games elsewhere may have left among TRX's. */
export const TEN_GAME = {
    id: 'ten-game',
    engineKind: 'ten',
    name: 'The Jade Coin',
    mod: 'ten-the-jade-coin-3939',
    layout: 'ten',
    status: 'importing',
    source: { kind: 'trcustoms', levelId: 3939, fileId: 9000, version: 1, url: '/api/trcustoms/files/9000' },
    sizeBytes: 300_000_000,
    fileCount: 0,
    createdAt: '2027-01-10T10:00:00.000Z',
};

export const TEN_PROFILE = {
    id: 'aaaaaaaa-0000-4000-8000-000000003939',
    engineKind: 'ten',
    name: 'The Jade Coin',
    gamedataId: 'ten-game',
    title: 'ten-the-jade-coin-3939',
    mod: 'ten-the-jade-coin-3939',
    engineVersion: '2.0.2-5',
    storageMods: ['ten-the-jade-coin-3939'],
    createdAt: '2027-01-10T10:05:00.000Z',
    updatedAt: '2027-01-10T10:05:00.000Z',
    lastPlayedAt: '2027-01-11T20:00:00.000Z',
};
