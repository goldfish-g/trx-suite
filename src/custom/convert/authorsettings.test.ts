// The programs of Tomb Raider I to III can read a settings file beside them.
// Who unpacked a level and played it saw it with what its builder had put
// there, so a converted level starts with that.
import { describe, expect, it } from 'vitest';
import { keepAuthorSettings } from '../../../converter/client/src/converter/authorsettings.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const mod = 'custom-1';
const path = (name: string): string => `games/${mod}/${name}`;
const file = (name: string, content: string | object | Uint8Array = ''): MappedFile => ({
    path: name,
    data: content instanceof Uint8Array ? content : encoder.encode(typeof content === 'string' ? content : JSON.stringify(content)),
});
/** A program, as far as the names in it go. */
const program = (name: string, ...names: string[]): MappedFile => file(name, `MZ\0${names.join('\0')}\0`);
const wide = (name: string, ...names: string[]): MappedFile => file(name, Uint8Array.from([...`MZ${names.join('\0')}\0`].flatMap((c) => [c.charCodeAt(0), 0])));

/** Converts what is given, and answers with the starting settings and the game flow. */
function keep(gameVersion: number, upload: MappedFile[], files: MappedFile[] = []) {
    const notes = keepAuthorSettings(files, mod, gameVersion, upload);
    const read = (name: string) => {
        const found = files.find((f) => f.path === path(name));
        return found === undefined ? undefined : JSON.parse(decoder.decode(found.data));
    };
    return { settings: read('starting_settings.json5'), flow: read('gameflow.json5'), notes, files };
}

describe('the brightness of Tomb Raider III', () => {
    const TOMB3 = program('Game/tomb3.exe', 'config.txt', 'GAMMA');
    const config = (gamma: string) => file('Game/config.txt', `RENDERER 0\r\nBILINEAR 0\r\nGAMMA    ${gamma}\r\nSFX 80\r\n`);

    it('is the one its config.txt says', () => {
        expect(keep(3, [TOMB3, config('5.000000')]).settings).toEqual({ gamma: 5 });
        expect(keep(3, [TOMB3, config('40')]).settings).toEqual({ gamma: 10 });
    });

    it('stays the usual one where the file says no other, is broken, or is not read', () => {
        expect(keep(3, [TOMB3, config('3.000000')]).settings).toBeUndefined();
        expect(keep(3, [TOMB3, config('bright')]).settings).toBeUndefined();
        expect(keep(3, [TOMB3]).settings).toBeUndefined();
        expect(keep(3, [program('Game/tomb3.exe', 'tombPC.dat'), config('5')]).settings).toBeUndefined();
        expect(keep(3, [TOMB3, file('Game/extras/config.txt', 'GAMMA 5')]).settings).toBeUndefined();
    });

    it('is left alone in a game made for TRX, and adds to the settings the game has', () => {
        expect(keep(3, [TOMB3, config('5'), file('Game/games/tr3/gameflow.json5', '{}')]).settings).toBeUndefined();
        const has = [file(path('starting_settings.json5'), { lighting_curve: 'flat' })];
        expect(keep(3, [TOMB3, config('5')], has).settings).toEqual({ lighting_curve: 'flat', gamma: 5 });
        expect(keep(3, [TOMB3, config('5')], [file(path('starting_settings.json5'), { gamma: 2 })]).settings).toEqual({ gamma: 2 });
    });
});

describe('the settings of GLRage for Tomb Raider I', () => {
    const NEW = program('Game/glrage.dll', 'patches\\tombati.ini', 'patches', 'watercolor_filter_red');
    const OLD = program('Game/glrage.dll', 'patch_watercolor');
    const ini = (lines: string) => file('Game/patches/tombati.ini', `[patches]\r\n${lines.trim().split('\n').map((line) => line.trim()).join('\r\n')}\r\n`);

    it('are the colour of the water, how far one sees and the field of view', () => {
        expect(keep(1, [NEW, ini(`
            watercolor_override = true
            watercolor_filter_red = 0.4
            watercolor_filter_green = 0.9
            draw_distance_override = true
            draw_distance_fade = 12288.0
            draw_distance_max = 20480.0
            fov_override = true
            fov_value = 55
            fov_vertical = true
        `)]).settings).toEqual({ water_color: '#66E6FF', fog_end: 20, fog_start: 12, fov: 70 });
    });

    it('say nothing where they are the usual ones', () => {
        expect(keep(1, [NEW, ini('watercolor_override = true\nwatercolor_filter_red = 0.45\nwatercolor_filter_green = 1.0\nfov_override = true\nfov_value = 65\nfov_vertical = true')]).settings).toBeUndefined();
        expect(keep(1, [NEW, ini('draw_distance_override = false\ndraw_distance_fade = 1024\ndraw_distance_max = 2048')]).settings).toBeUndefined();
        expect(keep(1, [NEW, ini('watercolor_filter_red')]).settings).toBeUndefined();
    });

    it('give the water of the first program where they leave it alone', () => {
        expect(keep(1, [NEW, ini('watercolor_override = false')]).settings).toEqual({ water_color: '#99B3FF' });
    });

    it('are read from the file the GLRage beside them reads', () => {
        const old = file('Game/glrage.ini', '[Tomb Raider]\r\npatch_watercolor = true\r\npatch_watercolor_filter_red = 0.3\r\npatch_watercolor_filter_green = 1.0\r\n');
        expect(keep(1, [OLD, old]).settings).toEqual({ water_color: '#4DFFFF' });
        expect(keep(1, [NEW, old]).settings).toBeUndefined();
        expect(keep(1, [OLD, ini('watercolor_override = false')]).settings).toBeUndefined();
    });
});

