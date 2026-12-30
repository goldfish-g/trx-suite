import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ArchiveEntry } from '../lib/archive';
import { detectCustomLevel, detectGame, engineFromHeader, readModMeta } from './detect';
import { GAME_LEVELS } from './levels';

// The first bytes of real level files, read from the GOG releases.
const HEADERS = {
    1: [0x20, 0, 0, 0],
    2: [0x2d, 0, 0, 0],
    3: [0x38, 0, 0x18, 0xff],
    4: [0x54, 0x52, 0x34, 0],
} as const;

/** Files that only hold these bytes stand for the original's own levels. */
vi.mock('./originals', () => ({
    ORIGINAL_LEVELS: new Set([[0x20, 0, 0, 0], [0x2d, 0, 0, 0], [0x38, 0, 0x18, 0xff]].map((bytes) => createHash('sha1').update('blob 4\0').update(new Uint8Array(bytes)).digest('hex').slice(0, 16))),
}));

/** Files with a one behind these bytes stand for those made for TRX. */
vi.mock('../../shared/level/sounds', () => ({ isMadeForTRX: async (bytes: Uint8Array) => bytes[4] === 1 }));

function file(path: string, content: string | readonly number[] = 'x'): ArchiveEntry {
    const blob = new Blob([typeof content === 'string' ? content : new Uint8Array(content)]);
    return { path, size: blob.size, read: async () => blob };
}

function levels(mod: string, engine: keyof typeof HEADERS, count?: number): ArchiveEntry[] {
    return (GAME_LEVELS[mod] ?? [])
        .slice(0, count)
        .map((name) => file(`DATA/${name.toUpperCase()}`, HEADERS[engine]));
}

