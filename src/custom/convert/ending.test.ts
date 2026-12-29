// How a game ends whose list of levels goes on to one its author did not
// send: on a PC the program closes there, so the converted game does too.
import { describe, expect, it } from 'vitest';
import { closeAfterLastLevel, goesIntoTheOriginal } from '../../../converter/client/src/converter/ending.ts';
import { settleReferences, type BaseNeed } from '../../../converter/client/src/converter/references.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const mod = 'custom-1';
const encoder = new TextEncoder();
const text = (data: Uint8Array): string => new TextDecoder().decode(data);
const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

/** data\tombPC.dat with these levels, home first, each going on to the next. */
function script(levels: string[]): Uint8Array {
    const [START, COMPLETE, END] = [4, 6, 9];
    const block = (names: string[]): number[] => {
        const texts = names.map((name) => [...name].map((letter) => letter.charCodeAt(0)).concat(0));
        return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
    };
    const sequences = [s16(END), ...levels.map((_, i) => s16(START, i, COMPLETE, END))];
    return Uint8Array.from([
        ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(levels.length), ...zeros(58),
        ...block(levels), ...block([]), ...block([]), ...block([]), ...block(levels.map((name) => `data\\${name.toUpperCase()}`)), ...block([]),
        ...s16(...sequences.map((_, i) => sequences.slice(0, i).flat().length)), ...s16(sequences.flat().length), ...sequences.flat(),
    ]);
}

const PLAYED = [{ type: 'loop_game' }, { type: 'level_stats' }, { type: 'level_complete' }];
const level = (path: string, more: object = {}) => ({ path, sequence: PLAYED, ...more });
const home = level('assault.tr2', { type: 'gym', sequence: [{ type: 'loop_game' }] });
const program: MappedFile = { path: 'Game/Tomb2.exe', data: encoder.encode('MZ') };
const says = (words: string): MappedFile => ({ path: 'Game/Readme.txt', data: encoder.encode(words) });

/** The ending of a game with this list, these files of its own, and the script it was made from. */
function close(levels: object[], brings: string[], { upload = [program], dat, ways, own, cutscenes, settings }: { upload?: MappedFile[]; dat?: string[]; ways?: Record<string, number>; own?: string; cutscenes?: object[]; settings?: string } = {}) {
    const files: MappedFile[] = [
        { path: `games/${mod}/gameflow.json5`, data: encoder.encode(JSON.stringify({ title: { path: 'title.tr2' }, levels, cutscenes })) },
        ...brings.map((name) => ({ path: `games/${mod}/levels/${name}`, data: new Uint8Array([1]) })),
        ...(dat ? [{ path: `games/${mod}/tombpc.dat`, data: script(dat) }] : []),
        ...(settings ? [{ path: `games/${mod}/starting_settings.json5`, data: encoder.encode(settings) }] : []),
        ...(own ? [{ path: `games/${mod}/scripts/_game.lua`, data: encoder.encode(own) }] : []),
    ];
    const ending = closeAfterLastLevel(files, mod, 2, upload, '-- shipped\n', ways);
    const lua = files.find((file) => file.path === `games/${mod}/scripts/_game.lua`);
    return { ...ending, files, lua: lua && text(lua.data) };
}

