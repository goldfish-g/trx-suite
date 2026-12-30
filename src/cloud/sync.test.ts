import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudFile, CloudSaves } from '../../shared/cloud.ts';
import { useAccount } from '../account/store';
import type { ProfileRecord } from '../profiles/types';
import { CloudError, CloudUnreachableError, fetchCloudFile, fetchCloudIndex, putCloudFile, putCloudProfile, putCloudSaves } from './api';
import { sha256Hex, writeSaveFiles, type SaveFileData } from './idbfs';
import { areSavesInCloud, newestCloudSaves, pullSavesForSession, pushSavesForSession } from './sync';
import type { CloudSavesBase } from './types';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const ACCOUNT = 'steam:1';
const save = { hash: 'a'.repeat(64), size: 3, mtime: 1 };
const saves: CloudSaves = { rev: 4, updatedAt: 'x', files: { 'saves/tr2/save_tr2_00.dat': save } };

/** What the device holds: whether the storage was ever written to, and what it last agreed on with the cloud. */
const device = { isNew: false, files: [] as SaveFileData[], bases: new Map<string, CloudSavesBase>() };

const read = vi.hoisted(() => vi.fn());
read.mockImplementation(async () => device.files);

vi.mock('../lib/db', () => ({
    dbOf: async () => ({
        get: async (_store: string, key: string) => device.bases.get(key),
        put: async (_store: string, base: CloudSavesBase) => void device.bases.set(base.key, base),
        delete: async (_store: string, key: string) => void device.bases.delete(key),
    }),
}));
vi.mock('./idbfs', async (original) => ({
    ...(await original<typeof import('./idbfs')>()),
    isStorageNew: async () => device.isNew,
    readSaveFiles: read,
    writeSaveFiles: vi.fn(),
}));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), fetchCloudIndex: vi.fn(), putCloudSaves: vi.fn(), putCloudProfile: vi.fn(), putCloudFile: vi.fn(), fetchCloudFile: vi.fn() }));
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
    vi.mocked(putCloudSaves).mockReset().mockImplementation(async (_kind, _id, _mod, { files }) => ({ rev: 5, updatedAt: 'y', files }));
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
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , { files }]) => files)).toEqual([{}]);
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
        await play();
        expect(writeSaveFiles).not.toHaveBeenCalled();
        expect(putCloudFile).toHaveBeenCalled();
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , sent]) => sent)).toEqual([{ baseRev: there.rev, files }]);
    });
});

