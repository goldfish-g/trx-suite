import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudSaves } from '../../shared/cloud.ts';
import { useAccount } from '../account/store';
import type { ProfileRecord } from '../profiles/types';
import { fetchCloudIndex, putCloudSaves } from './api';
import { pullSavesForSession, pushSavesForSession } from './sync';
import type { CloudSavesBase } from './types';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const ACCOUNT = 'steam:1';
const save = { hash: 'a'.repeat(64), size: 3, mtime: 1 };
const saves: CloudSaves = { rev: 4, updatedAt: 'x', files: { 'saves/tr2/save_tr2_00.dat': save } };

/** What the device holds: whether the storage was ever written to, and what it last agreed on with the cloud. */
const device = { isNew: false, bases: new Map<string, CloudSavesBase>() };

vi.mock('../lib/db', () => ({
    getDb: async () => ({
        get: async (_store: string, key: string) => device.bases.get(key),
        put: async (_store: string, base: CloudSavesBase) => void device.bases.set(base.key, base),
        delete: async (_store: string, key: string) => void device.bases.delete(key),
    }),
}));
vi.mock('./idbfs', async (original) => ({
    ...(await original<typeof import('./idbfs')>()),
    isStorageNew: async () => device.isNew,
    readSaveFiles: async () => [],
    writeSaveFiles: vi.fn(),
}));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), fetchCloudIndex: vi.fn(), putCloudSaves: vi.fn(), putCloudProfile: vi.fn() }));
vi.mock('../profiles/store', async (original) => ({
    ...(await original<typeof import('../profiles/store')>()),
    getProfile: async (id: string): Promise<ProfileRecord> => ({
        id,
        name: 'Lara',
        gamedataId: 'g',
        title: 'tr2',
        mod: 'tr2',
        engine: 2,
        engineVersion: '1.13',
        storageMods: ['tr2'],
        createdAt: '2026',
        lastPlayedAt: null,
        cloud: { account: ACCOUNT },
    }),
}));

beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(putCloudSaves).mockReset().mockImplementation(async (_id, _mod, { files }) => ({ rev: 5, updatedAt: 'y', files }));
    useAccount.setState({ me: { accounts: [{ provider: 'steam', id: '1' }] } as never });
    device.bases = new Map([['p1/tr2', { key: 'p1/tr2', profileId: 'p1', mod: 'tr2', account: ACCOUNT, rev: 4, files: saves.files }]]);
});

/** The game starts, writes its settings, so that there are files again but no saves, and has them sent. */
async function play() {
    await pullSavesForSession('p1', 'tr2');
    device.isNew = false;
    vi.stubGlobal('navigator', { onLine: true });
    await pushSavesForSession('p1', ['tr2']);
}

describe("the cloud's saves of a game", () => {
    it.each([
        ['does not answer', () => vi.mocked(fetchCloudIndex).mockRejectedValue(new Error('no answer'))],
        ['is out of reach', () => vi.stubGlobal('navigator', { onLine: false })],
    ])('stay when the browser lost its storage, and it starts while the cloud %s', async (_, cut) => {
        device.isNew = true;
        cut();
        await play();
        expect(putCloudSaves).not.toHaveBeenCalled();
    });

    it('go when the player deleted them, which leaves its settings', async () => {
        device.isNew = false;
        vi.mocked(fetchCloudIndex).mockRejectedValue(new Error('no answer'));
        await play();
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , { files }]) => files)).toEqual([{}]);
    });
});
