import { beforeEach, expect, it, vi } from 'vitest';
import { areSavesInCloud } from '../cloud/sync';
import { removeGameData } from '../gamedata/imports';
import type { GameDataRecord } from '../gamedata/types';
import { deleteProfile, updateProfile } from '../profiles/store';
import { removeCustomLevel } from './actions';

vi.mock('../cloud/sync', () => ({ areSavesInCloud: vi.fn(async (profile: { id: string }) => profile.id !== 'offline') }));
vi.mock('../gamedata/imports', () => ({ removeGameData: vi.fn() }));
vi.mock('../gamedata/store', () => ({}));
vi.mock('../menu/actions', () => ({}));
vi.mock('../profiles/store', () => ({
    deleteProfile: vi.fn(),
    updateProfile: vi.fn(),
    listProfiles: async () => ['synced', 'offline', 'other'].map((id) => ({ id, gamedataId: id === 'other' ? 'other' : 'level' })),
}));

const level = { id: 'level' } as GameDataRecord;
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
