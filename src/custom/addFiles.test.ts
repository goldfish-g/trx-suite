import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudLevel } from '../../shared/cloud.ts';
import { newestCloudSaves } from '../cloud/sync';
import { importGameData, importTenGame } from '../gamedata/imports';
import { listGameData } from '../gamedata/store';
import type { GameDataRecord } from '../gamedata/types';
import type { Detection } from '../games/detect';
import type { PickedFiles } from '../menu/actions';
import { addLevelFromFiles, matchCloudLevel } from './actions';
import { areSavesOf } from './saveMatch';

const cloud = vi.hoisted(() => ({ index: null as { levels: unknown[] } | null }));
vi.mock('../cloud/sync', () => ({ newestCloudSaves: vi.fn(), useCloud: { getState: () => cloud } }));
vi.mock('../gamedata/imports', () => ({ importGameData: vi.fn(async (meta: unknown) => meta), importTenGame: vi.fn(async (meta: unknown) => meta) }));
vi.mock('../gamedata/store', () => ({ listGameData: vi.fn(async () => []) }));
vi.mock('../menu/actions', () => ({}));
vi.mock('../profiles/store', () => ({}));
vi.mock('./saveMatch', () => ({ areSavesOf: vi.fn() }));

const converts: Detection = { kind: 'convert', reason: '' };
const picked = (name: string, detection: Detection = converts, files = ['DATA/LEVEL1.PHD', 'TOMB.EXE']): PickedFiles => ({
    name,
    detection,
    entries: files.map((path) => ({ path, size: 4, read: async () => new Blob([new Uint8Array([0x20, 0, 0, 0])]) })),
});
/** As the app of before took an old archive with its program: for its level file alone. */
const lone: CloudLevel = {
    mod: 'custom-level1',
    name: 'level1',
    engine: 1,
    layout: 'level',
    startLevel: 'custom-levels/custom-level1/level1.phd',
    source: { kind: 'upload', name: '2235.zip' },
    addedAt: '',
    updatedAt: '',
};
const whole: CloudLevel = { ...lone, mod: 'custom-2235', name: '2235', layout: 'custom', startLevel: undefined };
/** The level file alone, as it is added now. */
const converted: CloudLevel = { ...lone, layout: 'custom', startLevel: 'games/custom-level1/levels/level1.phd', source: { kind: 'upload', name: 'LEVEL1.PHD' } };
const added = () => vi.mocked(importGameData).mock.lastCall![0];

beforeEach(() => {
    vi.clearAllMocks();
    cloud.index = { levels: [lone] };
    vi.mocked(newestCloudSaves).mockResolvedValue([[new Uint8Array(1)]]);
    vi.mocked(listGameData).mockResolvedValue([]);
});