describe('engineFromHeader', () => {
    it('reads the engine from the version every level file starts with', () => {
        expect(engineFromHeader(new Uint8Array(HEADERS[1]))).toBe(1);
        expect(engineFromHeader(new Uint8Array(HEADERS[2]))).toBe(2);
        expect(engineFromHeader(new Uint8Array([0x38, 0, 0x08, 0xff]))).toBe(3);
        expect(engineFromHeader(new Uint8Array([0x34, 0, 0x18, 0xff]))).toBe(3);
        expect(engineFromHeader(new Uint8Array(HEADERS[4]))).toBe(4);
        expect(engineFromHeader(new Uint8Array([0x54, 0x52, 0x34, 0x63]))).toBe(4);
        expect(engineFromHeader(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
    });
});

describe('readModMeta', () => {
    it('reads the top-level keys of a gameflow, comments and all', () => {
        const meta = readModMeta(`{
            // A custom level for TR2. "engine": 9 in a comment means nothing.
            engine: 2,
            "extends": "tr2",
            'name': "The Lost Valley",
            "levels": [{"name": "Not this one", "path": "valley.tr2"}],
        }`);
        expect(meta).toEqual({ engine: 2, extendsMod: 'tr2', name: 'The Lost Valley' });
    });
});

describe('detectGame', () => {
    it('knows a TombEngine game by its game flow, whatever levels it holds', async () => {
        const files = [file('My Game/Scripts/Gameflow.lua'), file('My Game/Data/a.ten'), file('My Game/extras/old.tr4', HEADERS[4])];
        expect(await detectGame(files)).toEqual({ kind: 'ten' });
        // One script of that name alone is no game flow.
        expect((await detectGame([file('gameflow.lua'), ...levels('tr1', 1)])).kind).toBe('game');
    });

    it('says what a level file of a TombEngine game lacks', async () => {
        for (const files of [[file('Castle.ten')], [file('Levels/Castle.ten'), file('Levels/readme.txt')]]) {
            expect(await detectCustomLevel(files)).toMatchObject({ kind: 'unknown', reason: expect.stringMatching(/made with TombEngine.*Pick the whole game/) });
        }
        // Beside an old level it changes nothing.
        expect(await detectCustomLevel([file('Castle.ten'), file('MyLevel.phd', HEADERS[1])])).toMatchObject({ kind: 'level', engine: 1 });
    });

    it('recognises each game from its level files', async () => {
        for (const [mod, engine] of [
            ['tr1', 1],
            ['tr2', 2],
            ['tr3', 3],
            ['tr4', 4],
        ] as const) {
            const detection = await detectGame(levels(mod, engine));
            expect(detection).toMatchObject({ kind: 'game', game: { mod } });
        }
    });

    it('tells the expansions apart from their games', async () => {
        expect(await detectGame(levels('tr2-gm', 2))).toMatchObject({ kind: 'game', game: { mod: 'tr2-gm' } });
        expect(await detectGame(levels('tr3-la', 3))).toMatchObject({ kind: 'game', game: { mod: 'tr3-la' } });
        expect(await detectGame(levels('tr1-ub', 1))).toMatchObject({ kind: 'game', game: { mod: 'tr1-ub' } });
    });

    it('tells TR3 from TR2 by the files themselves, whatever they are called', async () => {
        const named = [file('DATA/WALL.TR2', HEADERS[3]), ...levels('tr3', 3, 10)];
        expect(await detectGame(named)).toMatchObject({ kind: 'game', game: { mod: 'tr3' } });
    });

    it('prefers the whole game when it holds the demo or an expansion as well', async () => {
        const tr1 = levels('tr1', 1);
        expect(await detectGame(tr1)).toMatchObject({ kind: 'game', game: { mod: 'tr1' } });
        // The GOG release lacks one of the levels the gameflow names.
        expect(await detectGame(tr1.slice(1))).toMatchObject({ kind: 'game', game: { mod: 'tr1' } });
        expect(await detectGame(levels('tr1-demo-pc', 1))).toMatchObject({
            kind: 'game',
            game: { mod: 'tr1-demo-pc' },
        });
    });

    it('counts the levels that are missing', async () => {
        const detection = await detectGame(levels('tr2', 2, 15));
        expect(detection).toMatchObject({ kind: 'game', game: { mod: 'tr2' }, found: 15 });
    });

    it('takes a custom level as its gameflow describes it', async () => {
        const detection = await detectGame([
            file('Valley/gameflow.json5', '{ "engine": 3, "extends": "tr3", "name": "The Valley" }'),
            file('Valley/levels/valley.tr2', HEADERS[3]),
        ]);
        expect(detection).toEqual({
            kind: 'custom',
            engine: 3,
            name: 'The Valley',
            extendsMod: 'tr3',
            root: 'Valley/',
        });
    });

    it('takes level files of no game as levels of their own', async () => {
        const detection = await detectGame([file('MyLevel.tr2', HEADERS[2]), file('notes.txt')]);
        expect(detection).toEqual({ kind: 'level', engine: 2, levels: ['MyLevel.tr2'], asTheyAre: [] });
    });

    it('says which of them the converter has nothing to do for', async () => {
        const files = [file('a/one.phd', HEADERS[1]), file('a/new.phd', [...HEADERS[1], 1]), file('a/TITLE.PHD', HEADERS[1])];
        expect(await detectGame(files)).toEqual({
            kind: 'level',
            engine: 1,
            levels: ['a/new.phd', 'a/one.phd', 'a/TITLE.PHD'],
            asTheyAre: ['a/new.phd', 'a/TITLE.PHD'],
        });
        expect(await detectGame([file('a/joby.tr4', HEADERS[4])])).toMatchObject({ asTheyAre: ['a/joby.tr4'] });
    });

    it('sends levels for the original games and older engines to the converter', async () => {
        const classic = await detectGame([
            file('data/tombpc.dat', 'script'),
            file('data/one_night.tr2', HEADERS[2]),
            file('data/title.tr2', HEADERS[2]),
        ]);
        expect(classic).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/TOMBPC/) });

        const legacy = await detectGame([
            file('Pack/cfg/TR1X_gameflow.json5', '{ "levels": [] }'),
            file('Pack/cfg/tr1/gameflow.json5', '{ "levels": [] }'),
            file('Pack/data/domain.phd', HEADERS[1]),
        ]);
        expect(legacy).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/older engines/) });

        // TR2X before its first release, and an abandoned TR3 project.
        for (const name of ['Tomb2Main', 'Tomb3Main']) {
            const kin = await detectGame([file(`Pack/cfg/${name}_gameflow.json5`, '{ "levels": [] }'), file('Pack/data/dig.tr2', HEADERS[2])]);
            expect(kin, name).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/before TRX/) });
        }

        const outside = await detectGame([
            file('Pack/games/tr2-custom/gameflow.json5', '{ "engine": 2 }'),
            file('Pack/data/level.tr2', HEADERS[2]),
        ]);
        expect(outside).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/outside/) });
    });

    it('does not take a custom level for a game by its title level', async () => {
        const detection = await detectGame([
            file('Pack/cfg/TR1X_gameflow.json5', '{}'),
            file('Pack/data/title.phd', HEADERS[1]),
            file('Pack/data/manor.phd', HEADERS[1]),
            file('Pack/data/lost_domain.phd', HEADERS[1]),
        ]);
        expect(detection).toMatchObject({ kind: 'convert' });
    });

    it('takes the official games for what they are, script and all', async () => {
        const gog = [file('app/data/TOMBPC.DAT', 'script'), ...levels('tr2', 2)];
        expect(await detectGame(gog)).toMatchObject({ kind: 'game', game: { mod: 'tr2' } });
    });

    it('takes what the converter makes as a custom level', async () => {
        const detection = await detectGame([
            file('games/one-night/gameflow.json5', '{ "engine": 2, "extends": "tr2", "name": "One Night" }'),
            file('games/one-night/levels/one_night.tr2', HEADERS[2]),
            file('games/one-night/main.sfx', 'sfx'),
            // The converter keeps the script it converted from.
            file('games/one-night/tombpc.dat', 'script'),
        ]);
        expect(detection).toMatchObject({ kind: 'custom', engine: 2, name: 'One Night', root: 'games/one-night/' });
    });

    it('offers the level behind the title last, whatever the case of its name', async () => {
        const levels = ['data/level2.phd', 'data/TITLE.PHD', 'data/LEVEL1.PHD'];
        expect(await detectGame(levels.map((path) => file(path, HEADERS[1])))).toMatchObject({
            kind: 'level',
            levels: ['data/LEVEL1.PHD', 'data/level2.phd', 'data/TITLE.PHD'],
        });
    });

    it('takes level files that come with a program for a game to convert', async () => {
        // Tomb Raider I has its script built into the program.
        const game = [file('Pack/DATA/LEVEL1.PHD', HEADERS[1]), file('Pack/DATA/TITLE.PHD', HEADERS[1]), file('Pack/tombati.exe')];
        expect(await detectGame(game)).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/program/) });
        // TRX has no levels for the fourth game to convert to, and without a level it is no game.
        expect(await detectGame([file('Pack/joby.tr4', HEADERS[4]), file('Pack/tomb4.exe')])).toMatchObject({ kind: 'level', engine: 4 });
        expect(await detectGame([file('Pack/setup.exe')])).toMatchObject({ kind: 'unknown' });
    });

    it('explains what it cannot read', async () => {
        expect(await detectGame([file('readme.txt')])).toMatchObject({ kind: 'unknown' });
        expect(await detectGame([file('fake.tr2', 'not a level')])).toMatchObject({ kind: 'unknown' });
        // A gameflow that names no engine comes from an older engine.
        expect(await detectGame([file('mod/gameflow.json5', '{ "name": "No engine" }')])).toMatchObject({
            kind: 'convert',
        });
    });
});