describe('TR2Main.json', () => {
    const TR2MAIN = wide('Game/TR2Main.dll', 'TR2Main.json', 'BUTTONS.JSON');
    const flow = (...levels: object[]) => file(path('gameflow.json5'), { levels });
    const level = (name: string, ...sequence: object[]) => ({ path: `${name}.tr2`, sequence: [...sequence, { type: 'loop_game' }] });
    const says = (json: object | string) => file('Game/TR2Main.json', json);

    it('gives the colour most levels have to the settings, and the others to their level', () => {
        const json = { default: { watercolor: '80ffff' }, levels: [{ filename: 'WALL', watercolor: 'B2E6E6' }, { filename: 'boat', watercolor: '#70e0d0' }] };
        const { settings, flow: made } = keep(2, [TR2MAIN, says(json)], [flow(level('wall'), level('boat'), level('venice'))]);
        expect(settings).toEqual({ water_color: '#80FFFF' });
        expect(made.levels.map((entry: { water_color?: string }) => entry.water_color)).toEqual(['#B2E6E6', undefined, undefined]);
    });

    it('shows its picture while a level loads, after the films, where the game brings it', () => {
        const json = '{ "default": { "picture": "LOAD1", }, "levels": [ { "filename": "boat", "picture": "missing" }, ] }';
        const files = [flow(level('wall', { type: 'play_fmv', fmv_id: 0 }), level('boat')), file(path('images/load1.png'))];
        const { settings, flow: made } = keep(2, [TR2MAIN, says(json), file('Game/pix/16x9/LOAD1.PNG')], files);
        expect(settings).toEqual({ loading_screens: 'always' });
        expect(made.levels[0].sequence.map((event: { type: string }) => event.type)).toEqual(['play_fmv', 'loading_screen', 'loop_game']);
        expect(made.levels[0].sequence[1]).toMatchObject({ path: 'load1.png' });
        expect(made.levels[1].sequence).toEqual([{ type: 'loop_game' }]);
    });

    it('is passed over where it is broken, or the build beside it only reads it on request', () => {
        const json = { default: { watercolor: '102030' } };
        for (const upload of [[TR2MAIN, says('{ "default": { "watercolor": "102030" ')], [wide('Game/TR2Main.dll', 'TR2Main.json'), says(json)], [says(json)], [TR2MAIN, says('[]')]]) {
            const { settings, notes } = keep(2, upload, [flow(level('wall'))]);
            expect(settings).toBeUndefined();
            expect(notes).toEqual([]);
        }
    });

    describe('walks Lara barefoot', () => {
        const s32 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]);
        const zeros = (n: number): number[] => new Array<number>(n).fill(0);
        /** A sound, `value` over and over, with something between its format and its data or not. */
        const sound = (value: number, between: number[] = []) => {
            const body = [...encoder.encode('WAVEfmt '), ...s32(16), ...zeros(16), ...between, ...encoder.encode('data'), ...s32(4), value, value, value, value];
            return [...encoder.encode('RIFF'), ...s32(body.length), ...body];
        };
        const LIST = [...encoder.encode('LIST'), ...s32(4), ...zeros(4)];
        /** A level with nothing in it but its samples. */
        const withSamples = (...samples: number[]) => Uint8Array.from([
            ...s32(0x2d), ...zeros(768 + 1024), ...s32(0, 0), ...zeros(2), ...s32(...zeros(11)), // to the static objects
            ...s32(0, 0, 0, 0, 0, 0, 0, 0), ...s32(0), ...zeros(8192 + 2 + 2 + 370 * 2), ...s32(0), ...s32(samples.length, ...samples),
        ]);
        const samplesOf = (data: Uint8Array, count: number) => [...new Uint32Array(data.slice(-count * 4).buffer)];
        const convert = (barefoot: number[]) => {
            const files = [
                flow(level('wall'), level('boat')), file(path('main.sfx'), Uint8Array.from([0, 1, 2, 3, 4, 5].flatMap((v) => sound(v)))),
                file(path('levels/wall.tr2'), withSamples(0, 1, 2, 3, 5)), file(path('levels/boat.tr2'), withSamples(0, 1, 2, 3, 5)),
            ];
            const upload = [TR2MAIN, says({ default: { barefoot: false }, levels: [{ filename: 'boat', barefoot: true }] }), file('Game/data/barefoot.sfx', Uint8Array.from(barefoot))];
            keep(2, upload, files);
            const data = (name: string) => files.find((f) => f.path === path(name))!.data;
            return { sounds: data('main.sfx'), wall: samplesOf(data('levels/wall.tr2'), 5), boat: samplesOf(data('levels/boat.tr2'), 5) };
        };

        it('in the levels it says, with the sounds the game brings', () => {
            const steps = [60, 61, 62, 63].flatMap((v) => sound(v));
            const { sounds, wall, boat } = convert(steps);
            expect(wall).toEqual([0, 1, 2, 3, 5]);
            expect(boat).toEqual([6, 7, 8, 9, 5]);
            expect([...sounds.slice(-steps.length)]).toEqual(steps);
        });

        it('but not with a file TR2Main does not take', () => {
            for (const steps of [[60, 61].flatMap((v) => sound(v)), [60, 61, 62, 63].flatMap((v) => sound(v, LIST)), []]) {
                const { sounds, boat } = convert(steps);
                expect(boat).toEqual([0, 1, 2, 3, 5]);
                expect(sounds.length).toBe(6 * sound(0).length);
            }
        });
    });
});