describe('files picked for a level that only the cloud has', () => {
    it('are that level when its saves were made in it, and come back in its place', async () => {
        vi.mocked(areSavesOf).mockResolvedValue(true);
        const files = picked('2235.zip');
        expect(await matchCloudLevel(files, lone)).toBe('same');
        expect(vi.mocked(areSavesOf).mock.lastCall![2]).toBe('DATA/LEVEL1.PHD');
        await addLevelFromFiles(files, undefined, { level: lone, match: 'same' });
        expect(added()).toEqual({
            name: 'level1',
            mod: 'custom-level1',
            engine: 1,
            layout: 'level',
            startLevel: 'custom-levels/custom-level1/level1.phd',
            source: { kind: 'upload', name: '2235.zip' },
        });
    });

    it('stay a level of their own when it is another one, whatever their name', async () => {
        vi.mocked(areSavesOf).mockResolvedValue(false);
        const archive = picked('2235.zip');
        expect(await matchCloudLevel(archive, lone)).toBe('other');
        await addLevelFromFiles(archive, undefined, { level: lone, match: 'other' });
        expect(added()).toMatchObject({ mod: 'custom-2235', layout: 'custom', convert: true });

        const file = picked('Level1.phd', { kind: 'level', engine: 1, levels: ['Level1.phd'], asTheyAre: [] }, ['Level1.phd']);
        expect(await matchCloudLevel(file, lone)).toBe('other');
        await addLevelFromFiles(file, 'Level1.phd', { level: lone, match: 'other' });
        expect(added()).toMatchObject({ mod: 'custom-level1-2', layout: 'custom', startLevel: 'games/custom-level1-2/levels/level1.phd' });
        expect(await matchCloudLevel(picked('2235.zip', converts, ['DATA/LEVEL2.PHD']), lone)).toBe('other');
    });

    it('go by their name when there are no saves to tell by, and wait when those cannot be read', async () => {
        vi.mocked(newestCloudSaves).mockResolvedValue([]);
        cloud.index = { levels: [converted] };
        // Its name in capitals tells nothing, so it is the level of that name.
        expect(await matchCloudLevel(picked('Level1.phd', { kind: 'level', engine: 1, levels: ['Level1.phd'], asTheyAre: [] }, ['Level1.phd']), converted)).toBe('name');
        cloud.index = { levels: [lone] };
        expect(await matchCloudLevel(picked('2235.zip'), lone)).toBe('same');
        expect(await matchCloudLevel(picked('2236.zip'), lone)).toBe('other');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(newestCloudSaves).mockRejectedValue(new Error('no answer'));
        await expect(matchCloudLevel(picked('2235.zip'), lone)).rejects.toThrow(/Try again when you are online/);
        expect(areSavesOf).not.toHaveBeenCalled();
    });

    it('go by their name when they are converted', async () => {
        cloud.index = { levels: [whole] };
        expect(await matchCloudLevel(picked('2235.zip'), whole)).toBe('name');
        expect(await matchCloudLevel(picked('2236.zip'), whole)).toBe('other');
        expect(newestCloudSaves).not.toHaveBeenCalled();
        await addLevelFromFiles(picked('2235.zip'), undefined, { level: whole, match: 'name' });
        expect(added()).toMatchObject({ mod: 'custom-2235', layout: 'custom' });
    });

    it('are told by their saves when they are a level file that was converted, and are converted again', async () => {
        cloud.index = { levels: [converted] };
        vi.mocked(areSavesOf).mockResolvedValue(true);
        const file = picked('LEVEL1.PHD', { kind: 'level', engine: 1, levels: ['LEVEL1.PHD'], asTheyAre: [] }, ['LEVEL1.PHD']);
        expect(await matchCloudLevel(file, converted)).toBe('same');
        await addLevelFromFiles(file, undefined, { level: converted, match: 'same' });
        expect(added()).toEqual({
            name: 'level1',
            mod: 'custom-level1',
            engine: 1,
            layout: 'custom',
            startLevel: 'games/custom-level1/levels/level1.phd',
            convert: true,
            source: { kind: 'upload', name: 'LEVEL1.PHD' },
        });
        // Another builder's level of that name gets none of its saves.
        vi.mocked(areSavesOf).mockResolvedValue(false);
        expect(await matchCloudLevel(file, converted)).toBe('other');
        await addLevelFromFiles(file, undefined, { level: converted, match: 'other' });
        expect(added()).toMatchObject({ mod: 'custom-level1-2', startLevel: 'games/custom-level1-2/levels/level1.phd' });
    });
});

describe('a level file on its own', () => {
    const one = (path: string, engine: 1 | 2 | 3 | 4 = 1, asTheyAre: string[] = []) =>
        picked(path, { kind: 'level', engine, levels: [path], asTheyAre }, [path]);
    const given = () => (vi.mocked(importGameData).mock.lastCall![1] as { entries: { path: string }[] }).entries.map(({ path }) => path);
    beforeEach(() => {
        cloud.index = null;
    });

    it.each([
        ['LEVEL1.PHD', 1],
        ['Wall.TR2', 2],
        ['jungle.tr2', 3],
    ] as const)('is converted as an archive with it is: %s', async (path, engine) => {
        await addLevelFromFiles(one(path, engine));
        const name = path.toLowerCase();
        const mod = `custom-${name.slice(0, -4)}`;
        expect(added()).toMatchObject({ mod, engine, layout: 'custom', convert: true, startLevel: `games/${mod}/levels/${name}` });
    });

    it('plays as it is when the converter has nothing to do for it', async () => {
        await addLevelFromFiles(one('settomb.tr4', 4, ['settomb.tr4']));
        expect(added()).toEqual({
            name: 'settomb',
            mod: 'custom-settomb',
            engine: 4,
            layout: 'level',
            startLevel: 'custom-levels/custom-settomb/settomb.tr4',
            source: { kind: 'upload', name: 'settomb.tr4' },
        });
        await addLevelFromFiles(one('TITLE.PHD', 1, ['TITLE.PHD']));
        expect(added()).toMatchObject({ layout: 'level', startLevel: 'custom-levels/custom-title/title.phd' });
        // Inside a folder or an archive too: it is laid down without the folders it came in.
        await addLevelFromFiles(one('My Level/DATA/settomb.tr4', 4, ['My Level/DATA/settomb.tr4']));
        expect(added()).toMatchObject({ mod: 'custom-settomb', startLevel: 'custom-levels/custom-settomb/settomb.tr4' });
    });

    it('takes what lies beside it along, and of the other levels only the title’s', async () => {
        const levels = ['a/LEVEL1.PHD', 'a/LEVEL2.PHD', 'a/TITLE.PHD'];
        const files = picked('two', { kind: 'level', engine: 1, levels, asTheyAre: ['a/TITLE.PHD'] }, [...levels, 'a/music/track05.ogg']);
        await addLevelFromFiles(files, 'a/LEVEL2.PHD');
        expect(added()).toMatchObject({ name: 'level2', startLevel: 'games/custom-level2/levels/level2.phd' });
        expect(given()).toEqual(['a/LEVEL2.PHD', 'a/TITLE.PHD', 'a/music/track05.ogg']);
    });

    it('shares no place with a level of its name that its saves would not fit', async () => {
        cloud.index = { levels: [lone] };
        await addLevelFromFiles(one('level1.phd'));
        expect(added()).toMatchObject({ mod: 'custom-level1-2' });
        cloud.index = { levels: [{ ...whole, mod: 'custom-level1' }] };
        await addLevelFromFiles(one('level1.phd'));
        expect(added()).toMatchObject({ mod: 'custom-level1-2' });
        // One of another game.
        cloud.index = { levels: [converted] };
        await addLevelFromFiles(one('level1.tr2', 2));
        expect(added()).toMatchObject({ mod: 'custom-level1-2' });
        await addLevelFromFiles(one('LEVEL1.PHD'));
        expect(added()).toMatchObject({ mod: 'custom-level1' });
    });
});

