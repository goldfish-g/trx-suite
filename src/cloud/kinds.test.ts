// The cloud sync over the two kinds of game, each in its place in the cloud
// and in its library on the device, and what one does to the other.

import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudFile, CloudSaves } from '../../shared/cloud.ts';
import { fakeDb, fakeLibrary, type FakeLibrary } from '../lib/db.fake';
import type { SaveFileData } from './idbfs';

let library: FakeLibrary;
let ten: FakeLibrary;
vi.mock('../lib/db', () => fakeDb(() => library, () => ten));

/** The save files of each profile's storage. */
let storages: Record<string, SaveFileData[]>;
vi.mock('./idbfs', async (original) => ({
    ...(await original<typeof import('./idbfs')>()),
    isStorageNew: async (root: string) => storages[root] === undefined,
    readSaveFiles: async (root: string) => storages[root] ?? [],
    writeSaveFiles: async (root: string, writes: SaveFileData[], deletes: string[]) => {
        const left = (storages[root] ?? []).filter(({ path }) => !deletes.includes(path) && !writes.some((write) => write.path === path));
        storages[root] = [...left, ...writes];
    },
}));

const STEAM = { provider: 'steam', id: '7656' };
const ACCOUNT = 'steam:7656';
const dates = { createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', lastPlayedAt: null };
const profile = (id: string, mod: string, more = {}) => ({ id, name: id, gamedataId: `${mod}-game`, title: mod, mod, engine: 2, engineVersion: '1.13', storageMods: [], ...dates, ...more });
const game = (mod: string) => ({ id: `${mod}-game`, name: mod, mod, engine: 2, layout: 'game', status: 'ready', createdAt: dates.createdAt });
const JADE = 'custom-the-jade-coin-3939';
const jadeSource = { kind: 'trcustoms', levelId: 3939, fileId: 9000, version: 1 };
const jadeGame = { id: 'ten-game', engineKind: 'ten', name: 'The Jade Coin', mod: JADE, layout: 'ten', status: 'ready', source: { ...jadeSource, url: '' }, createdAt: dates.createdAt };
const jade = (more = {}) => ({ id: 'ten-jade-0001', engineKind: 'ten', name: 'Jade', gamedataId: 'ten-game', title: JADE, mod: JADE, engineVersion: '2.0.2', storageMods: [], ...dates, ...more });
const saveFile = (text: string, slot = 0): SaveFileData => ({ path: `saves/savegame.${slot}`, bytes: new TextEncoder().encode(text), mtime: 5 });

interface Place {
    profiles: Map<string, Record<string, unknown> & { saves: Record<string, CloudSaves> }>;
    levels: Map<string, Record<string, unknown>>;
    files: Map<string, Uint8Array<ArrayBuffer>>;
    removedLevels: Record<string, string>;
}
const emptyPlace = (): Place => ({ profiles: new Map(), levels: new Map(), files: new Map(), removedLevels: {} });

/** A cloud with a place for each kind; without ten, one from before there were two. fail answers a request in its stead. */
function fakeCloud({ withTen = true, fail = () => undefined }: { withTen?: boolean; fail?: (path: string, method: string, body: Record<string, unknown>) => [number, string] | undefined } = {}) {
    const places: Record<string, Place> = { trx: emptyPlace(), ten: emptyPlace() };
    const requests: string[] = [];
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetch = async (path: string, init: RequestInit = {}) => {
        init.signal?.throwIfAborted();
        const method = init.method ?? 'GET';
        if (!path.startsWith('/api/cloud')) return answer({ versions: ['1.13'] });
        const isTen = path.startsWith('/api/cloud/ten');
        const [what, id, mod] = path.slice(isTen ? 15 : 11).split('/').map(decodeURIComponent);
        const place = places[isTen ? 'ten' : 'trx']!;
        requests.push(`${isTen ? 'ten ' : ''}${method} ${what || 'index'}`);
        const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        if (isTen && !withTen) return answer({ error: 'not_found', message: 'Nothing here.' }, 404);
        const failure = fail(path, method, body);
        if (failure !== undefined) return answer({ error: failure[1], message: 'No such thing here.' }, failure[0]);
        if (what === 'files' && method === 'PUT') {
            const sent = new Response(init.body);
            const gzipped = new Headers(init.headers).get('content-encoding') === 'gzip';
            place.files.set(id!, new Uint8Array(await (gzipped ? new Response(sent.body!.pipeThrough(new DecompressionStream('gzip'))) : sent).arrayBuffer()));
            return answer({});
        }
        if (what === 'files') return new Response(place.files.get(id!)!);
        if (what === 'saves') {
            const saves = { rev: (body.baseRev as number) + 1, updatedAt: 'now', files: body.files as Record<string, CloudFile> };
            place.profiles.get(id!)!.saves[mod!] = saves;
            return answer(saves);
        }
        if (method === 'PUT') {
            const kept = what === 'profiles' ? { ...body, saves: place.profiles.get(id!)?.saves ?? {} } : body;
            (place[what as 'profiles' | 'levels'] as Map<string, unknown>).set(id!, kept);
            return answer(kept);
        }
        const usage = { bytes: 1, limitBytes: 100 };
        return answer({ account: STEAM, settings: {}, profiles: [...place.profiles.values()], levels: [...place.levels.values()], removedProfiles: {}, removedLevels: place.removedLevels, usage });
    };
    return { fetch, places, requests };
}

async function device(cloud: ReturnType<typeof fakeCloud>) {
    vi.resetModules();
    const storage = new Map<string, string>([['trx-suite:me', JSON.stringify({ accounts: [STEAM], unlocked: [], providers: {} })]]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) });
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', cloud.fetch);
    return { ...(await import('./sync')), storage };
}
const played = (id: string, mod: string, save: SaveFileData) => {
    storages[`/profiles/${id}/${mod}`] = [save];
    return { storageMods: [mod] };
};
const slots = (saves?: CloudSaves) => Object.keys(saves?.files ?? {});

