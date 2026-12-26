// tomb3.exe made rain and snow by the place a level had in its script, and
// the community's program by commands it added to the script. TRX has them as
// settings of a level, which a level made for either program does not bring.
import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { applyLevelRules } from '../../../converter/client/src/converter/levelrules.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { parseTR2Script } from '../../../converter/client/src/converter/tombpc.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';
import { gameConditions, keepWeather } from '../../../converter/client/src/converter/weather.ts';

const encoder = new TextEncoder();
const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
const zeros = (n: number): number[] => new Array<number>(n).fill(0);
const text = (value: string): number[] => [...encoder.encode(value)];

// The script's opcodes.
const FMV = 3, START = 4, CUTSCENE = 5, COMPLETE = 6, END = 9, SECRETS = 20;
const RAIN = 23, SNOW = 24, PARTICLES = 25, COLD = 26, TILE = 27, WATER = 28;

/** A script with these levels and cutscenes, and what each level's sequence says before and after it starts. */
function script(levels: string[], says: Record<number, { before?: number[]; after?: number[] }> = {}, cutscenes: string[] = []): Uint8Array {
    const block = (names: string[]): number[] => {
        const texts = names.map((name) => [...text(name), 0]);
        return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
    };
    // The first sequence is the title's.
    const sequences = [s16(END), ...levels.map((_, i) => s16(...(says[i]?.before ?? []), START, i, ...(says[i]?.after ?? []), COMPLETE, END))];
    const files = levels.map((name) => `data\\${name.toUpperCase()}`);
    return Uint8Array.from([
        ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(levels.length, 0, 0, 0, cutscenes.length), ...zeros(50), // options
        ...block(levels), ...block([]), ...block([]), ...block([]), ...block(files), ...block(cutscenes.map((name) => `cuts\\${name}`)),
        ...s16(...sequences.map((_, i) => sequences.slice(0, i).flat().length)), ...s16(sequences.flat().length), ...sequences.flat(),
    ]);
}

/** Twenty-one levels, as many as the original game has: l0.tr2 to l20.tr2. */
const LEVELS = Array.from({ length: 21 }, (_, i) => `l${i}.tr2`);

// What tells the programs apart: the comparisons of the level's place with
// two others, and the names a build holds.
const RETAIL = [...text('data\\tombPC.dat'), 0x83, 0xf8, 16, 0x74, 5, 0x83, 0xf8, 17, 0x90, 0x83, 0xf8, 16, 0x74, 5, 0x83, 0xf8, 19];
const WITHOUT_WEATHER = RETAIL.slice(0, -9);
const COMMUNITY = [...text('custom_water_color'), 0];
const colors = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255, v >> 16, 255]);
/** The water colours all builds of the community's have from the eleventh level on. */
const LATER_COLORS = [
    0xccff80, 0xccff80, 0xccff80, 0xffffff, 0xffffff, 0xffffff, 0x80ffff, 0xccffcc, 0x80e0ff, 0x80e0ff, 0xb2e6e6,
    0x80e0ff, 0x80e0ff, 0x80e0ff,
];
const exe = (...bytes: number[]): MappedFile => ({ path: 'Game/tomb3.exe', data: Uint8Array.from([0x4d, 0x5a, ...bytes]) });
const dll = (name: string, ...bytes: number[]): MappedFile => ({ path: `Game/${name}`, data: Uint8Array.from([0x4d, 0x5a, ...bytes]) });
const COMMUNITY_EXE = exe(...text('data\\tombPC.dat'), 0, ...COMMUNITY);

const mod = 'custom-1';
const path = (name: string): string => `games/${mod}/${name}`;

interface Game { levels?: string[]; brings?: string[]; says?: Parameters<typeof script>[1]; cutscenes?: string[]; upload?: MappedFile[]; settings?: object }