describe('a game whose list goes on to a level its author did not send', () => {
    it('closes after the last level there is', () => {
        const { last, lua, notes } = close([home, level('one.tr2'), level('Two.tr2'), level('opera.tr2'), level('rig.tr2')], ['one.tr2', 'two.tr2']);
        expect(last).toBe(2);
        expect(lua).toMatch(/^-- shipped\ndo\n/);
        expect(lua).toContain('level.key == "two" and level.is_completed');
        expect(lua).toContain('trx.game.exit_game()');
        // A scene behind the level is the current level by then.
        expect(lua).toMatch(/LevelType\.CUTSCENE then\s+level = played\s+end/);
        expect(notes).toHaveLength(1);
        // Behind a game script of its own, and where the missing level is no level of the original.
        expect(close([level('one.tr2'), level('later.tr2')], ['one.tr2'], { own: '-- its own' }).lua).toMatch(/^-- its own\ndo\n/);
    });

    it('goes by the script of a game made for the original program, as its list has only what is there', () => {
        const dat = ['assault.tr2', 'one.tr2', 'two.tr2', 'opera.tr2'];
        expect(close([level('one.tr2'), level('two.tr2')], ['one.tr2', 'two.tr2'], { dat }).last).toBe(1);
        expect(close([level('one.tr2'), level('two.tr2')], ['one.tr2', 'two.tr2'], { dat: dat.slice(0, 3) }).last).toBeNull();
        // The menu's own level is none to play.
        expect(close([level('one.tr2')], ['one.tr2', 'title.tr2'], { dat: ['assault.tr2', 'one.tr2', 'title.tr2'] }).last).toBe(0);
    });

    it('closes a list with a second copy of its levels after the first, which went to the title', () => {
        // "New Game" goes to the later number; the converter lets the first copy end the game.
        const flow = [level('one.tr2', { sequence: [{ type: 'loop_game' }, { type: 'level_stats' }, { type: 'exit_to_title' }] }), level('one.tr2')];
        const out = close(flow, ['one.tr2'], { dat: ['assault.tr2', 'one.tr2', 'opera.tr2'] });
        expect(out.last).toBe(0);
        expect(JSON.parse(text(out.files[0].data)).levels.map((entry: { sequence: object[] }) => entry.sequence)).toEqual([PLAYED, PLAYED]);
        expect(close(flow, ['one.tr2'], { dat: ['assault.tr2', 'one.tr2'] }).last).toBeNull();
    });

    it('leaves a game alone that ends by itself, or has a level of its own behind the missing one', () => {
        expect(close([home, level('one.tr2')], ['one.tr2']).last).toBeNull();
        expect(close([level('one.tr2', { sequence: [{ type: 'loop_game' }, { type: 'exit_to_title' }] }), level('opera.tr2')], ['one.tr2']).last).toBeNull();
        expect(close([level('one.tr2'), level('opera.tr2'), level('two.tr2')], ['one.tr2', 'two.tr2'])).toMatchObject({ last: null, lua: undefined });
        expect(close([level('one.tr2'), { type: 'current', path: 'current.tr2' }], ['one.tr2']).last).toBeNull();
        // The last one leads back to the first.
        expect(close([level('one.tr2'), level('two.tr2'), level('opera.tr2')], ['one.tr2', 'two.tr2'], { ways: { two: 0 } }).last).toBeNull();
    });

    it('closes after the level that ends with a scene its author did not send, where the game was made for TRX', () => {
        // On a PC the program stops there, so nobody comes to the level behind it.
        const [, stats, complete] = PLAYED;
        const flow = [level('one.tr2'), level('two.tr2', { sequence: [PLAYED[0], { type: 'play_cutscene', cutscene_id: 0 }, stats, complete] }), level('three.tr2'), level('opera.tr2')];
        const brings = ['one.tr2', 'two.tr2', 'three.tr2'];
        const out = close(flow, brings, { cutscenes: [{ path: 'cut1.tr2' }] });
        expect(out.last).toBe(1);
        expect(out.notes[0]).toContain('two.tr2');
        // A save made in the level behind it, before this rule, ends after that one.
        expect(out.lua).toContain('(level.key == "two" or level.key == "three") and level.is_completed');
        expect(JSON.parse(text(out.files[0].data)).levels[1].sequence).toEqual(PLAYED);
        // It has the scene, plays none, or is put into the original.
        expect(close(flow, [...brings, 'cut1.tr2'], { cutscenes: [{ path: 'cut1.tr2' }] }).last).toBe(2);
        expect(close(flow, brings, { cutscenes: [{ path: 'cut1.tr2' }], settings: '{\n  "enable_cutscenes": false\n}' }).last).toBe(2);
        expect(close(flow, brings, { cutscenes: [{ path: 'cut1.tr2' }], upload: [] }).last).toBeNull();
    });

    it('goes on where the files are put into the original, which has the next level', () => {
        const levels = [level('one.tr2'), level('opera.tr2')];
        const into = says('HOW TO INSTALL\r\nThen copy the files "one.tr2" and "tombpc.dat" in the Data folder.');
        expect(close(levels, ['one.tr2'], { upload: [] }).last).toBeNull();
        expect(close(levels, ['one.tr2'], { upload: [program, into] }).last).toBeNull();
        expect(close([level('one.tr2'), level('later.tr2')], ['one.tr2'], { upload: [program, into] }).last).toBe(0);
    });

    it('keeps the levels behind it for saves made there, without their films', () => {
        const flow = [level('one.tr2', { sequence: [{ type: 'play_fmv', fmv_id: 0 }, ...PLAYED] }), level('opera.tr2')];
        const { files, last } = close(flow, ['one.tr2']);
        const settled = JSON.parse(text(files[0].data));
        settled.fmvs = [{ path: 'ancient.rpl' }];
        files[0].data = encoder.encode(JSON.stringify(settled));
        const needs: BaseNeed[] = [];
        settleReferences(files, mod, 2, { fetchBase: true, needs, last });
        expect(needs.map((need) => need.to)).toContain('levels/opera.tr2');
        expect(needs.filter((need) => need.kind === 'fmv')).toEqual([]);
    });
});

