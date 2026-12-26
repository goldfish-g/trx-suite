// A version of the app that plays TRX's games alone, on a device where a
// later one put TombEngine's too: it works as if they were not there, and
// leaves them as they are.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLibrary, TEN_GAME, TEN_PROFILE, type FakeLibrary } from '../lib/db.fake';
import { isSupported } from './kinds';

let library: FakeLibrary;
vi.mock('../lib/db', () => ({ getDb: async () => library.db, newId: () => 'new' }));

const TR2 = { id: 'tr2-game', name: 'Tomb Raider II', mod: 'tr2', engine: 2, layout: 'game', status: 'ready', createdAt: '2026-12-01T10:00:00.000Z' };
const LARA = { id: 'lara', name: 'Lara', gamedataId: 'tr2-game', mod: 'tr2', engine: 2, engineVersion: '1.12', storageMods: [], createdAt: '2026-12-01T10:00:00.000Z', lastPlayedAt: null };

beforeEach(() => {
    library = fakeLibrary({ gamedata: [TR2, { ...TEN_GAME }], profiles: [LARA, { ...TEN_PROFILE }] });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ versions: ['1.13'] })));
});
afterEach(() => vi.unstubAllGlobals());

describe('games of a kind this version does not play', () => {
    it('are told by their engineKind, and TRX’s by having none', () => {
        expect(isSupported({})).toBe(true);
        expect(isSupported({ engineKind: 'trx' })).toBe(true);
        expect(isSupported({ engineKind: 'ten' })).toBe(false);
        expect(isSupported({ engineKind: 'something later' })).toBe(false);
    });

    it('stay out of the library, and unchanged in it', async () => {
        const { getGameData, listGameData, updateGameData } = await import('../gamedata/store');
        expect((await listGameData()).map((record) => record.id)).toEqual(['tr2-game']);
        expect(await getGameData('ten-game')).toBeUndefined();
        expect((await getGameData('tr2-game'))?.name).toBe('Tomb Raider II');
        await updateGameData('ten-game', { status: 'failed' });
        expect(library.stores.gamedata!.get('ten-game')).toEqual(TEN_GAME);
    });

    it('keep their profiles, with their engine and saves', async () => {
        const { deleteProfile, getProfile, listProfiles, renameProfile, settleProfileEngines } = await import('../profiles/store');
        expect((await listProfiles()).map((profile) => profile.id)).toEqual(['lara']);
        expect(await getProfile(TEN_PROFILE.id)).toBeUndefined();
        // A profile for TRX moves to the build the server offers; theirs is no build of TRX.
        await settleProfileEngines();
        expect((await getProfile('lara'))?.engineVersion).toBe('1.13');
        await renameProfile(TEN_PROFILE.id, 'Another name');
        await deleteProfile(TEN_PROFILE.id);
        expect(library.stores.profiles!.get(TEN_PROFILE.id)).toEqual(TEN_PROFILE);
    });
});