describe('a save the cloud lists', () => {
    const OLD = 'saves/tr2/save_tr2_00.dat';
    const OTHER = 'saves/tr2/save_tr2_01.dat';
    const NEW = 'saves/tr2/save_tr2_02.dat';
    const NEXT = 'saves/tr2/save_tr2_03.dat';
    const bytesOf = (text: string) => new TextEncoder().encode(text);
    const listed = async (text: string, mtime: number) => ({ hash: await sha256Hex(bytesOf(text)), size: text.length, mtime });
    const onDevice = () => Object.fromEntries(device.files.map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)]));
    /** What a file of the cloud's is when it arrives, by its hash. */
    const sent = new Map<string, () => Uint8Array>();

    // The other device saved in both slots since; this one has the first as it was.
    beforeEach(async () => {
        const old = await listed('old', 1);
        const files = { [OLD]: await listed('newer', 2), [OTHER]: await listed('other', 2) };
        sent.clear();
        sent.set(files[OLD]!.hash, () => bytesOf('newer'));
        sent.set(files[OTHER]!.hash, () => bytesOf('other'));
        device.files = [{ path: OLD, bytes: bytesOf('old'), mtime: 1 }];
        device.bases.get('p1/tr2')!.files = { [OLD]: old };
        vi.mocked(writeSaveFiles).mockImplementation(async (_root, writes, deletes) => {
            const gone = new Set([...writes.map((file) => file.path), ...deletes]);
            device.files = [...device.files.filter((file) => !gone.has(file.path)), ...writes];
        });
        vi.mocked(putCloudFile).mockReset();
        vi.mocked(fetchCloudFile).mockReset().mockImplementation(async (_kind, hash) => sent.get(hash)!());
        vi.mocked(fetchCloudIndex).mockResolvedValue({ account: { provider: 'steam', id: '1' }, profiles: [{ id: 'p1', saves: { tr2: { rev: 5, updatedAt: 'x', files } } }], removedProfiles: {} } as never);
    });

    const damages: [string, () => Uint8Array][] = [
        ['is cut short', () => bytesOf('new')],
        ['is empty', () => new Uint8Array()],
        ['is gone', () => { throw new CloudError(404, 'not_found', 'The cloud has no such file.'); }],
        // As a browser says it of a packed file with something else in it.
        ['cannot be unpacked', () => { throw new TypeError('network error'); }],
        ['the server stumbles over', () => { throw new CloudError(500, 'failed', 'The server answered 500.'); }],
    ];

    it.each(damages)('but %s stays as it is on the device, and the others arrive', async (_, damaged) => {
        const { hash } = await listed('newer', 2);
        sent.set(hash, damaged);
        await pullSavesForSession('p1', 'tr2');
        expect(onDevice()).toEqual({ [OLD]: 'old', [OTHER]: 'other' });
        expect(putCloudSaves).not.toHaveBeenCalled();
        expect(putCloudFile).not.toHaveBeenCalled();
        const profile = { id: 'p1', storageMods: ['tr2'], cloud: { account: ACCOUNT } } as ProfileRecord;
        expect(await areSavesInCloud(profile)).toBe(false);

        // It comes with the next sync, once it is whole.
        sent.set(hash, () => bytesOf('newer'));
        await pullSavesForSession('p1', 'tr2');
        expect(onDevice()).toEqual({ [OLD]: 'newer', [OTHER]: 'other' });
        expect(await areSavesInCloud(profile)).toBe(true);
    });

    it.each(damages)('but %s is left alone in the cloud when the game sends its own', async (_, damaged) => {
        const newer = await listed('newer', 2);
        sent.set(newer.hash, damaged);
        await pullSavesForSession('p1', 'tr2');
        device.files.push({ path: NEW, bytes: bytesOf('mine'), mtime: 3 });
        await pushSavesForSession('p1', ['tr2']);
        const mine = await listed('mine', 3);
        expect(vi.mocked(putCloudFile).mock.calls.map(([, hash]) => hash)).toEqual([mine.hash]);
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , request]) => request)).toEqual([
            { baseRev: 5, files: { [OLD]: newer, [OTHER]: await listed('other', 2), [NEW]: mine } },
        ]);

        // Saved over by the player, it is whole again.
        device.files = [...device.files.filter((file) => file.path !== OLD), { path: OLD, bytes: bytesOf('played on'), mtime: 4 }];
        await pushSavesForSession('p1', ['tr2']);
        expect(vi.mocked(putCloudSaves).mock.lastCall?.[3].files[OLD]).toEqual(await listed('played on', 4));
    });

    describe('and does not come before the sync breaks off, though this device then sends one', () => {
        const HOUR = 3_600_000;
        const cloud = (rev: number, files: Record<string, unknown>) =>
            vi.mocked(fetchCloudIndex).mockResolvedValue({ account: { provider: 'steam', id: '1' }, profiles: [{ id: 'p1', saves: { tr2: { rev, updatedAt: 'x', files } } }], removedProfiles: {} } as never);
        const breaks: [string, () => Promise<never>][] = [
            ['the line drops', async () => { throw new CloudUnreachableError('The server is out of reach.'); }],
            ['the line drops in the middle of a save', async () => { throw new TypeError('network error'); }],
            ['the server stumbles', async () => { throw new CloudError(500, 'failed', 'The server answered 500.'); }],
            ['it takes too long', () => new Promise(() => {})],
        ];
        /** Until the line is back. */
        let broken: (() => Promise<never>) | null;
        let theirs: Record<string, CloudFile>;

        // This device's clock is an hour ahead.
        beforeEach(async () => {
            theirs = { [OLD]: await listed('newer', 2), [OTHER]: await listed('other', 2) };
            device.files = [{ path: OLD, bytes: bytesOf('old'), mtime: HOUR + 1 }, { path: NEW, bytes: bytesOf('mine'), mtime: HOUR + 3 }];
            vi.mocked(fetchCloudFile).mockImplementation((_kind, hash, signal) => new Promise((resolve, reject) => {
                if (signal?.aborted) reject(signal.reason);
                signal?.addEventListener('abort', () => reject(signal.reason));
                (broken === null ? Promise.resolve().then(() => sent.get(hash)!()) : broken()).then(resolve, reject);
            }));
            vi.mocked(putCloudSaves).mockImplementation(async (_kind, _id, _mod, { baseRev, files }) => ({ rev: baseRev + 1, updatedAt: 'y', files }));
        });

        const breakOff = async (how: () => Promise<never>) => {
            broken = how;
            expect(await pullSavesForSession('p1', 'tr2', undefined, 20)).toBe(true);
            await pushSavesForSession('p1', ['tr2']);
            expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , { files }]) => files)).toEqual([{ ...theirs, [NEW]: await listed('mine', HOUR + 3) }]);
            broken = null;
            vi.mocked(putCloudSaves).mockClear();
        };

        it.each(breaks)('(%s), the sent one stays deleted when another device deletes it', async (_, how) => {
            await breakOff(how);
            cloud(7, theirs);
            await pullSavesForSession('p1', 'tr2');
            expect(onDevice()).toEqual({ [OLD]: 'newer', [OTHER]: 'other' });
            expect(putCloudSaves).not.toHaveBeenCalled();
        });

        it.each(breaks)('(%s), the sent one gives way to what another device saves over it', async (_, how) => {
            await breakOff(how);
            const over = await listed('over', 4);
            sent.set(over.hash, () => bytesOf('over'));
            cloud(7, { ...theirs, [NEW]: over });
            await pullSavesForSession('p1', 'tr2');
            expect(onDevice()).toEqual({ [OLD]: 'newer', [OTHER]: 'other', [NEW]: 'over' });
            expect(putCloudSaves).not.toHaveBeenCalled();
        });

        it('(the line drops), the ones before it are kept, and the ones after it wait for the next sync', async () => {
            broken = null;
            sent.set(theirs[OTHER]!.hash, () => { throw new CloudUnreachableError('The server is out of reach.'); });
            cloud(5, { ...theirs, [NEXT]: await listed('next', 2) });
            await pullSavesForSession('p1', 'tr2');
            expect(onDevice()).toEqual({ [OLD]: 'newer', [NEW]: 'mine' });
            // Each further one would wait as long again.
            expect(fetchCloudFile).toHaveBeenCalledTimes(2);
        });

        it.each(breaks)('(%s), it is not taken for one deleted here', async (_, how) => {
            // Deleted here, and saved in again on the other device: that one is to come back.
            const before = device.bases.get('p1/tr2')!;
            device.bases.set('p1/tr2', { ...before, files: { ...before.files, [OTHER]: await listed('first', 1) } });
            await breakOff(how);
            device.files.push({ path: NEXT, bytes: bytesOf('next'), mtime: HOUR + 5 });
            await pushSavesForSession('p1', ['tr2']);
            const all = { ...theirs, [NEW]: await listed('mine', HOUR + 3), [NEXT]: await listed('next', HOUR + 5) };
            expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , request]) => request)).toEqual([{ baseRev: 6, files: all }]);
            cloud(7, all);
            await pullSavesForSession('p1', 'tr2');
            expect(onDevice()).toEqual({ [OLD]: 'newer', [OTHER]: 'other', [NEW]: 'mine', [NEXT]: 'next' });
            expect(putCloudSaves).toHaveBeenCalledTimes(1);
        });

        it.each(breaks)('(%s), one deleted on the other device does not come back', async (_, how) => {
            const before = device.bases.get('p1/tr2')!;
            const gone = await listed('gone', 1);
            device.files.push({ path: NEXT, bytes: bytesOf('gone'), mtime: 1 });
            device.bases.set('p1/tr2', { ...before, files: { ...before.files, [NEXT]: gone } });
            await breakOff(how);
            cloud(6, { ...theirs, [NEW]: await listed('mine', HOUR + 3) });
            await pullSavesForSession('p1', 'tr2');
            expect(onDevice()).toEqual({ [OLD]: 'newer', [OTHER]: 'other', [NEW]: 'mine' });
            expect(putCloudSaves).not.toHaveBeenCalled();
        });
    });

    it('gives way to the one a game in another tab saves while it is on its way', async () => {
        vi.mocked(writeSaveFiles).mockImplementation(async (_root, _writes, _deletes, seen) => {
            expect(seen[OLD]?.mtime).toBe(1);
            device.files = [{ path: OLD, bytes: bytesOf('played on'), mtime: 4 }];
        });
        await pullSavesForSession('p1', 'tr2');
        await pushSavesForSession('p1', ['tr2']);
        expect(vi.mocked(putCloudSaves).mock.calls.map(([, , , { files }]) => files[OLD])).toEqual([await listed('played on', 4)]);
    });

    it('is not sent back as it was when a sync in another tab brings it in just now', async () => {
        const files = { [OLD]: await listed('newer', 2), [OTHER]: await listed('other', 2) };
        const before = device.files;
        read.mockImplementationOnce(async () => {
            // This one has read the saves; the other writes them, and then what it agreed on.
            device.files = [{ path: OLD, bytes: bytesOf('newer'), mtime: 2 }, { path: OTHER, bytes: bytesOf('other'), mtime: 2 }];
            device.bases.set('p1/tr2', { ...device.bases.get('p1/tr2')!, rev: 5, files });
            return before;
        });
        await pullSavesForSession('p1', 'tr2');
        expect(putCloudSaves).not.toHaveBeenCalled();
    });
});

describe('the newest saves of a title', () => {
    it('come from every profile that has any, the newest first, without one that did not arrive whole', async () => {
        const bytes = (n: number) => new Uint8Array([n]);
        const file = async (n: number, mtime = n) => ({ hash: await sha256Hex(bytes(n)), size: 1, mtime });
        const files = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => file(n)));
        const damaged = { ...files[5]!, hash: 'b'.repeat(64) };
        const profile = (title: string, kept: CloudFile[]) => ({ title, saves: { [title]: { rev: 1, updatedAt: '', files: Object.fromEntries(kept.map((entry, i) => [`saves/${i}`, entry])) } } });
        vi.mocked(fetchCloudIndex).mockResolvedValue({
            profiles: [profile('level', files.slice(0, 5)), profile('level', [damaged]), profile('level', []), profile('other', [files[0]!])],
        } as never);
        vi.mocked(fetchCloudFile).mockImplementation(async (_kind, hash) => bytes(files.findIndex((entry) => entry.hash === hash) + 1));
        expect(await newestCloudSaves('level')).toEqual([[5, 4, 3, 2].map(bytes), []]);
        expect(await newestCloudSaves('none')).toEqual([]);
    });
});
