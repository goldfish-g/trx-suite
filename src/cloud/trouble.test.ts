import { expect, it, vi } from 'vitest';
import { useAccount } from '../account/store';
import type { ProfileRecord } from '../profiles/types';
import { CloudError, deleteCloudTitle, fetchCloudIndex, putCloudFile, putCloudSaves } from './api';
import { deleteFromCloud, syncCloudNow, useCloud } from './sync';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const FULL = 'Your cloud is full.';
const profile = (id: string, mod: string): ProfileRecord => ({ id, name: id, gamedataId: mod, title: mod, mod, engine: 2, engineVersion: '1.13', storageMods: [mod], createdAt: '2026', lastPlayedAt: null, cloud: { account: 'steam:1' } });
const profiles = [profile('p1', 'tr1'), profile('p2', 'tr2')];

vi.mock('../lib/db', () => {
    const open = async () => ({ get: async () => undefined, put: async () => {} });
    return { getDb: open, getTenDb: open, dbOf: open };
});
vi.mock('../engine/versions', () => ({ loadEngineVersions: async () => ['1.13'] }));
vi.mock('../gamedata/store', () => ({ getGameData: async () => undefined, listTrxGameData: async () => [], listTenGameData: async () => [], listLevelInfo: async () => [] }));
vi.mock('../profiles/store', async (original) => ({ ...(await original<typeof import('../profiles/store')>()), listTrxProfiles: async () => profiles, listTenProfiles: async () => [] }));
vi.mock('./idbfs', async (original) => ({
    ...(await original<typeof import('./idbfs')>()),
    readSaveFiles: async (root: string) => [{ path: 'saves/save_00.dat', bytes: new TextEncoder().encode(root), mtime: 1 }],
    writeSaveFiles: vi.fn(),
}));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), deleteCloudTitle: vi.fn(), fetchCloudIndex: vi.fn(), putCloudFile: vi.fn(), putCloudSaves: vi.fn() }));

it('says that the cloud is full, sends the other saves all the same, and sends the rest once the player made room', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    useAccount.setState({ online: true, me: { accounts: [{ provider: 'steam', id: '1' }] } as never });
    const index = { account: { provider: 'steam', id: '1' }, profiles: profiles.map(({ id, mod }) => ({ id, name: id, title: mod, createdAt: '2026', updatedAt: '2026', lastPlayedAt: null, saves: {} })), removedProfiles: {}, levels: [], removedLevels: {}, settings: {} } as never;
    vi.mocked(fetchCloudIndex).mockImplementation(async (kind) => (kind === 'trx' ? index : null));
    vi.mocked(deleteCloudTitle).mockResolvedValue(index);
    vi.mocked(putCloudSaves).mockImplementation(async (_kind, _id, _mod, { files }) => ({ rev: 1, updatedAt: 'x', files }));
    vi.mocked(putCloudFile).mockRejectedValueOnce(new CloudError(413, 'cloud_full', FULL));

    await syncCloudNow();
    expect(useCloud.getState()).toMatchObject({ status: 'error', error: FULL });
    expect(vi.mocked(putCloudSaves).mock.calls.map(([, id]) => id)).toEqual(['p2']);

    await deleteFromCloud('trx', 'tr3');
    await vi.waitFor(() => expect(vi.mocked(putCloudSaves).mock.calls.map(([, id]) => id)).toContain('p1'));
    await vi.waitFor(() => expect(useCloud.getState()).toMatchObject({ status: 'synced', error: null }));
});
