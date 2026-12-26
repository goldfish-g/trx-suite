// The cloud sync next to games it knows nothing about, on the device and in
// the cloud, and next to a server that turns down one entry.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLibrary, TEN_GAME, TEN_PROFILE, type FakeLibrary } from '../lib/db.fake';

let library: FakeLibrary;
vi.mock('../lib/db', () => ({ getDb: async () => library.db, newId: () => 'new' }));

const STEAM = { provider: 'steam', id: '7656' };
const profile = (id: string, mod: string) => ({
    id,
    name: id,
    gamedataId: `${mod}-game`,
    mod,
    engine: 2,
    engineVersion: '1.13',
    storageMods: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    lastPlayedAt: null,
});
const game = (mod: string) => ({ id: `${mod}-game`, name: mod, mod, engine: 2, layout: 'game', status: 'ready', createdAt: '2026-12-01T10:00:00.000Z' });

/** A cloud that filters nothing, as before there was a second kind of game, and refuses profiles by these ids. */
function fakeCloud(profiles: Record<string, unknown>[], levels: Record<string, unknown>[], refuse: string[] = []) {
    const requests: { method: string; path: string; kinds: string | null; body: unknown }[] = [];
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetch = async (path: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        if (!path.startsWith('/api/cloud')) return answer({ versions: ['1.13'] });
        requests.push({ method, path, kinds: new Headers(init.headers).get('x-engine-kinds'), body });
        if (method === 'PUT' && path.startsWith('/api/cloud/profiles/')) {
            if (refuse.includes(body!.id as string)) return answer({ error: 'bad_request', message: 'No such thing here.' }, 400);
            const created = { ...body, saves: {} };
            profiles.push(created);
            return answer(created);
        }
        return answer({ account: STEAM, settings: {}, profiles, levels, removedProfiles: {}, removedLevels: {}, usage: { bytes: 0, limitBytes: 1 } });
    };
    return { fetch, requests, sent: () => requests.filter((request) => request.method !== 'GET').map((request) => request.path.split('/').at(-1)) };
}

async function sync(cloud: ReturnType<typeof fakeCloud>, remembered: Record<string, unknown> = {}) {
    vi.resetModules();
    const storage = new Map<string, string>(Object.entries({ 'trx-suite:me': { accounts: [STEAM], unlocked: [], providers: {} }, ...remembered }).map(([key, value]) => [key, JSON.stringify(value)]));
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) });
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', cloud.fetch);
    const { syncCloudNow, useCloud } = await import('./sync');
    const before = useCloud.getState();
    await syncCloudNow();
    return { before, after: useCloud.getState() };
}

const cloudTen = { ...TEN_PROFILE, saves: { [TEN_PROFILE.mod]: { rev: 3, updatedAt: '2027-01-11T20:00:00.000Z', files: {} } } };
const cloudTenLevel = { mod: TEN_GAME.mod, engineKind: 'ten', name: TEN_GAME.name, layout: 'custom', source: { kind: 'trcustoms', levelId: 3939, fileId: 9000, version: 1 }, addedAt: '', updatedAt: '' };

beforeEach(() => {
    library = fakeLibrary({ gamedata: [game('tr2')], profiles: [profile('lara-0001', 'tr2')] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the cloud sync', () => {
    it('syncs its own games beside ones it does not play, and touches none of those', async () => {
        library = fakeLibrary({
            gamedata: [game('tr2'), { ...TEN_GAME, status: 'ready' }],
            profiles: [profile('lara-0001', 'tr2'), { ...TEN_PROFILE, cloud: { account: 'steam:7656' } }],
        });
        const kept = { ...library.stores.profiles!.get(TEN_PROFILE.id) };
        const cloud = fakeCloud([cloudTen], [cloudTenLevel]);
        const { after } = await sync(cloud);
        expect(after.status).toBe('synced');
        expect(cloud.sent()).toEqual(['lara-0001']);
        expect(cloud.requests.every((request) => request.kinds === 'trx')).toBe(true);
        expect(after.index?.profiles.map((entry) => entry.id)).toEqual(['lara-0001']);
        expect(after.index?.levels).toEqual([]);
        expect(library.stores.profiles!.get(TEN_PROFILE.id)).toEqual(kept);
        expect(library.stores.gamedata!.get('ten-game')).toEqual({ ...TEN_GAME, status: 'ready' });
    });

    it('brings none of their profiles onto a device', async () => {
        await sync(fakeCloud([cloudTen], [cloudTenLevel]));
        expect([...library.stores.profiles!.keys()]).toEqual(['lara-0001']);
    });

    it('passes over them in what it remembered of the cloud, too', async () => {
        const index = { account: STEAM, settings: {}, profiles: [cloudTen], levels: [cloudTenLevel], removedProfiles: {}, removedLevels: {}, usage: { bytes: 0, limitBytes: 1 } };
        const { before } = await sync(fakeCloud([], []), { 'trx-suite:cloud': { account: 'steam:7656', index, lastSyncAt: '2027-01-11T20:00:00.000Z' } });
        expect(before.index).toMatchObject({ profiles: [], levels: [] });
    });

    it('carries on past an entry the server turns down, and says so at the end', async () => {
        library = fakeLibrary({ gamedata: [game('tr2'), game('tr3')], profiles: [profile('lara-0001', 'tr2'), profile('lara-0002', 'tr3')] });
        const cloud = fakeCloud([], [], ['lara-0001']);
        const { after } = await sync(cloud);
        expect(cloud.sent().sort()).toEqual(['lara-0001', 'lara-0002']);
        expect(after.index?.profiles.map((entry) => entry.id)).toEqual(['lara-0002']);
        expect(after).toMatchObject({ status: 'error', error: 'No such thing here.' });
    });
});
