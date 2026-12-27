import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdapters } from '../engine/adapters';
import type { TrxEngine } from '../engine/types';
import { readSaveFiles, writeSaveFiles } from './idbfs';

vi.mock('../profiles/store', async (original) => ({ ...(await original<typeof import('../profiles/store')>()), getProfile: async () => ({}) }));

const ROOT = '/profiles/p1/tr2';
const slot = (n: number) => `saves/tr2/save_tr2_0${n}.dat`;

interface Entry {
    timestamp: Date;
    mode: number;
    contents?: Uint8Array;
}

/** The browser's databases, by name: as much of them as the saves use. */
const databases = new Map<string, Map<string, Entry>>();

function openDatabase(name: string) {
    const isNew = !databases.has(name);
    if (isNew) databases.set(name, new Map());
    const transaction = () => {
        let pending = 0;
        const tx: Record<string, unknown> = {};
        const answer = (result: () => unknown, again?: (request: Record<string, unknown>) => void) => {
            const request: Record<string, unknown> = {};
            const run = () => {
                pending++;
                setTimeout(() => {
                    request.result = result();
                    (request.onsuccess as (() => void) | undefined)?.();
                    again?.(request);
                    // Done once nothing more is asked of it, by a promise's next step either.
                    setTimeout(() => --pending === 0 && (tx.oncomplete as (() => void) | undefined)?.());
                });
            };
            run();
            return Object.assign(request, { run });
        };
        const rows = () => databases.get(name)!;
        const within = ({ lower, upper }: { lower: string; upper: string }) => [...rows()].filter(([key]) => key >= lower && key <= upper);
        const store = {
            get: (key: string) => answer(() => rows().get(key)),
            put: (entry: Entry, key: string) => answer(() => void rows().set(key, entry)),
            delete: (key: string) => answer(() => void rows().delete(key)),
            getAllKeys: (range: { lower: string; upper: string }) => answer(() => within(range).map(([key]) => key)),
            getAll: (range: { lower: string; upper: string }) => answer(() => within(range).map(([, entry]) => entry)),
            index: () => ({
                openKeyCursor: () => {
                    const left = [...rows()];
                    const request = answer(() => {
                        const next = left.shift();
                        return next === undefined ? null : { primaryKey: next[0], key: next[1].timestamp, continue: () => request.run() };
                    });
                    return request;
                },
            }),
            createIndex: () => {},
            indexNames: { contains: () => false },
        };
        return Object.assign(tx, { objectStore: () => store });
    };
    const db = { transaction, close: () => {}, createObjectStore: () => transaction().objectStore(), objectStoreNames: { contains: () => false } };
    const request: Record<string, unknown> = { result: db };
    setTimeout(() => {
        if (isNew) (request.onupgradeneeded as () => void)();
        (request.onsuccess as () => void)();
    });
    return request;
}

let clock = 1000;

/** A tab that plays the profile: a game with its files in memory, which it reads in as it starts. */
async function game() {
    const memory = new Map<string, Entry>();
    const engine = {
        fs: {
            mkdirTree: (path: string) => void (path.startsWith(ROOT) && !memory.has(path) && memory.set(path, { timestamp: new Date(++clock), mode: 0o40777 })),
            symlink: () => {},
            analyzePath: () => ({ exists: false }),
            mount: () => ({ mount: { mountpoint: ROOT } }),
        },
        idbfs: {
            syncfs: (_mount: unknown, _populate: boolean, callback: (error: unknown) => void) => {
                for (const [path, entry] of databases.get(ROOT) ?? []) memory.set(path, { ...entry });
                callback(null);
            },
            getLocalSet: (_mount: unknown, callback: (error: unknown, set: unknown) => void) => callback(null, { entries: Object.fromEntries(memory) }),
            loadLocalEntry: (path: string, callback: (error: unknown, entry?: Entry) => void) => callback(null, { ...memory.get(path)! }),
        },
    };
    const { adapters, flushNow } = createAdapters({ profileId: 'p1', getEngine: () => engine as unknown as TrxEngine, onGateOpen: () => {}, onStorageMod: () => {}, prepareMod: async () => {} });
    await adapters.mountPersistence('/persist/tr2');
    await adapters.syncPersistenceIn();
    return {
        save: async (path: string, text: string) => {
            memory.set(`${ROOT}/${path}`, { timestamp: new Date(++clock), mode: 0o100666, contents: new TextEncoder().encode(text) });
            adapters.flushPersistence();
            expect(await flushNow()).toBe(true);
        },
        remove: async (path: string) => {
            memory.delete(`${ROOT}/${path}`);
            expect(await flushNow()).toBe(true);
        },
    };
}

