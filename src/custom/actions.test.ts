import { beforeEach, expect, it, vi } from 'vitest';
import { areSavesInCloud } from '../cloud/sync';
import { removeGameData } from '../gamedata/imports';
import type { GameDataRecord } from '../gamedata/types';
import { listGameData } from '../gamedata/store';
import { deleteProfile, updateProfile } from '../profiles/store';
import { removeCustomLevel } from './actions';

vi.mock('../cloud/sync', () => ({ areSavesInCloud: vi.fn(async (profile: { id: string }) => profile.id !== 'offline') }));
vi.mock('../gamedata/imports', () => ({ removeGameData: vi.fn() }));
vi.mock('../gamedata/store', () => ({ listGameData: vi.fn(async () => []) }));
vi.mock('../menu/actions', () => ({}));
vi.mock('../profiles/store', () => ({
    deleteProfile: vi.fn(),
    updateProfile: vi.fn(),
    listProfiles: async () => ['synced', 'offline', 'other'].map((id) => ({ id, gamedataId: id === 'other' ? 'other' : 'level' })),
}));

const level = { id: 'level', source: { kind: 'upload' } } as GameDataRecord;
beforeEach(() => void vi.clearAllMocks());

it('removes a level with its saves', async () => {
    await removeCustomLevel(level);
    expect(vi.mocked(deleteProfile).mock.calls).toEqual([['synced'], ['offline']]);
    expect(areSavesInCloud).not.toHaveBeenCalled();
    expect(removeGameData).toHaveBeenCalledWith('level');
});

it('keeps the saves the cloud has not got until it has them, when the player was told it keeps them', async () => {
    await removeCustomLevel(level, true);
    expect(vi.mocked(deleteProfile).mock.calls).toEqual([['synced']]);
    expect(vi.mocked(updateProfile).mock.calls).toEqual([['offline', { leaving: true }]]);
    expect(removeGameData).toHaveBeenCalledWith('level');
});

it('leaves the saves to the other copy of a level that is there twice, and only to that', async () => {
    const copy = (id: string, mod: string, status = 'ready', kind = 'trcustoms') => ({ id, mod, status, source: { kind, levelId: 7 } }) as GameDataRecord;
    const others = [copy('elsewhere', 'house-8'), copy('files', 'house-7', 'ready', 'upload'), copy('coming', 'house-7', 'importing')];
    const twice = copy('level', 'house-7');
    vi.mocked(listGameData).mockResolvedValueOnce([twice, ...others, copy('twin', 'house-7')]);
    await removeCustomLevel(twice, true);
    expect(vi.mocked(updateProfile).mock.calls).toEqual(['synced', 'offline'].map((id) => [id, { gamedataId: 'twin' }]));
    expect(deleteProfile).not.toHaveBeenCalled();
    expect(removeGameData).toHaveBeenCalledWith('level');

    vi.mocked(listGameData).mockResolvedValueOnce([twice, ...others]);
    await removeCustomLevel(twice);
    expect(deleteProfile).toHaveBeenCalledTimes(2);
});