describe('an old Tomb Raider I game, whose program has the list built in', () => {
    const LIST = ['level1', 'level2', 'level3a', 'level3b', 'level4', 'level5', 'level6', 'level7a', 'level7b', 'level8a', 'level8b', 'level8c', 'level10a', 'level10b', 'level10c'];
    const ADD_ON = ['egypt', 'cat', 'end', 'end2'];
    /** A program that names these levels. The one for Windows has them the other way round. */
    const names = (path: string, list: string[]): MappedFile => ({ path, data: encoder.encode(`MZ${list.map((name) => `data\\${name}.phd`).join('\0')}\0`) });
    const first = names('TOMBATI.EXE', [...LIST].reverse());
    const addOn = names('tombub.exe', ADD_ON);
    /** What becomes of an archive with these levels, title.phd and these programs. */
    function end(brings: string[], { programs = [first], more = [], title = 'TITLE.PHD' }: { programs?: MappedFile[]; more?: string[]; title?: string } = {}) {
        const home = level('gym.phd', { type: 'gym' });
        const levels = [...LIST, ...ADD_ON].filter((name) => brings.includes(name)).map((name) => level(`${name}.phd`));
        const files: MappedFile[] = [
            { path: `games/${mod}/gameflow.json5`, data: encoder.encode(JSON.stringify({ title: { path: 'title.phd' }, levels: [...(brings.includes('gym') ? [home] : []), ...levels] })) },
            ...[...brings, 'title'].map((name) => ({ path: `games/${mod}/levels/${name}.phd`, data: new Uint8Array([1]) })),
        ];
        const upload = [...programs, ...brings.map((name) => `DATA/${name.toUpperCase()}.PHD`), `DATA/${title}`, ...more].map((file) => typeof file === 'string' ? { path: file, data: new Uint8Array([1]) } : file);
        const { last, notes } = closeAfterLastLevel(files, mod, 1, upload, '-- shipped\n');
        const lua = files.find((file) => file.path === `games/${mod}/scripts/_game.lua`);
        const events = JSON.parse(text(files[0].data)).levels.map(({ path, sequence }: { path: string; sequence: { type: string }[] }) => [path, ...sequence.map(({ type }) => type)].join(' '));
        return { last, notes, events, lua: lua && text(lua.data) };
    }

    it('closes after the last level its author sent', () => {
        const one = end(['level1']);
        expect(one).toMatchObject({ last: 0, events: ['level1.phd loop_game level_stats level_complete'] });
        expect(one.lua).toContain('level.key == "level1" and level.is_completed');
        expect(end(['level1', 'level2', 'level3a']).lua).toContain('level.key == "level3a" and');
        // The program for DOS, in a folder of its own beside the emulator's manuals.
        expect(end(['level1'], { programs: [names('GAME/TOMB.EXE', LIST)], more: ['DOSBOX/DOCS/data/a.html', 'DOSBOX/DOCS/data/b.html', 'DOSBOX/DOCS/data/c.html'] }).last).toBe(0);
        // A scene in its place changes nothing, and an old text about the data folder does not either: nothing of the original is needed.
        expect(end(['level1', 'level2', 'level3a', 'level3b', 'cut1', 'level4']).lua).toContain('level.key == "level4" and');
        expect(end(['level1'], { programs: [first, says('Extract level1.phd into your TR1 data folder.')] }).last).toBe(0);
    });

    it('closes without statistics where the scene before them is missing', () => {
        const out = end(['level1', 'level2', 'level3a', 'level3b']);
        expect(out.last).toBe(3);
        expect(out.lua).toContain('level.key == "level3b" and');
        expect(out.events[3]).toBe('level3b.phd loop_game level_complete');
        // Nobody comes to the level behind it, but a save made there still ends after it.
        expect(end(['level1', 'level2', 'level3a', 'level3b', 'level4']).lua).toContain('(level.key == "level3b" or level.key == "level4") and');
        // That scene comes behind the statistics.
        const later = end(LIST.slice(0, 13).concat('cut1', 'cut2'));
        expect(later.last).toBe(12);
        expect(later.events[12]).toBe('level10a.phd loop_game level_stats level_complete');
    });

    it('goes back to the title from Lara\'s home, without statistics', () => {
        expect(end(['gym'])).toMatchObject({ last: null, events: ['gym.phd loop_game exit_to_title'] });
        expect(end(['gym', 'level1'])).toMatchObject({ last: 1, events: ['gym.phd loop_game exit_to_title', 'level1.phd loop_game level_stats level_complete'] });
    });

    it('closes at a new game where Lara\'s home is all there is (TRCustoms 3223, 3381, 3591)', () => {
        expect(end(['gym']).lua).toMatch(/^-- shipped\n[^]*trx\.game\.start_new_game = function\(\)\s+trx\.game\.exit_game\(\)/);
        expect(end(['gym', 'level2']).lua ?? '').not.toContain('start_new_game');
        expect(end(['gym'], { programs: [] }).lua).toBeUndefined();
    });

    it('goes by the program that starts, where the add-on\'s comes as well', () => {
        // Leftovers of the add-on, whose first level is missing.
        expect(end(['level1', 'level2', 'end', 'end2'], { programs: [addOn, first] })).toMatchObject({ last: 1 });
        expect(end(['egypt', 'cat'], { programs: [addOn, first] }).lua).toContain('level.key == "cat" and');
        expect(end(['level1', 'egypt'], { programs: [addOn, first] })).toMatchObject({ last: null, lua: undefined });
    });

    it('stays as it is with the whole list, without the program, the title or the first level, and with a game flow', () => {
        const unchanged = { last: null, notes: [], lua: undefined };
        expect(end([...LIST, 'cut1', 'cut2', 'cut3', 'cut4'])).toMatchObject(unchanged);
        expect(end([...ADD_ON], { programs: [addOn] })).toMatchObject(unchanged);
        expect(end(['level3a', 'gym'], { programs: [] })).toMatchObject({ ...unchanged, events: ['gym.phd loop_game level_stats level_complete', 'level3a.phd loop_game level_stats level_complete'] });
        expect(end(['level2'])).toMatchObject(unchanged);
        expect(end(['level1'], { title: 'other.bin' })).toMatchObject(unchanged);
        expect(end(['level1'], { more: ['cfg/Tomb1Main_gameflow.json5'] })).toMatchObject(unchanged);
        expect(end(['level1'], { programs: [names('tombati.exe', LIST.slice(0, 3))] })).toMatchObject(unchanged);
    });
});