async function convert({ levels = LEVELS, brings = levels, says, cutscenes = [], upload = [], settings }: Game = {}) {
    // A level with nothing in it.
    const level = Uint8Array.from([...s32(0xff180038), ...zeros(1792 + 256)]);
    const files = await setupCustomGameflow([
        { path: path('tombpc.dat'), data: script(levels, says, cutscenes) },
        ...brings.map((name) => ({ path: path(`levels/${name}`), data: level })),
        ...cutscenes.map((name) => ({ path: path(`cuts/${name}`), data: level })),
    ], mod, 3, false);
    const conditions = gameConditions(files, mod, 3, upload);
    const rules = applyLevelRules(files, mod, 3, null, { gameScript: '', lostArtifact: false } as Parameters<typeof applyLevelRules>[4], conditions);
    const starting = path('starting_settings.json5');
    if (settings) rules.files.push({ path: starting, data: encoder.encode(JSON.stringify(settings)) });
    const notes = keepWeather(rules.files, mod, conditions);
    const read = (name: string): string => new TextDecoder().decode(rules.files.find((file) => file.path === path(name))?.data);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const flow = JSON.parse(read('gameflow.json5')) as Record<string, any[]>;
    /** The levels with a setting, by their names, or those with a cold script. */
    const having = (key: string, list = 'levels'): Record<string, unknown> =>
        Object.fromEntries(flow[list]!.filter((entry) => entry[key] !== undefined).map((entry) => [entry.path.replace('.tr2', ''), entry[key]]));
    const cold = brings.map((name) => name.replace('.tr2', '')).filter((name) => read(`scripts/${name}.lua`).includes('room.cold = true'));
    const heavy = brings.map((name) => name.replace('.tr2', '')).filter((name) => read(`scripts/${name}.lua`).includes('trx.weather.severity = 2'));
    const starts = rules.files.some((file) => file.path === starting) ? JSON.parse(read('starting_settings.json5')) as unknown : null;
    const flake = rules.files.find((file) => file.path === path('injections/original_snow.bin'))?.data;
    return { having, cold, notes, flow, heavy, starts, flake };
}

describe('the weather of a level made for the original Tomb Raider III', () => {
    const usual = {
        weather_type: { l1: 'rain', l9: 'rain', l16: 'snow', l19: 'snow' },
        death_tile: { l7: 'rapids', l12: 'electric', l15: 'electric' },
    };

    it('goes by its place in the script, as in the original program', async () => {
        for (const upload of [[], [exe(...RETAIL)], [{ ...exe(...RETAIL), path: 'gagabeta.exe' }]]) {
            const game = await convert({ upload });
            expect(game.having('weather_type')).toEqual(usual.weather_type);
            expect(game.having('death_tile')).toEqual(usual.death_tile);
            expect(game.having('water_particles')).toEqual({});
            expect(game.having('water_color')).toEqual({});
            expect(game.cold).toEqual(['l16', 'l17']);
            expect(game.notes).toEqual(['Gave its levels and cutscenes what the original program did by itself: rain in 2, another deadly floor than lava in 3, snow in 2.']);
        }
    });

    it('counts the places of the levels a game leaves out', async () => {
        const game = await convert({ brings: ['l9.tr2', 'l10.tr2', 'l11.tr2'] });
        expect(game.having('weather_type')).toEqual({ l9: 'rain' });
    });

    it('stays dry with the build that has no weather, which knows the cold', async () => {
        const game = await convert({ upload: [exe(...WITHOUT_WEATHER)] });
        expect(game.having('weather_type')).toEqual({});
        expect(game.having('death_tile')).toEqual(usual.death_tile);
        expect(game.cold).toEqual(['l16', 'l17']);
    });

    it('takes no notice of commands the original program does not know', async () => {
        const game = await convert({ says: { 2: { before: [SNOW, COLD] } }, upload: [exe(...RETAIL)] });
        expect(game.having('weather_type')).toEqual(usual.weather_type);
        expect(game.cold).toEqual(['l16', 'l17']);
    });

    it('has more of it with the community library, and its water colors', async () => {
        const upload = [exe(...RETAIL, ...text('tomb3.dll')), dll('TOMB3.dll', ...COMMUNITY)];
        const game = await convert({ upload });
        expect(game.having('weather_type')).toEqual({ ...usual.weather_type, l3: 'rain', l12: 'rain', l20: 'rain' });
        expect(game.having('water_particles')).toEqual({ l7: true, l10: true, l11: true });
        expect(game.having('death_tile')).toEqual(usual.death_tile);
        expect(game.having('water_color')).toMatchObject({ l0: '#CCFF80', l5: '#80FFFF', l7: '#FFFFFF', l17: '#CCFFCC', l20: '#B2E6E6' });
        expect(game.having('water_color')).not.toHaveProperty('l8');
        expect(game.cold).toEqual(['l16', 'l17']);
    });

    it('is the original one beside a library its program does not load', async () => {
        const game = await convert({ upload: [exe(...RETAIL), dll('tomb3.dll', ...COMMUNITY)] });
        expect(game.having('weather_type')).toEqual(usual.weather_type);
        expect(game.having('water_color')).toEqual({});
    });
});