beforeEach(() => {
    storages = {};
    library = fakeLibrary({ gamedata: [game('tr2')], profiles: [profile('lara-0001', 'tr2', played('lara-0001', 'tr2', saveFile('lara')))] });
    ten = fakeLibrary({ gamedata: [jadeGame], profiles: [jade(played('ten-jade-0001', JADE, saveFile('jade')))] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the cloud sync', () => {
    it('keeps each kind of game in its place, TRX’s first, and shows them together', async () => {
        const cloud = fakeCloud();
        const { syncCloudNow, useCloud, storage } = await device(cloud);
        await syncCloudNow();
        const { trx, ten: theirs } = cloud.places;
        expect([...trx!.profiles.keys()]).toEqual(['lara-0001']);
        expect(trx!.levels.size).toBe(0);
        expect(theirs!.profiles.get('ten-jade-0001')).toMatchObject({ engineKind: 'ten', title: JADE });
        expect(theirs!.profiles.get('ten-jade-0001')).not.toHaveProperty('engine');
        expect(theirs!.levels.get(JADE)).toMatchObject({ engineKind: 'ten', layout: 'custom', source: jadeSource });
        expect(slots(theirs!.profiles.get('ten-jade-0001')!.saves[JADE])).toEqual(['saves/savegame.0']);
        expect(new TextDecoder().decode([...theirs!.files.values()][0])).toBe('jade');
        expect(cloud.requests.findIndex((request) => request.startsWith('ten'))).toBeGreaterThan(cloud.requests.indexOf('PUT saves'));
        const { status, index } = useCloud.getState();
        expect(status).toBe('synced');
        expect(index?.profiles.map((entry) => entry.id)).toEqual(['lara-0001', 'ten-jade-0001']);
        expect(index?.usage).toEqual({ bytes: 2, limitBytes: 100 });
        // An earlier version of the app reads the first of these alone.
        expect(storage.get('trx-suite:cloud')).not.toContain('jade');
        expect(storage.get('trx-suite:cloud-ten')).toContain('jade');
    });

    it('brings a game’s saves to another device, once it has the game', async () => {
        const cloud = fakeCloud();
        await (await device(cloud)).syncCloudNow();
        library = fakeLibrary();
        ten = fakeLibrary({ gamedata: [{ ...jadeGame, id: 'ten-other' }] });
        storages = {};
        await (await device(cloud)).syncCloudNow();
        expect(library.stores.profiles!.size).toBe(0);
        expect(ten.stores.profiles!.get('ten-jade-0001')).toMatchObject({ engineKind: 'ten', gamedataId: 'ten-other', saved: true, storageMods: [JADE], cloud: { account: ACCOUNT } });
        expect(storages[`/profiles/ten-jade-0001/${JADE}`]!.map(({ bytes }) => new TextDecoder().decode(bytes))).toEqual(['jade']);
    });

    it('syncs TRX’s games with a server from before TombEngine’s, and leaves those alone', async () => {
        const cloud = fakeCloud({ withTen: false });
        const { syncCloudNow, useCloud } = await device(cloud);
        await syncCloudNow();
        expect(slots(cloud.places.trx!.profiles.get('lara-0001')!.saves.tr2)).toEqual(['saves/savegame.0']);
        expect(useCloud.getState()).toMatchObject({ status: 'synced', error: null });
        expect(cloud.requests.filter((request) => request.startsWith('ten'))).toEqual(['ten GET index']);
        expect(storages[`/profiles/ten-jade-0001/${JADE}`]).toHaveLength(1);
        expect(ten.stores.profiles!.get('ten-jade-0001')).not.toHaveProperty('cloud');
    });

    it('takes nothing for deleted when the server went back to before them and on again', async () => {
        const cloud = fakeCloud();
        await (await device(cloud)).syncCloudNow();
        const before = fakeCloud({ withTen: false });
        before.places.trx = cloud.places.trx!;
        await (await device(before)).syncCloudNow();
        await (await device(cloud)).syncCloudNow();
        expect(storages[`/profiles/ten-jade-0001/${JADE}`]).toHaveLength(1);
        expect(slots(cloud.places.ten!.profiles.get('ten-jade-0001')!.saves[JADE])).toEqual(['saves/savegame.0']);
    });

    it('does not let trouble with one kind hold up the other', async () => {
        const cloud = fakeCloud({ fail: (path) => (path === '/api/cloud' ? [500, 'internal'] : undefined) });
        const { syncCloudNow, useCloud } = await device(cloud);
        await syncCloudNow();
        expect(cloud.places.ten!.profiles.size).toBe(1);
        expect(useCloud.getState()).toMatchObject({ status: 'error', error: 'No such thing here.' });
    });

    it('says when the cloud is full, and syncs what there is room for', async () => {
        ten.stores.profiles!.set('ten-jade-0002', jade({ id: 'ten-jade-0002', ...played('ten-jade-0002', JADE, saveFile('second')) }));
        const cloud = fakeCloud({ fail: (path, method) => (method === 'PUT' && path.includes('/saves/ten-jade-0001/') ? [413, 'cloud_full'] : undefined) });
        const { syncCloudNow, useCloud } = await device(cloud);
        await syncCloudNow();
        expect(useCloud.getState()).toMatchObject({ status: 'error', error: 'No such thing here.' });
        expect(slots(cloud.places.ten!.profiles.get('ten-jade-0002')!.saves[JADE])).toEqual(['saves/savegame.0']);
        expect(slots(cloud.places.trx!.profiles.get('lara-0001')!.saves.tr2)).toEqual(['saves/savegame.0']);
        expect(storages[`/profiles/ten-jade-0001/${JADE}`]).toHaveLength(1);
    });

    it('sends the other saves when one is too large for the cloud', async () => {
        ten.stores.profiles!.set('ten-jade-0002', jade({ id: 'ten-jade-0002', ...played('ten-jade-0002', JADE, saveFile('second')) }));
        const cloud = fakeCloud({ fail: (path, method) => (method === 'PUT' && path.includes('/files/') && cloud.requests.filter((request) => request === 'ten PUT files').length === 1 ? [413, 'too_large'] : undefined) });
        const { syncCloudNow, useCloud } = await device(cloud);
        await syncCloudNow();
        const sent = [...cloud.places.ten!.profiles.values()].flatMap(({ saves }) => slots(saves[JADE]));
        expect(sent).toEqual(['saves/savegame.0']);
        expect(useCloud.getState()).toMatchObject({ status: 'error', error: 'No such thing here.' });
    });

    describe('with a save made here and another on another device', () => {
        const root = `/profiles/ten-jade-0001/${JADE}`;
        const here = () => storages[root]!.map(({ path }) => path).sort();
        const there = (cloud: ReturnType<typeof fakeCloud>) => slots(cloud.places.ten!.profiles.get('ten-jade-0001')!.saves[JADE]).sort();
        const all = [0, 1, 2].map((slot) => `saves/savegame.${slot}`);
        let full: boolean;
        let stumbles: boolean;

        /** Both know the first save; the cloud has a second, and the device a third. */
        async function apart() {
            full = stumbles = false;
            const cloud = fakeCloud({
                fail: (path, method) => {
                    if (full && method === 'PUT' && path.includes('/saves/')) return [413, 'cloud_full'];
                    return stumbles && method === 'GET' && path.includes('/files/') ? [500, 'internal'] : undefined;
                },
            });
            const app = await device(cloud);
            await app.syncCloudNow();
            const { profiles, files } = cloud.places.ten!;
            const { saves } = profiles.get('ten-jade-0001')!;
            const { rev, files: known } = saves[JADE]!;
            const [theirs, hash] = [new TextEncoder().encode('theirs'), createHash('sha256').update('theirs').digest('hex')];
            files.set(hash, theirs);
            saves[JADE] = { rev: rev + 1, updatedAt: 'later', files: { ...known, 'saves/savegame.1': { hash, size: 6, mtime: 6 } } };
            storages[root]!.push(saveFile('mine', 2));
            cloud.requests.length = 0;
            return { cloud, ...app };
        }

        it('brings theirs before a game, and sends its own once the game runs', async () => {
            const { cloud, pullSavesForSession, pushSavesForSession } = await apart();
            await pullSavesForSession('ten-jade-0001', JADE);
            expect(here()).toEqual(all);
            expect(cloud.requests.filter((request) => request.includes('PUT'))).toEqual([]);
            expect(await pushSavesForSession('ten-jade-0001', [JADE])).toBe(false);
            expect(there(cloud)).toEqual(all);
        });

        it('deletes in the cloud what the player deleted, though the game started in between', async () => {
            const { cloud, pullSavesForSession, pushSavesForSession } = await apart();
            storages[root] = storages[root]!.filter(({ path }) => path !== all[0]);
            await pullSavesForSession('ten-jade-0001', JADE);
            expect(here()).toEqual(all.slice(1));
            await pushSavesForSession('ten-jade-0001', [JADE]);
            expect(there(cloud)).toEqual(all.slice(1));
        });

        it('brings theirs although the cloud is full, and sends its own once there is room', async () => {
            const { cloud, syncCloudNow, useCloud } = await apart();
            full = true;
            await syncCloudNow();
            expect(here()).toEqual(all);
            expect(there(cloud)).toEqual(all.slice(0, 2));
            expect(useCloud.getState().status).toBe('error');
            full = false;
            await syncCloudNow();
            expect(there(cloud)).toEqual(all);
            expect(useCloud.getState().status).toBe('synced');
        });

        it('sends its own although the server stumbles over theirs, says so, and brings theirs the next time', async () => {
            const { cloud, syncCloudNow } = await apart();
            stumbles = true;
            await syncCloudNow();
            expect(here()).toEqual([all[0], all[2]]);
            expect(there(cloud)).toEqual(all);
            expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('did not sync'), expect.objectContaining({ status: 500 }));
            stumbles = false;
            await syncCloudNow();
            expect(here()).toEqual(all);
        });
    });

    describe.each([
        ['TRX', 'trx', 'lara-0001', 'tr2', (slot: number) => `saves/tr2/save_tr2_0${slot}.dat`],
        ['TombEngine', 'ten', 'ten-jade-0001', JADE, (slot: number) => `saves/savegame.${slot}`],
    ])('over a slow line, before a game of %s', (_, kind, id, mod, pathOf) => {
        const root = `/profiles/${id}/${mod}`;
        const here = () => Object.fromEntries(storages[root]!.map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)]));
        /** Long beside what a busy machine takes for a file that comes at once. */
        const SILENCE = 400;
        const texts = { [pathOf(1)]: 'older', [pathOf(2)]: 'newest', [pathOf(3)]: 'newer' };

        /** The cloud has three saves this device lacks. A file's pieces come as `line` lets them: the time before each, never for null. */
        async function behind(line: (text: string) => (number | null)[], beside: Record<string, string> = {}) {
            const own = [{ ...saveFile('mine'), path: pathOf(0) }];
            storages[root] = own;
            const cloud = fakeCloud();
            await (await device(cloud)).syncCloudNow();
            const place = cloud.places[kind]!;
            const saves = place.profiles.get(id)!.saves;
            const files = { ...saves[mod]!.files };
            const byHash = new Map<string, string>();
            for (const [path, text] of Object.entries({ ...texts, ...beside })) {
                const hash = createHash('sha256').update(text).digest('hex');
                byHash.set(hash, text);
                files[path] = { hash, size: text.length, mtime: { older: 10, newer: 20, newest: 30 }[text] ?? 1 };
            }
            saves[mod] = { rev: saves[mod]!.rev + 1, updatedAt: 'later', files };
            const asked: string[] = [];
            const { fetch } = cloud;
            cloud.fetch = async (path, init = {}) => {
                const text = byHash.get(path.split('/').at(-1)!);
                if (text === undefined || (init.method ?? 'GET') !== 'GET') return fetch(path, init);
                init.signal?.throwIfAborted();
                asked.push(text);
                const waits = line(text);
                let piece = 0;
                const size = Math.ceil(text.length / waits.length);
                return new Response(
                    new ReadableStream({
                        start: (controller) => init.signal?.addEventListener('abort', () => controller.error(init.signal!.reason)),
                        async pull(controller) {
                            const wait = waits[piece];
                            if (wait === undefined) return controller.close();
                            if (wait === null) return new Promise<void>((resolve) => init.signal?.addEventListener('abort', () => resolve()));
                            await new Promise((resolve) => setTimeout(resolve, wait));
                            if (init.signal?.aborted !== true) controller.enqueue(new TextEncoder().encode(text.slice(piece * size, ++piece * size)));
                        },
                    }),
                );
            };
            return { cloud, asked, ...(await device(cloud)) };
        }

        it('waits as long as something comes in, and says how much has', async () => {
            // Each file takes longer than the wait for a sign of life.
            const { pullSavesForSession } = await behind((text) => Array<number>(text.length).fill(100));
            const heard: number[] = [];
            expect(await pullSavesForSession(id, mod, (fraction) => heard.push(fraction), SILENCE)).toBe(false);
            expect(here()).toEqual({ [pathOf(0)]: 'mine', ...texts });
            expect(heard).toEqual([6 / 16, 11 / 16, 1]);
        });

        it('keeps what has come when the line stops, the newest first, and says that more is there', async () => {
            const { pullSavesForSession, asked } = await behind((text) => (text === 'newer' ? [1, null] : [1]));
            expect(await pullSavesForSession(id, mod, undefined, SILENCE)).toBe(true);
            expect(asked).toEqual(['newest', 'newer']);
            expect(here()).toEqual({ [pathOf(0)]: 'mine', [pathOf(2)]: 'newest' });
        });

        it('deletes nothing in the cloud when the game then saves, and brings the rest the next time', async () => {
            let stops = true;
            const { cloud, pullSavesForSession, pushSavesForSession } = await behind((text) => (stops && text !== 'newest' ? [null] : [1]));
            await pullSavesForSession(id, mod, undefined, SILENCE);
            storages[root]!.push({ ...saveFile('played on', 0), path: pathOf(4) });
            await pushSavesForSession(id, [mod]);
            const there = () => slots(cloud.places[kind]!.profiles.get(id)!.saves[mod]).sort();
            expect(there()).toEqual([0, 1, 2, 3, 4].map(pathOf));
            stops = false;
            expect(await pullSavesForSession(id, mod, undefined, SILENCE)).toBe(false);
            expect(here()).toEqual({ [pathOf(0)]: 'mine', [pathOf(4)]: 'played on', ...texts });
            expect(there()).toEqual([0, 1, 2, 3, 4].map(pathOf));
        });

        it('knows of the newer saves without a line, too', async () => {
            const { pullSavesForSession } = await behind(() => [null]);
            await pullSavesForSession(id, mod, undefined, SILENCE);
            vi.stubGlobal('navigator', { onLine: false });
            expect(await pullSavesForSession(id, mod, undefined, SILENCE)).toBe(true);
        });

        it.runIf(kind === 'ten')('brings the engine’s own file first, and says nothing when only that is missing', async () => {
            const GLOBAL = 'saves/savegame.global';
            const { cloud, pullSavesForSession, asked } = await behind((text) => (text === 'global' ? [1, null] : [1]), { [GLOBAL]: 'global' });
            expect(await pullSavesForSession(id, mod, undefined, SILENCE)).toBe(true);
            expect(asked).toEqual(['global']);
            const saves = cloud.places[kind]!.profiles.get(id)!.saves[mod]!;
            for (const path of Object.keys(texts)) delete saves.files[path];
            expect(await pullSavesForSession(id, mod, undefined, SILENCE)).toBe(false);
        });

        it('keeps what the menu had brought in when a game starts', async () => {
            let reached!: () => void;
            const second = new Promise<void>((resolve) => (reached = resolve));
            const { syncCloudNow, stopCloudSync } = await behind((text) => {
                if (text !== 'newer') return [1];
                reached();
                return [null];
            });
            void syncCloudNow();
            await second;
            await stopCloudSync();
            expect(here()).toEqual({ [pathOf(0)]: 'mine', [pathOf(2)]: 'newest' });
        });
    });

    it('marks a TombEngine profile as one with saves though the line stopped after the first', async () => {
        const cloud = fakeCloud();
        storages[`/profiles/ten-jade-0001/${JADE}`]!.push(saveFile('second', 1));
        await (await device(cloud)).syncCloudNow();
        ten = fakeLibrary({ gamedata: [jadeGame], profiles: [jade({ cloud: { account: ACCOUNT } })] });
        storages = {};
        const { fetch } = cloud;
        let files = 0;
        cloud.fetch = async (path, init) => {
            if (path.startsWith('/api/cloud/ten/files/') && ++files === 2) throw new TypeError('Failed to fetch');
            return fetch(path, init);
        };
        const { pullSavesForSession } = await device(cloud);
        expect(await pullSavesForSession('ten-jade-0001', JADE)).toBe(true);
        expect(storages[`/profiles/ten-jade-0001/${JADE}`]).toHaveLength(1);
        expect(ten.stores.profiles!.get('ten-jade-0001')).toMatchObject({ saved: true });
    });

    it('lists a level again that is played after it was taken out of the cloud', async () => {
        const cloud = fakeCloud();
        const { levels, profiles, removedLevels } = cloud.places.ten!;
        removedLevels[JADE] = '2026-12-20T10:00:00.000Z';
        ten.stores.profiles!.clear();
        const { pullSavesForSession, syncCloudNow } = await device(cloud);
        await syncCloudNow();
        expect(levels.size).toBe(0);
        // A new profile, which the cloud has from the start of the game on.
        ten.stores.profiles!.set('ten-jade-0002', jade({ id: 'ten-jade-0002' }));
        await pullSavesForSession('ten-jade-0002', JADE);
        expect(profiles.size).toBe(1);
        await syncCloudNow();
        expect([...levels.keys()]).toEqual([JADE]);
        cloud.requests.length = 0;
        await syncCloudNow();
        expect(cloud.requests).not.toContain('ten PUT levels');
    });

    it('carries on past an entry the server turns down, and says so at the end', async () => {
        library = fakeLibrary({ gamedata: [game('tr2'), game('tr3')], profiles: [profile('lara-0001', 'tr2'), profile('lara-0002', 'tr3')] });
        const cloud = fakeCloud({ fail: (_path, _method, body) => (body.id === 'lara-0001' ? [400, 'bad_request'] : undefined) });
        const { syncCloudNow, useCloud } = await device(cloud);
        await syncCloudNow();
        expect([...cloud.places.trx!.profiles.keys()]).toEqual(['lara-0002']);
        expect(cloud.places.ten!.profiles.size).toBe(1);
        expect(useCloud.getState()).toMatchObject({ status: 'error', error: 'No such thing here.' });
    });

    it('makes way for a game at once, whatever it was sending, and changes nothing under it', async () => {
        const cloud = fakeCloud();
        const { fetch } = cloud;
        let reached!: () => void;
        const stuck = new Promise<void>((resolve) => (reached = resolve));
        cloud.fetch = async (path, init = {}) => {
            if (!path.startsWith('/api/cloud/ten/files/') || init.method !== 'PUT') return fetch(path, init);
            reached();
            return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error)));
        };
        const { syncCloudNow, stopCloudSync, useCloud } = await device(cloud);
        const { gameOpened } = await import('../lib/gameOpen');
        void syncCloudNow();
        await stuck;
        const close = gameOpened();
        await stopCloudSync();
        expect(useCloud.getState().status).toBe('idle');
        expect(slots(cloud.places.trx!.profiles.get('lara-0001')!.saves.tr2)).toEqual(['saves/savegame.0']);
        const { length } = cloud.requests;
        await syncCloudNow();
        expect(cloud.requests).toHaveLength(length);
        close();
        vi.stubGlobal('fetch', fetch);
        await syncCloudNow();
        expect(slots(cloud.places.ten!.profiles.get('ten-jade-0001')!.saves[JADE])).toEqual(['saves/savegame.0']);
    });
});