describe('the author\'s words about where the files go', () => {
    it('are known in the languages builders wrote them in', () => {
        for (const words of [
            'Then copy the files "Groenland.tr2" and "tombpc.dat" in the Data folder.',
            'Luego copia los archivos "Groenland.tr2" y "tombpc.dat" en la carpeta Data.',
            'Copia los archivos "coves.tr2" y "tombPC.dat" en la carpeta \\DATA de tu juego',
            'Unzip the level file in the "data " subdirectory.',
            'Installation: extract Yvel.tr2 and TombPC.dat into your patched TR2 data folder.',
            'you will have to put the tombpc.dat in the \'data\' portfolio',
            '\x01<\x02 A Word file. Installation: extract Yvel.tr2 and TombPC.dat into your patched TR2 data folder.\r\x03 > ',
        ]) expect(goesIntoTheOriginal([program, says(words)]), words).toBe(true);
    });

    it('are not read out of others', () => {
        for (const words of [
            'This level should run straight from the unzipped folder by clicking the "tomb2.exe" file',
            'Simply extract all files!',
            'Please go to the select level screen. The data of this game is mine, do not copy it.',
        ]) expect(goesIntoTheOriginal([program, says(words)]), words).toBe(false);
        expect(goesIntoTheOriginal([{ ...program, path: 'Game/Setup.exe' }])).toBe(true);
    });
});