/** Saves a sync takes from the cloud, by path. */
const brought = (saves: Record<string, string>) => Object.entries(saves).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text), mtime: ++clock }));
const timesNow = async () => Object.fromEntries((await readSaveFiles(ROOT)).map((file) => [file.path, file]));
const sync = async (saves: Record<string, string>, deletes: string[] = []) => writeSaveFiles(ROOT, brought(saves), deletes, await timesNow());
const onDevice = async () => Object.fromEntries((await readSaveFiles(ROOT)).map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)]));

beforeEach(async () => {
    databases.clear();
    vi.stubGlobal('indexedDB', { open: openDatabase });
    vi.stubGlobal('IDBKeyRange', { bound: (lower: string, upper: string) => ({ lower, upper }) });
    await sync({ [slot(0)]: 'Great Wall' });
});

describe('a game that plays while another tab', () => {
    it('brings in saves from the cloud leaves them there as it saves', async () => {
        const { save } = await game();
        await sync({ [slot(0)]: 'Venice', [slot(1)]: 'Opera House' });
        await save(slot(2), 'Offshore Rig');
        await save(slot(3), 'Diving Area');
        expect(await onDevice()).toEqual({ [slot(0)]: 'Venice', [slot(1)]: 'Opera House', [slot(2)]: 'Offshore Rig', [slot(3)]: 'Diving Area' });
        // The player saves over one of them in the game: theirs is the newer.
        await save(slot(0), 'Wreck of the Maria Doria');
        expect((await onDevice())[slot(0)]).toBe('Wreck of the Maria Doria');
        // And then the other device again.
        await sync({ [slot(0)]: 'Living Quarters' });
        await save(slot(2), 'The Deck');
        expect(await onDevice()).toMatchObject({ [slot(0)]: 'Living Quarters', [slot(2)]: 'The Deck' });
    });

    it('plays the same profile keeps the saves of both', async () => {
        const [one, two] = [await game(), await game()];
        await one.save(slot(1), 'one');
        await two.save(slot(2), 'two');
        await one.save(slot(3), 'one again');
        expect(await onDevice()).toEqual({ [slot(0)]: 'Great Wall', [slot(1)]: 'one', [slot(2)]: 'two', [slot(3)]: 'one again' });
    });

    it('does nothing deletes what the game deletes', async () => {
        const { remove } = await game();
        await remove(slot(0));
        expect(await onDevice()).toEqual({});
    });

    it('changed a file keeps it when the game deletes its own', async () => {
        const { remove } = await game();
        await sync({ [slot(0)]: 'Venice' });
        await remove(slot(0));
        expect(await onDevice()).toEqual({ [slot(0)]: 'Venice' });
    });
});

it('a game writes everything again when the browser lost the storage', async () => {
    const { save } = await game();
    databases.clear();
    await save(slot(1), 'Opera House');
    expect(await onDevice()).toEqual({ [slot(0)]: 'Great Wall', [slot(1)]: 'Opera House' });
});

it('a sync leaves a save alone that a game wrote since it looked', async () => {
    const { save } = await game();
    await save(slot(1), 'Venice');
    const seen = await timesNow();
    await save(slot(0), 'played on');
    await save(slot(1), 'played on');
    await save(slot(2), 'played on');
    await writeSaveFiles(ROOT, brought({ [slot(0)]: 'cloud', [slot(2)]: 'cloud', [slot(3)]: 'cloud' }), [slot(1)], seen);
    expect(await onDevice()).toEqual({ [slot(0)]: 'played on', [slot(1)]: 'played on', [slot(2)]: 'played on', [slot(3)]: 'cloud' });
});