describe('the commands of the community program', () => {
    it('give a level its weather, whatever its place', async () => {
        const game = await convert({
            upload: [COMMUNITY_EXE],
            says: {
                2: { before: [RAIN, PARTICLES] }, 3: { before: [SNOW, COLD] },
                4: { before: [TILE, 1] }, 5: { before: [TILE, 2] }, 6: { before: [TILE, 0] },
                8: { before: [WATER, 0xe0cc, 0x3e] },
            },
        });
        expect(game.having('weather_type')).toEqual({ l2: 'rain', l3: 'snow' });
        expect(game.having('water_particles')).toEqual({ l2: true });
        expect(game.having('death_tile')).toEqual({ l4: 'rapids', l5: 'electric' });
        expect(game.cold).toEqual(['l3']);
        // The colour goes by the place but for a command.
        expect(game.having('water_color')).toMatchObject({ l1: '#CCFF80', l8: '#3EE0CC' });
    });

    it('come too late once the level has started', async () => {
        const game = await convert({ upload: [COMMUNITY_EXE], says: { 7: { after: [PARTICLES, RAIN] } } });
        expect(game.having('water_particles')).toEqual({});
        expect(game.having('weather_type')).toEqual({});
    });

    it('keep to the colors of the build a game brings', async () => {
        const own = [0xccff80, 0xffffff, 0xffffff, 0xffffff, 0xffffff, 0x80ffff, 0xffffff, 0xffffff, 0x80e0ff, 0xffffff, ...LATER_COLORS];
        const game = await convert({ upload: [exe(...text('data\\tombPC.dat'), ...COMMUNITY, ...colors(...own))] });
        expect(game.having('water_color')).toMatchObject({ l0: '#CCFF80', l1: '#FFFFFF', l10: '#CCFF80' });
    });

    it('count for the game that is started, not for another one beside it', async () => {
        const other = { ...exe(...RETAIL), path: 'Game/backup.exe' };
        const game = await convert({ upload: [other, COMMUNITY_EXE], says: { 2: { before: [SNOW] } } });
        expect(game.having('weather_type')).toEqual({ l2: 'snow' });
    });

    it('are none of its settings tool or its launcher', async () => {
        const tool = { ...exe(...COMMUNITY), path: 'Game/tomb3_ConfigTool.exe' };
        const game = await convert({ upload: [tool, { ...exe(...RETAIL), path: 'Game/gagabeta.exe' }] });
        expect(game.having('water_color')).toEqual({});
        expect(game.having('weather_type')).toHaveProperty('l1', 'rain');
    });

    it('are read with their values, which are not taken for commands', () => {
        // 0 shows a picture and 20 counts the secrets where they stand for a command.
        const read = (before: number[]) => parseTR2Script(script(['a.tr2', 'b.tr2'], { 1: { before } }), 3)!;
        const plain = read([FMV, 0]);
        const said = read([TILE, 0, WATER, SECRETS, FMV, FMV, 0]);
        expect(said.sequences).toEqual(plain.sequences);
        expect(said.conditions[1]).toEqual({ water_color: '#030014' });
    });
});

describe('the weather of a cutscene', () => {
    const cutscenes = ['cut1.tr2', 'cut2.tr2'];

    it('is that of the level before it', async () => {
        const says = { 9: { after: [CUTSCENE, 1] }, 12: { after: [CUTSCENE, 0] } };
        const game = await convert({ says, cutscenes });
        expect(game.having('weather_type', 'cutscenes')).toEqual({ cut2: 'rain' });
        expect(game.having('death_tile', 'cutscenes')).toEqual({});
    });

    it('is what the script has said by then', async () => {
        const says = { 2: { before: [RAIN, PARTICLES], after: [CUTSCENE, 0] }, 3: { before: [CUTSCENE, 1, SNOW] } };
        const game = await convert({ says, cutscenes, upload: [COMMUNITY_EXE] });
        expect(game.having('weather_type', 'cutscenes')).toEqual({ cut1: 'rain' });
        expect(game.having('water_particles', 'cutscenes')).toEqual({ cut1: true });
        expect(game.having('weather_type')).toEqual({ l2: 'rain', l3: 'snow' });
    });
});