describe('a level from files', () => {
    it('does not share a place with a lone level file of its name', async () => {
        await addLevelFromFiles(picked('level1.zip'));
        expect(added()).toMatchObject({ name: 'level1', mod: 'custom-level1-2', layout: 'custom' });
        // The same one again, on another device, meets its saves there.
        cloud.index = { levels: [lone, { ...whole, mod: 'custom-level1-2', name: 'level1' }] };
        await addLevelFromFiles(picked('level1.zip'));
        expect(added()).toMatchObject({ mod: 'custom-level1-2' });
    });

    it('does not either when only this device has that one', async () => {
        cloud.index = null;
        vi.mocked(listGameData).mockResolvedValue([{ mod: 'custom-level1', layout: 'custom' } as GameDataRecord]);
        await addLevelFromFiles(picked('level1.zip'));
        expect(added()).toMatchObject({ mod: 'custom-level1' });
        await addLevelFromFiles(picked('Level1.phd', { kind: 'level', engine: 1, levels: ['Level1.phd'], asTheyAre: [] }, ['Level1.phd']));
        expect(added()).toMatchObject({ mod: 'custom-level1-2', layout: 'custom', startLevel: 'games/custom-level1-2/levels/level1.phd' });
    });
});

describe('a game made with TombEngine from files', () => {
    const ten: Detection = { kind: 'ten' };
    const adventure: CloudLevel = { mod: 'custom-adventure', name: 'Adventure', engineKind: 'ten', layout: 'custom', source: { kind: 'upload', name: 'Adventure.zip' }, addedAt: '', updatedAt: '' };
    const level: CloudLevel = { ...whole, mod: 'custom-adventure', name: 'Adventure' };

    it('comes back to its saves in the cloud by its name', async () => {
        cloud.index = { levels: [adventure] };
        const files = picked('Adventure.zip', ten, ['Scripts/Gameflow.lua', 'TombEngine.exe']);
        expect(await matchCloudLevel(files, adventure)).toBe('name');
        expect(await matchCloudLevel(picked('Another.zip', ten), adventure)).toBe('other');
        await addLevelFromFiles(files, undefined, { level: adventure, match: 'name' });
        expect(vi.mocked(importTenGame).mock.lastCall![0]).toMatchObject({ name: 'Adventure', mod: 'custom-adventure' });
        expect(importGameData).not.toHaveBeenCalled();
    });

    it('and a level for TRX of the same name are never taken for each other', async () => {
        expect(await matchCloudLevel(picked('Adventure.zip', ten), level)).toBe('other');
        expect(await matchCloudLevel(picked('Adventure.zip'), adventure)).toBe('other');
        // Nor is a level file on its own, whose saves are not even asked then.
        const file = picked('Adventure.phd', { kind: 'level', engine: 1, levels: ['Adventure.phd'], asTheyAre: [] }, ['Adventure.phd']);
        expect(await matchCloudLevel(file, adventure)).toBe('other');
        expect(await matchCloudLevel(picked('Adventure.zip', ten), { ...level, startLevel: 'games/custom-adventure/levels/adventure.phd' })).toBe('other');
        expect(newestCloudSaves).not.toHaveBeenCalled();
        // Each keeps the place its name gives it, or its saves would not find it.
        cloud.index = { levels: [adventure] };
        vi.mocked(listGameData).mockResolvedValue([{ mod: 'custom-adventure', layout: 'ten', engineKind: 'ten' } as GameDataRecord]);
        await addLevelFromFiles(picked('Adventure.zip'), undefined, { level: adventure, match: 'other' });
        expect(added()).toMatchObject({ mod: 'custom-adventure', layout: 'custom' });
        await addLevelFromFiles(file, undefined, { level: adventure, match: 'other' });
        expect(added()).toMatchObject({ mod: 'custom-adventure', layout: 'custom', startLevel: 'games/custom-adventure/levels/adventure.phd', convert: true });
        expect(importTenGame).not.toHaveBeenCalled();
    });
});
