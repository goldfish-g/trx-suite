// TombEngine's games have a library of their own. What another version may
// have put about one among TRX's stays out of sight there, and as it is.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, fakeLibrary, TEN_GAME, TEN_PROFILE, type FakeLibrary } from '../lib/db.fake';
import { isTrx } from './kinds';

let library: FakeLibrary;
let ten: FakeLibrary;
vi.mock('../lib/db', () => fakeDb(() => library, () => ten));

const TR2 = { id: 'tr2-game', name: 'Tomb Raider II', mod: 'tr2', engine: 2, layout: 'game', status: 'ready', createdAt: '2026-12-01T10:00:00.000Z' };
const JADE = { ...TEN_GAME, id: 'ten-jade', status: 'ready' };
const LARA = { id: 'lara', name: 'Lara', gamedataId: 'tr2-game', mod: 'tr2', engine: 2, engineVersion: '1.12', storageMods: [], createdAt: '2026-12-01T10:00:00.000Z', lastPlayedAt: null };

beforeEach(() => {
    library = fakeLibrary({ gamedata: [TR2, { ...TEN_GAME }], profiles: [LARA, { ...TEN_PROFILE }] });
    ten = fakeLibrary({ gamedata: [JADE], levelinfo: [{ gamedataId: 'ten-jade', details: {}, cover: null }] });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ versions: ['1.13'] })));
});
afterEach(() => vi.unstubAllGlobals());

describe('games made with TombEngine', () => {
    it('are listed from their own library, and changed there', async () => {
        const { getGameData, listGameData, listLevelInfo, listTrxGameData, updateGameData } = await import('../gamedata/store');
        expect((await listGameData()).map((record) => record.id)).toEqual(['tr2-game', 'ten-jade']);
        expect((await listTrxGameData()).map((record) => record.id)).toEqual(['tr2-game']);
        expect((await listLevelInfo()).map((info) => info.gamedataId)).toEqual(['ten-jade']);
        await updateGameData('ten-jade', { status: 'failed' });
        expect((await getGameData('ten-jade'))?.status).toBe('failed');
        expect(library.stores.gamedata!.size).toBe(2);
    });

    it('leave TRX’s listed when their library does not open', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        ten = { stores: {}, db: { getAll: async () => { throw new Error('gone'); } } };
        const { listGameData } = await import('../gamedata/store');
        expect((await listGameData()).map((record) => record.id)).toEqual(['tr2-game']);
    });
});

describe('profiles of TombEngine’s games', () => {
    const fields = { name: 'The Jade Coin', gamedataId: 'ten-jade', title: 'jade', mod: 'jade', engineVersion: '2.0.2-70-g5d37bc8' };

    it('are kept in their library, listed with TRX’s, and gone when deleted', async () => {
        const { createTenProfile, deleteProfile, getProfile, listProfiles, listTrxProfiles, updateProfile } = await import('../profiles/store');
        const { id } = await createTenProfile(fields);
        expect(id).toMatch(/^ten-/);
        expect(library.stores.profiles!.size).toBe(2);
        await updateProfile(id, { saved: true });
        expect(await getProfile(id)).toMatchObject({ engineKind: 'ten', saved: true });
        expect((await listProfiles()).map((profile) => profile.id).sort()).toEqual(['lara', id]);
        expect((await listTrxProfiles()).map((profile) => profile.id)).toEqual(['lara']);
        await deleteProfile(id);
        expect(ten.stores.profiles!.size).toBe(0);
    });

    it('ask for a cloud sync when made and when renamed', async () => {
        const { onCloudSyncRequest } = await import('../lib/changes');
        const asked = vi.fn();
        onCloudSyncRequest(asked);
        const { createTenProfile, renameProfile } = await import('../profiles/store');
        const { id } = await createTenProfile(fields);
        expect(asked).toHaveBeenCalledTimes(1);
        await renameProfile(id, 'Second try');
        expect(asked).toHaveBeenCalledTimes(2);
    });

    it('are spoken of as saves only once there are some', async () => {
        const { keepsSaves } = await import('../custom/labels');
        const { createTenProfile, listProfiles, updateProfile } = await import('../profiles/store');
        const { id } = await createTenProfile(fields);
        expect(keepsSaves(JADE as never, await listProfiles())).toBe(false);
        expect(keepsSaves(TR2 as never, [])).toBe(true);
        await updateProfile(id, { saved: true });
        expect(keepsSaves(JADE as never, await listProfiles())).toBe(true);
    });
});

describe('something of another kind among TRX’s games', () => {
    it('is told by its engineKind, and TRX’s by having none', () => {
        expect(isTrx({})).toBe(true);
        expect(isTrx({ engineKind: 'trx' })).toBe(true);
        expect(isTrx({ engineKind: 'ten' })).toBe(false);
        expect(isTrx({ engineKind: 'something later' })).toBe(false);
    });

    it('stays as it is', async () => {
        const { getGameData, updateGameData } = await import('../gamedata/store');
        expect((await getGameData('tr2-game'))?.name).toBe('Tomb Raider II');
        await updateGameData('ten-game', { status: 'failed' });
        expect([...library.stores.gamedata!.values()]).toContainEqual(TEN_GAME);
    });

    it('keeps its profiles, with their engine and saves', async () => {
        const { deleteProfile, getProfile, listProfiles, renameProfile, settleProfileEngines } = await import('../profiles/store');
        expect((await listProfiles()).map((profile) => profile.id)).toEqual(['lara']);
        expect(await getProfile(TEN_PROFILE.id)).toBeUndefined();
        // A profile for TRX moves to the build the server offers; theirs is no build of TRX.
        await settleProfileEngines();
        expect((await getProfile('lara'))?.engineVersion).toBe('1.13');
        await renameProfile(TEN_PROFILE.id, 'Another name');
        await deleteProfile(TEN_PROFILE.id);
        expect([...library.stores.profiles!.values()]).toContainEqual(TEN_PROFILE);
    });
});
