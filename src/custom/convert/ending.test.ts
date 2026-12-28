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