describe('the look of the weather', () => {
    it('has twice the flakes, and no more drops', async () => {
        const game = await convert();
        expect(game.heavy).toEqual(['l16', 'l19']);
        expect((await convert({ upload: [exe(...WITHOUT_WEATHER)] })).heavy).toEqual([]);
        expect((await convert({ upload: [COMMUNITY_EXE], says: { 4: { before: [RAIN] }, 5: { before: [SNOW] } } })).heavy).toEqual(['l5']);
    });

    it('starts with the rain of the program the game was made for', async () => {
        const settings = { lighting_curve: 'flat' };
        const library = [exe(...RETAIL, ...text('tomb3.dll')), dll('tomb3.dll', ...COMMUNITY)];
        expect((await convert({ settings })).starts).toEqual({ ...settings, enable_rain_splashes: false });
        expect((await convert({ settings, upload: library })).starts).toEqual({ ...settings, enable_ps1_rain: true, enable_rain_splashes: false });
        const says = { 4: { before: [RAIN] } };
        expect((await convert({ upload: [COMMUNITY_EXE], says })).starts).toEqual({ enable_ps1_rain: true, enable_rain_splashes: false });
    });

    it('leaves settings the game came with alone', async () => {
        const settings = { 'visuals.enable_rain_splashes': true, lighting_curve: 'saturate' };
        expect((await convert({ settings })).starts).toEqual(settings);
    });

    it('takes no setting where it does not rain', async () => {
        expect((await convert({ brings: ['l16.tr2'] })).starts).toBeNull();
        expect((await convert({ brings: ['l2.tr2'] })).starts).toBeNull();
    });

    it('has flakes of its own where it snows', async () => {
        const game = await convert({ cutscenes: ['cut1.tr2'], says: { 16: { after: [CUTSCENE, 0] } } });
        expect(game.having('injections')).toEqual({ l16: ['original_snow.bin'], l19: ['original_snow.bin'] });
        expect(game.having('injections', 'cutscenes')).toEqual({ cut1: expect.arrayContaining(['original_snow.bin']) });
        expect((await convert({ brings: ['l1.tr2'] })).flake).toBeUndefined();
    });

    it('has a snowflake that nearly fills its picture', async () => {
        const { flake } = await convert({ brings: ['l16.tr2'] });
        const head = new DataView(flake!.buffer, flake!.byteOffset);
        expect(new TextDecoder().decode(flake!.subarray(0, 4))).toBe('TRXI');
        const data = unzlibSync(flake!.subarray(20));
        expect(data).toHaveLength(head.getInt32(12, true));
        // Behind the tests, of which there are none, stand the texture data: a palette and one page.
        const view = new DataView(data.buffer);
        const block = 4 + 4 + 16;
        const page = block + 12 + 768 + 12;
        expect([view.getInt32(block + 12 + 768, true), view.getInt32(page - 4, true)]).toEqual([1, 256 * 256 * 5]);
        const light = (x: number, y: number): number => data[page + (y * 256 + x) * 4]!;
        expect([light(16, 16), light(16, 6), light(6, 16), light(25, 16)]).toEqual([255, 255, 255, 255]);
        expect([light(16, 1), light(30, 16)]).toEqual([28, 28]);
        expect([light(0, 0), light(31, 0), light(0, 31), light(32, 16)]).toEqual([0, 0, 0, 0]);
        // One sprite of 32 by 32, for the object TRX draws the snow with.
        const sprite = page + 256 * 256 * 5 + 16 + 12;
        expect([view.getUint16(sprite + 4, true), view.getUint16(sprite + 6, true)]).toEqual([32 * 256 - 1, 32 * 256 - 1]);
        const sequence = sprite + 16 + 12;
        expect([view.getInt32(sequence, true), view.getInt32(sequence + 4, true), view.getInt16(sequence + 8, true), view.getInt16(sequence + 10, true)])
            .toEqual([0, 377, -1, 0]);
        expect(data).toHaveLength(sequence + 12);
    });
});

describe('the weather of any other game', () => {
    it('stays as it is', async () => {
        const flow = { levels: [{ path: 'a.tr2' }, { path: 'b.tr2' }] };
        const files = (): MappedFile[] => [
            { path: path('gameflow.json5'), data: encoder.encode(JSON.stringify(flow)) },
            { path: path('tombpc.dat'), data: script(['a.tr2', 'b.tr2']) },
        ];
        // Tomb Raider II's program has no weather, and a game made with TRX says its own.
        const old = files();
        expect(gameConditions(old, mod, 2, [])).toBeNull();
        expect(gameConditions(old.slice(0, 1), mod, 3, [])).toBeNull();
        const upload = [{ path: 'games/x/gameflow.json5', data: Uint8Array.of() }];
        expect(gameConditions(old, mod, 3, upload)).toBeNull();
        expect(keepWeather(old, mod, null)).toEqual([]);
        expect(old).toEqual(files());
    });
});
