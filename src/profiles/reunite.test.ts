import { beforeEach, expect, it, vi } from 'vitest';
import type { GameDataRecord } from '../gamedata/types';
import { onCloudSyncRequest, onLibraryChange } from '../lib/changes';
import { reuniteProfiles } from './reunite';
import type { ProfileRecord, TrxProfile } from './types';

const emptyLibrary = () => ({ gamedata: [] as Partial<GameDataRecord>[], profiles: new Map<string, ProfileRecord>() });
const library = emptyLibrary();
const ten = emptyLibrary();
const dbOver = (kept: typeof library) => ({
    transaction: () => ({
        objectStore: (name: 'gamedata' | 'profiles') => ({
            getAll: async () => (name === 'gamedata' ? kept.gamedata : [...kept.profiles.values()]),
            put: async (profile: ProfileRecord) => void kept.profiles.set(profile.id, profile),
        }),
        done: Promise.resolve(),
    }),
});
vi.mock('../lib/db', () => ({ getDb: async () => dbOver(library), getTenDb: async () => dbOver(ten) }));

const profile = (id: string, gamedataId: string, more: Partial<TrxProfile> = {}): TrxProfile => ({
    id,
    name: 'Lara',
    gamedataId,
    title: 'tr2-gm',
    mod: 'tr2-gm',
    engine: 2,
    engineVersion: '1.13',
    storageMods: ['tr2-gm'],
    createdAt: '2026-11-01',
    lastPlayedAt: '2026-11-02',
    ...more,
});
const keep = (...profiles: ProfileRecord[]) => (library.profiles = new Map(profiles.map((entry) => [entry.id, entry])));

const heard = vi.fn();
onLibraryChange(heard);
onCloudSyncRequest(heard);
beforeEach(() => heard.mockClear());

it('gives the profiles of a game that was removed to the same game, beside those made since', async () => {
    const [old, made] = [profile('old', 'removed'), profile('made', 'again', { lastPlayedAt: '2026-12-01' })];
    keep(old, made);
    library.gamedata = [{ id: 'again', mod: 'tr2-gm', status: 'ready' }];
    await reuniteProfiles();
    expect([...library.profiles.values()]).toEqual([{ ...old, gamedataId: 'again' }, made]);
    expect(heard).toHaveBeenCalledTimes(2);
});

it('knows an official game by its mod on profiles from before the cloud, and names it from then on', async () => {
    keep(profile('old', 'removed', { title: undefined }));
    library.gamedata = [{ id: 'again', mod: 'tr2-gm', status: 'ready' }];
    await reuniteProfiles();
    expect(library.profiles.get('old')).toMatchObject({ gamedataId: 'again', title: 'tr2-gm' });
});

it('gives the profiles of a TombEngine game to the same game too, and to no level for TRX of its name', async () => {
    const old = { ...profile('ten-old', 'ten-removed'), engineKind: 'ten', engine: undefined } as ProfileRecord;
    keep();
    ten.profiles = new Map([[old.id, old]]);
    library.gamedata = [{ id: 'again', mod: 'tr2-gm', status: 'ready' }];
    await reuniteProfiles();
    expect(ten.profiles.get(old.id)).toBe(old);
    ten.gamedata = [{ id: 'ten-again', mod: 'tr2-gm', status: 'ready' }];
    await reuniteProfiles();
    expect(ten.profiles.get(old.id)).toEqual({ ...old, gamedataId: 'ten-again' });
    expect(heard).toHaveBeenCalledTimes(2);
    ten.profiles.clear();
});

it.each([
    ['whose game is not here', [{ id: 'other', mod: 'tr2', status: 'ready' }]],
    ['whose game is still coming in', [{ id: 'again', mod: 'tr2-gm', status: 'importing' }]],
    ['whose own game is here, even if it failed', [{ id: 'removed', mod: 'tr2-gm', status: 'failed' }, { id: 'again', mod: 'tr2-gm', status: 'ready' }]],
] as const)('leaves a profile alone %s', async (_, gamedata) => {
    const old = profile('old', 'removed');
    keep(old);
    library.gamedata = [...gamedata];
    await reuniteProfiles();
    expect(library.profiles.get('old')).toBe(old);
    expect(heard).not.toHaveBeenCalled();
});
