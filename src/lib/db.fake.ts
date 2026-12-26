// A library in memory, for tests: vi.mock('./db', …) hands it out instead of
// the browser's. It does what the stores ask of the real one, by key.

type Kept = Record<string, unknown>;

export interface FakeLibrary {
    /** Everything kept, by store and key, to look at as it is. */
    stores: Record<string, Map<string, Kept>>;
    db: unknown;
}

const KEYS: Record<string, string> = { profiles: 'id', gamedata: 'id', levelinfo: 'gamedataId', cloudsaves: 'key' };

export function fakeLibrary(kept: Record<string, Kept[]> = {}): FakeLibrary {
    const stores: FakeLibrary['stores'] = {};
    for (const [name, key] of Object.entries(KEYS)) stores[name] = new Map((kept[name] ?? []).map((entry) => [entry[key] as string, entry]));
    const store = (name: string) => stores[name]!;
    const db = {
        getAll: async (name: string) => [...store(name).values()],
        get: async (name: string, key: string) => store(name).get(key),
        put: async (name: string, value: Kept) => void store(name).set(value[KEYS[name]!] as string, value),
        delete: async (name: string, key: string) => void store(name).delete(key),
        transaction: () => ({
            objectStore: (name: string) => ({ delete: async (key: string) => void store(name).delete(key) }),
            done: Promise.resolve(),
        }),
    };
    return { stores, db };
}

/** What a later version of the app, which plays TombEngine's games too, may have left in the library. */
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