describe('detectCustomLevel', () => {
    const own = (path: string) => file(path, 'a level a builder made');

    it('takes levels with the names of a game for a custom level', async () => {
        for (const [mod, engine] of [['tr1', 1], ['tr2-gm', 2], ['tr3', 3]] as const) {
            // One level of the builder's is enough: the others may be what the game still shipped with.
            const [first, ...others] = levels(mod, engine);
            const detection = await detectCustomLevel([...others, own(first!.path)]);
            expect(detection, mod).toMatchObject({ kind: 'convert', reason: expect.stringMatching(/named like/) });
        }
        // A whole TRX with the level in the place of the game's.
        const trx = [file('games/tr3/gameflow.json5', '{ "engine": 3 }'), own('games/tr3/levels/jungle.tr2'), file('TRX.exe')];
        expect(await detectCustomLevel(trx)).toMatchObject({ kind: 'convert' });
    });

    it('still says when the files are the game itself', async () => {
        expect(await detectCustomLevel([file('tomb3.exe'), ...levels('tr3', 3)])).toMatchObject({ kind: 'game', game: { mod: 'tr3' } });
        expect(await detectCustomLevel(levels('tr4', 4))).toMatchObject({ kind: 'game', game: { mod: 'tr4' } });
    });

    it('leaves a TombEngine game to its converter, with its program and classic levels beside it', async () => {
        const files = [file('My Game/TombEngine.exe'), file('My Game/Scripts/Gameflow.lua'), file('My Game/Data/a.ten'), own('My Game/DATA/LEVEL1.PHD'), ...levels('tr1', 1)];
        expect(await detectCustomLevel(files)).toEqual({ kind: 'ten' });
    });

    it('leaves level files that come alone as they are', async () => {
        expect(await detectCustomLevel([own('MyLevel.phd')])).toMatchObject({ kind: 'unknown' });
        expect(await detectCustomLevel([file('MyLevel.phd', HEADERS[1]), file('readme.txt')])).toMatchObject({ kind: 'level', engine: 1 });
    });
});
