import { beforeEach, expect, it, vi } from 'vitest';
import type { ProfileRecord } from '../profiles/types';
import { sha256Hex, type SaveFileData } from './idbfs';
import { areSavesInCloud } from './sync';
import type { CloudSavesBase } from './types';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));

const ACCOUNT = 'steam:1';
const PATH = 'saves/tr2/save_tr2_00.dat';
const device = { files: [] as SaveFileData[], base: undefined as CloudSavesBase | undefined };
vi.mock('../lib/db', () => ({ getDb: async () => ({ get: async () => device.base }) }));
vi.mock('./idbfs', async (original) => ({ ...(await original<typeof import('./idbfs')>()), readSaveFiles: async () => device.files }));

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
