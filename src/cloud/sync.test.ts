import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudSaves } from '../../shared/cloud.ts';
import { useAccount } from '../account/store';
import type { ProfileRecord } from '../profiles/types';
import { CloudUnreachableError, fetchCloudIndex, putCloudFile, putCloudProfile, putCloudSaves } from './api';
import { sha256Hex, writeSaveFiles, type SaveFileData } from './idbfs';
import { pullSavesForSession, pushSavesForSession, startCloudSync, useCloud } from './sync';
import type { CloudSavesBase } from './types';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const ACCOUNT = 'steam:1';
const save = { hash: 'a'.repeat(64), size: 3, mtime: 1 };
const saves: CloudSaves = { rev: 4, updatedAt: 'x', files: { 'saves/tr2/save_tr2_00.dat': save } };

/** What the device holds: whether the storage was ever written to, and what it last agreed on with the cloud. */
const device = { isNew: false, files: [] as SaveFileData[], bases: new Map<string, CloudSavesBase>() };

vi.mock('../lib/db', () => ({
    getDb: async () => ({
        get: async (_store: string, key: string) => device.bases.get(key),
        put: async (_store: string, base: CloudSavesBase) => void device.bases.set(base.key, base),
        delete: async (_store: string, key: string) => void device.bases.delete(key),
        getAll: async () => [],
    }),
}));
vi.mock('./idbfs', async (original) => ({
    ...(await original<typeof import('./idbfs')>()),
    isStorageNew: async () => device.isNew,
    readSaveFiles: async () => device.files,
    writeSaveFiles: vi.fn(),
}));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), fetchCloudIndex: vi.fn(), putCloudSaves: vi.fn(), putCloudProfile: vi.fn(), putCloudFile: vi.fn() }));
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
    vi.mocked(writeSaveFiles).mockReset();
    device.files = [];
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

    it.each([
        ['lost everything', { rev: 0, saves: {} }],
        ['got an older copy back', { rev: 3, saves: { tr2: { rev: 3, updatedAt: 'w', files: {} } } }],
    ])('go up again from a device when the cloud %s', async (_, there) => {
        const path = 'saves/tr2/save_tr2_00.dat';
        const bytes = new Uint8Array([1, 2, 3]);
        const files = { [path]: { hash: await sha256Hex(bytes), size: 3, mtime: 1 } };
        device.files = [{ path, bytes, mtime: 1 }];
        device.bases.get('p1/tr2')!.files = files;
        const profile = { id: 'p1', saves: there.saves };
        vi.mocked(fetchCloudIndex).mockResolvedValue({ account: { provider: 'steam', id: '1' }, profiles: there.rev === 0 ? [] : [profile], removedProfiles: {} } as never);
        vi.mocked(putCloudProfile).mockResolvedValue(profile as never);
        await pullSavesForSession('p1', 'tr2');
        expect(writeSaveFiles).not.toHaveBeenCalled();
        expect(putCloudFile).toHaveBeenCalled();
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , sent]) => sent)).toEqual([{ baseRev: there.rev, files }]);
    });
});

it('syncs by itself once a server that did not answer does', async () => {
    vi.mocked(fetchCloudIndex).mockReset().mockRejectedValue(new CloudUnreachableError());
    useAccount.setState({ online: true });
    startCloudSync();
    await vi.waitFor(() => expect(useCloud.getState().status).toBe('offline'));
    expect(useAccount.getState().online).toBe(false);
    const asked = vi.mocked(fetchCloudIndex).mock.calls.length;
    useAccount.setState({ online: true });
    await vi.waitFor(() => expect(vi.mocked(fetchCloudIndex).mock.calls.length).toBeGreaterThan(asked));
});
