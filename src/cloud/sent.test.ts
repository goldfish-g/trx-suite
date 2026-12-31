import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileRecord } from '../profiles/types';
import { sha256Hex, type SaveFileData } from './idbfs';
import type { CloudIndex } from '../../shared/cloud.ts';
import { deleteProfile } from '../profiles/store';
import { areSavesInCloud, forgetLeaving } from './sync';
import type { CloudSavesBase } from './types';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const ACCOUNT = 'steam:1';
const PATH = 'saves/tr2/save_tr2_00.dat';
const device = { files: [] as SaveFileData[], base: undefined as CloudSavesBase | undefined };
vi.mock('../lib/db', () => ({ getDb: async () => ({ get: async () => device.base }) }));
vi.mock('./idbfs', async (original) => ({ ...(await original<typeof import('./idbfs')>()), readSaveFiles: async () => device.files }));

const kept = { profiles: [] as ProfileRecord[], games: [] as string[] };
vi.mock('../profiles/store', async (original) => ({
    ...(await original<typeof import('../profiles/store')>()),
    listProfiles: async () => kept.profiles,
    getProfile: async (id: string) => kept.profiles.find((entry) => entry.id === id),
    deleteProfile: vi.fn(),
}));
vi.mock('../gamedata/store', async (original) => ({ ...(await original<typeof import('../gamedata/store')>()), listGameData: async () => kept.games.map((id) => ({ id })) }));

const save = (text: string): SaveFileData => ({ path: PATH, bytes: new TextEncoder().encode(text), mtime: 1 });
const profile = (cloud?: ProfileRecord['cloud']) => ({ id: 'p1', storageMods: ['tr2'], cloud }) as ProfileRecord;

beforeEach(async () => {
    const file = { hash: await sha256Hex(save('sent').bytes), size: 4, mtime: 1 };
    device.base = { key: 'p1/tr2', profileId: 'p1', mod: 'tr2', account: ACCOUNT, rev: 1, files: { [PATH]: file } };
});

it.each([
    ['the save it was sent', [save('sent')], { account: ACCOUNT }, true],
    ['no save at all', [], { account: ACCOUNT }, true],
    ['a save made since', [save('played offline')], { account: ACCOUNT }, false],
    ['the save of a profile no cloud knows', [save('sent')], undefined, false],
    ["the save of another player's cloud", [save('sent')], { account: 'steam:2' }, false],
])('tells whether the cloud has %s', async (_, files, cloud, sent) => {
    device.files = files;
    expect(await areSavesInCloud(profile(cloud))).toBe(sent);
});

it('takes a save never agreed on for one the cloud has not got', async () => {
    device.files = [save('sent')];
    device.base = undefined;
    expect(await areSavesInCloud(profile({ account: ACCOUNT }))).toBe(false);
});

it('takes a save the cloud has replaced since for one it has not got', async () => {
    device.files = [save('sent')];
    device.base!.missing = { [PATH]: { hash: await sha256Hex(save('made elsewhere').bytes), size: 14, mtime: 2 } };
    expect(await areSavesInCloud(profile({ account: ACCOUNT }))).toBe(false);
});

describe('a profile left behind by a level that was removed', () => {
    const leaving = () => ({ ...profile({ account: ACCOUNT }), gamedataId: 'level', leaving: true });
    const cloud = async (text: string) => {
        const file = { hash: await sha256Hex(save(text).bytes), size: 1, mtime: 1 };
        return { profiles: [{ id: 'p1', saves: { tr2: { rev: 2, updatedAt: '', files: { [PATH]: file } } } }] } as unknown as CloudIndex;
    };
    beforeEach(() => {
        vi.mocked(deleteProfile).mockClear();
        Object.assign(kept, { profiles: [leaving()], games: [] });
        device.files = [save('played offline')];
    });

    it('goes once the cloud has its saves', async () => {
        await forgetLeaving(await cloud('played offline'), ACCOUNT);
        expect(vi.mocked(deleteProfile).mock.calls).toEqual([['p1']]);
    });

    it.each([
        ['while the cloud has another save', 'an older save', () => {}],
        ['when the level is back', 'played offline', () => (kept.games = ['level'])],
        ['when it was not to go', 'played offline', () => (kept.profiles[0]!.leaving = undefined)],
        ["when it is another player's", 'played offline', () => (kept.profiles[0]!.cloud = { account: 'steam:2' })],
    ])('stays %s', async (_, there, change) => {
        change();
        await forgetLeaving(await cloud(there), ACCOUNT);
        expect(deleteProfile).not.toHaveBeenCalled();
    });

    it('stays when the cloud does not know it', async () => {
        await forgetLeaving({ profiles: [] } as unknown as CloudIndex, ACCOUNT);
        expect(deleteProfile).not.toHaveBeenCalled();
    });
});
