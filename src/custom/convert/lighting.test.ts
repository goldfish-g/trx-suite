// Until TRX 1.11 Tomb Raider III had one lighting model, the one TRX calls
// flat now, and many found it dark. Builders made up for it with the game's
// brightness. The model TRX 1.11 brought lights rooms twice as bright on its
// own, so a game made before starts with the old one.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { LATER_DEFAULTS } from '../../../converter/client/src/converter/laterdefaults.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import { blackenSkies } from '../../../converter/client/src/converter/sky.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const json = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value, null, 2));

// Level files: their version is all the converter reads here.
function level(version: number): Uint8Array {
    const data = new Uint8Array(64);
    new DataView(data.buffer).setUint32(0, version, true);
    return data;
}
const TR2_LEVEL = level(0x2d);
const TR3_LEVEL = level(0xff180038);

// A Windows executable, as far as its version resource goes.
function executable(version: string): Uint8Array {
    const utf16 = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
    return Uint8Array.from([0x4d, 0x5a, 0, 0, ...utf16('ProductVersion\0'), 0, 0, ...utf16(version), 0, 0, 0, 0]);
}

// The lines of TRX's shaders that tell its engines apart.
const OLD_SHADERS: MappedFile[] = [
    { path: 'Game/cfg/shaders/common.glsl', data: encoder.encode('uniform float uGamma;\nuniform float uBrightnessMultiplier;\n') },
    { path: 'Game/cfg/shaders/meshes.glsl', data: encoder.encode('texColor.rgb *= uBrightnessMultiplier;\n') },
];
const NEW_SHADERS: MappedFile[] = [
    { path: 'Game/cfg/shaders/common.glsl', data: encoder.encode('#define LIGHTING_CURVE_FLAT       0\nuniform float uBrightnessMultiplier;\n') },
    { path: 'Game/cfg/shaders/meshes.glsl', data: encoder.encode('bool saturate = uLightingCurve == LIGHTING_CURVE_SATURATE;\n') },
];

interface Sample {
    engine?: string;
    shaders?: MappedFile[];
    enforced?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    game?: 2 | 3;
}

/** Converts a game with the given settings, and answers what they became. */
async function convert({ engine = 'TRX 1.9.3', shaders = OLD_SHADERS, enforced, settings, game = 3 }: Sample) {
    const data = game === 3 ? TR3_LEVEL : TR2_LEVEL;
    const files: MappedFile[] = [
        { path: 'Game/TRX.exe', data: executable(engine) },
        ...shaders,
        ...(settings === undefined ? [] : [{ path: `Game/cfg/TR${game}X.json5`, data: json(settings) }]),
        { path: `Game/games/tr${game}/gameflow.json5`, data: json({
            title: { path: 'title.tr2', sequence: [{ type: 'exit_to_title' }] },
            levels: [{ path: 'antarc.tr2', sequence: [{ type: 'loop_game' }] }],
            ...(enforced === undefined ? {} : { enforced_config: enforced }),
        }) },
        { path: `Game/games/tr${game}/levels/title.tr2`, data },
        { path: `Game/games/tr${game}/levels/antarc.tr2`, data },
    ];
    const mod = 'custom-light';
    const { mapped } = processFiles(files, mod);
    const flow = await setupCustomGameflow(mapped, mod, Number(detectGameVersion(files)), false, 'Test');
    const { files: out } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: game, upload: files });
    const read = (name: string) => {
        const file = out.find((f) => f.path === `games/${mod}/${name}`);
        return file === undefined ? undefined : JSON.parse(decoder.decode(file.data));
    };
    // Without what TRX learned to do after the release of these games (settings.test.ts).
    const settled = Object.entries(read('starting_settings.json5') ?? {}).filter(([key]) => !LATER_DEFAULTS.has(key));
    return { enforced: read('gameflow.json5').enforced_config, settings: settled.length === 0 ? undefined : Object.fromEntries(settled) };
}

describe('a brightness chosen before TRX had lighting models', () => {
    it('keeps the lighting it was chosen on where the game enforces it', async () => {
        // Antartic Expedition (TRCustoms 3956), TRX 1.9.3.
        const { enforced } = await convert({ enforced: { game_brightness: 2.0, gamma: 2.5, fog_color: '#000000' } });
        expect(enforced).toEqual({ game_brightness: 2.0, gamma: 2.5, fog_color: '#000000', lighting_curve: 'flat' });
    });

    it('keeps it in the settings the game came with too, or TRX resets their gamma', async () => {
        // Underground Mystery (TRCustoms 3885), TRX 1.6-16-g770160e.
        const { enforced, settings } = await convert({
            engine: 'TRX 1.6-16-g770160e',
            enforced: { game_brightness: 1.5 },
            settings: { game_brightness: 1.5, gamma: 2.0, fog_end: 20 },
        });
        expect(enforced).toEqual({ game_brightness: 1.5, lighting_curve: 'flat' });
        expect(settings).toEqual({ game_brightness: 1.5, gamma: 2.0, fog_end: 20, lighting_curve: 'flat' });
    });

    it('leaves the player free to change it where the game only came with it', async () => {
        // Black Pyramid demo (TRCustoms 3886), TRX 1.6.
        const { enforced, settings } = await convert({ engine: 'TRX 1.6', settings: { game_brightness: 2.0, gamma: 2.5 } });
        expect(settings).toEqual({ game_brightness: 2.0, gamma: 2.5, lighting_curve: 'flat' });
        expect(enforced).toBeUndefined();
    });

    it('counts for gamma as well, and by the full names of the settings', async () => {
        expect((await convert({ enforced: { gamma: 3.5 } })).enforced).toEqual({ gamma: 3.5, lighting_curve: 'flat' });
        expect((await convert({ enforced: { 'visuals.game_brightness': 1.4 } })).enforced).toEqual({ 'visuals.game_brightness': 1.4, lighting_curve: 'flat' });
    });

    it('is known by the release where the archive has no shaders', async () => {
        const enforced = { game_brightness: 1.5 };
        expect((await convert({ engine: 'TRX 1.10.2', shaders: [], enforced })).enforced).toEqual({ ...enforced, lighting_curve: 'flat' });
        expect((await convert({ engine: 'TRX 1.11', shaders: [], enforced })).enforced).toEqual(enforced);
    });
});

describe('a game made before TRX had lighting models, whose brightness is TRX\'s own', () => {
    it('starts with the light its builder saw, which the player may change', async () => {
        // Stonehenge (TRCustoms 3951), TRX 1.10.2: half as bright on its builder's PC.
        const settings = { game_brightness: 1.0, gamma: 2.5 };
        expect(await convert({ engine: 'TRX 1.10.2', enforced: settings, settings })).toEqual({ enforced: settings, settings: { ...settings, lighting_curve: 'flat' } });
    });

    it('does so without a settings file too', async () => {
        expect(await convert({})).toEqual({ enforced: undefined, settings: { lighting_curve: 'flat' } });
    });
});

describe('a level for the original program', () => {
    /** What the players of a game start from, and the notes about its light and view distance. */
    async function start(files: MappedFile[], game: 1 | 2 | 3 = 3) {
        const mod = 'custom-light';
        const { mapped } = processFiles(files, mod);
        const flow = await setupCustomGameflow(mapped, mod, game, false, 'Test');
        const { files: out, notes } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: game, upload: files });
        const read = (name: string) => {
            const file = out.find((f) => f.path === `games/${mod}/${name}`);
            return file === undefined ? undefined : JSON.parse(decoder.decode(file.data));
        };
        return { settings: read('starting_settings.json5'), enforced: read('gameflow.json5').enforced_config, notes: notes.filter((note) => /lighting|as far as their builder/i.test(note)) };
    }
    const game = (data: Uint8Array): MappedFile[] => [
        { path: 'Game/tomb3.exe', data: executable('1.0.0.1') },
        { path: 'Game/data/antarc.tr2', data },
    ];

    it('starts with the light of the PC in Tomb Raider III, which the player may change', async () => {
        const { settings, enforced, notes } = await start(game(TR3_LEVEL));
        expect(settings).toEqual({ lighting_curve: 'flat' });
        expect(enforced?.lighting_curve).toBeUndefined();
        expect(notes).toHaveLength(1);
    });

    it('keeps the settings its archive came with beside it, and a light they name', async () => {
        const came = (settings: Record<string, unknown>) => start([...game(TR3_LEVEL), { path: 'Game/cfg/TR3X.json5', data: json(settings) }]);
        expect((await came({ fov: 70, gamma: 2.0 })).settings).toEqual({ fov: 70, gamma: 2.0, lighting_curve: 'flat' });
        const named = await came({ fov: 70, lighting_curve: 'saturate' });
        expect(named.settings).toEqual({ fov: 70, lighting_curve: 'saturate' });
        expect(named.notes).toEqual([]);
    });

    it('starts with the contrast of the original in Tomb Raider II (TRCustoms 2186, 2408)', async () => {
        const { settings, enforced, notes } = await start(game(TR2_LEVEL), 2);
        expect(settings).toEqual({ lighting_contrast: 'low' });
        expect(enforced?.lighting_contrast).toBeUndefined();
        expect(notes).toHaveLength(1);
        const named = await start([...game(TR2_LEVEL), { path: 'Game/cfg/TR2X.json5', data: json({ fov: 70, lighting_contrast: 'high' }) }], 2);
        expect(named.settings).toEqual({ fov: 70, lighting_contrast: 'high' });
        expect(named.notes).toEqual([]);
    });

    it('starts with the contrast of TR2Main where the game comes with one that has a choice (TRCustoms 3926, 3508)', async () => {
        const library = (text: string): MappedFile => ({ path: 'Game/Engine/TR2Main.dll', data: encoder.encode(`MZ..${text}..`) });
        const { settings, enforced, notes } = await start([...game(TR2_LEVEL), library('LightingMode')], 2);
        expect(settings).toMatchObject({ lighting_contrast: 'medium' });
        expect(enforced?.lighting_contrast).toBeUndefined();
        expect(notes).toHaveLength(2);
        // The builds before light as the original does (2996, 3214), and a file for the registry only counts once it is opened (3556).
        expect((await start([...game(TR2_LEVEL), library('WaterColor')], 2)).settings).toEqual({ lighting_contrast: 'low' });
        const registry = { path: 'Game/Engine/SETTINGS.reg', data: encoder.encode('"LightingMode"=dword:00000002') };
        expect((await start([...game(TR2_LEVEL), library('LightingMode'), registry], 2)).settings).toMatchObject({ lighting_contrast: 'medium' });
        const named = await start([...game(TR2_LEVEL), library('LightingMode'), { path: 'Game/cfg/TR2X.json5', data: json({ lighting_contrast: 'high' }) }], 2);
        expect(named.settings).toMatchObject({ lighting_contrast: 'high' });
    });

    it('sees as far as TR2Main where the game comes with a newer one (TRCustoms 3826, 2959)', async () => {
        const library = (text: string): MappedFile => ({ path: 'Game/TR2Main.dll', data: encoder.encode(`MZ..${text}..`) });
        const newer = library('DrawDistance FogBegin FogEnd LightingMode');
        const { settings, enforced, notes } = await start([...game(TR2_LEVEL), newer], 2);
        expect(settings).toEqual({ lighting_contrast: 'medium', fog_start: 20, fog_end: 100 });
        expect(enforced?.fog_end).toBeUndefined();
        expect(notes).toHaveLength(2);
        // The builds before know the names as well, but start as near as the original.
        expect((await start([...game(TR2_LEVEL), library('DrawDistance FogBegin FogEnd')], 2)).settings).toEqual({ lighting_contrast: 'low' });
        // What the game came with goes first.
        const named = await start([...game(TR2_LEVEL), newer, { path: 'Game/cfg/TR2X.json5', data: json({ fog_start: 10, fog_end: 40 }) }], 2);
        expect(named.settings).toEqual({ fog_start: 10, fog_end: 40, lighting_contrast: 'medium' });
    });

    it('sees as far as the builder asks players to, with any TR2Main (TRCustoms 3214, 3443, 3500, 3516)', async () => {
        const library = (text: string): MappedFile => ({ path: 'Game/TR2Main.dll', data: encoder.encode(`MZ..${text}..`) });
        const registry = (path: string, begin: string, end: string, wide = false): MappedFile => {
            const text = `Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\Core Design\\Tomb Raider II\\Visual]\r\n"FogBegin"     = "${begin}"\r\n"FogEnd"       = "${end}" ; until where\r\n"UwFogEnd" = "9.0"\r\n`;
            return { path, data: wide ? new Uint8Array(Uint16Array.from([0xfeff, ...[...text].map((c) => c.charCodeAt(0))]).buffer) : encoder.encode(text) };
        };
        const newer = async (...files: MappedFile[]) => (await start([...game(TR2_LEVEL), library('FogEnd LightingMode'), ...files], 2)).settings;
        const older = async (...files: MappedFile[]) => (await start([...game(TR2_LEVEL), library('FogEnd'), ...files], 2)).settings;
        const far = { fog_start: 20, fog_end: 100 };
        for (const wide of [false, true]) {
            // Less than TRX can show leaves TRX's own.
            expect(await newer(registry('Game/apply for optimal experience.reg', '0.61803', '1.61803', wide))).toEqual({ lighting_contrast: 'medium' });
            expect(await newer(registry('APPLY FIRST.reg', '1.00000', '6.00000', wide))).toEqual({ lighting_contrast: 'medium', ...far });
            expect(await older(registry('OpenAndApplyBeforePlay.reg', '1.00000', '6.00000', wide))).toEqual({ lighting_contrast: 'low', ...far });
        }
        // Dark only from farther away, but never at a hard edge.
        expect(await newer(registry('Game/RUN BEFORE GAME.REG', '4.0', '6.0'))).toEqual({ lighting_contrast: 'medium', fog_start: 80, fog_end: 100 });
        expect(await newer(registry('Game/PC style.reg', '6.0', '9.0'), registry('Game/PSX style.reg', '6.0', '9.0'))).toEqual({ lighting_contrast: 'medium', fog_start: 80, fog_end: 100 });
        // What comes with TR2Main and what takes a wish back say nothing about the builder (3280).
        const classic = (folder: string) => registry(`Game/${folder}ViewFogClassic.reg`, '0.6', '1.0');
        expect(await newer(classic('ExtraOptions/View/'))).toEqual({ lighting_contrast: 'medium', ...far });
        expect(await older(registry('Game/Important Settings/ViewFogRecommended.reg', '1.0', '6.0'), classic('Important Settings/Undo/'))).toEqual({ lighting_contrast: 'low', ...far });
        // Files that contradict each other leave the choice to the player (3009).
        expect(await older(registry('Click to enable far view.reg', '1.0', '6.0'), classic(''))).toEqual({ lighting_contrast: 'low' });
    });

    it('starts as TRX does in Tomb Raider I, and in a Tomb Raider II game made with TRX', async () => {
        const first = await start([{ path: 'Game/tombati.exe', data: executable('1.0.0.1') }, { path: 'Game/data/level1.phd', data: level(0x20) }], 1);
        expect(first.settings).toBeUndefined();
        expect(await convert({ engine: 'TRX 1.12', shaders: NEW_SHADERS, game: 2 })).toEqual({ enforced: undefined, settings: undefined });
    });
});

describe('the lighting stays as it is', () => {
    it('for a brightness chosen on an engine with lighting models, development builds among them', async () => {
        const enforced = { game_brightness: 1.3, gamma: 2.0 };
        for (const engine of ['TRX 1.12', 'TRX 1.10.2-304-g1f5f941']) {
            const out = await convert({ engine, shaders: NEW_SHADERS, enforced, settings: enforced });
            expect(out).toEqual({ enforced, settings: enforced });
        }
    });

    it('for a game made with a TRX that had the choice and changes nothing about it', async () => {
        expect(await convert({ engine: 'TRX 1.12', shaders: NEW_SHADERS })).toEqual({ enforced: undefined, settings: undefined });
    });

    it('where the game names a lighting model itself', async () => {
        const own = { game_brightness: 1.5, lighting_curve: 'saturate' };
        expect((await convert({ enforced: own, settings: own }))).toEqual({ enforced: own, settings: own });
        const full = { game_brightness: 1.5, 'rendering.lighting_curve': 'overbright' };
        expect((await convert({ enforced: full })).enforced).toEqual(full);
    });

    it('in Tomb Raider I and II, which have no lighting models', async () => {
        const settings = { game_brightness: 1.5, gamma: 2.0 };
        expect(await convert({ game: 2, enforced: settings, settings })).toEqual({ enforced: settings, settings });
    });
});

// The sky of Tomb Raider III below the horizon: the original program paints it
// black when it loads a level, TRX shows the colour of the file.
describe('the sky below the horizon', () => {
    const mod = 'custom-sky';
    const SKY = 355;
    const BLACK = 5;
    const PINK = 68;

    const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
    const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
    const zeros = (n: number): number[] => new Array<number>(n).fill(0);
    const times = <T,>(n: number, value: T): T[] => new Array<T>(n).fill(value);

    interface Sample { game?: 2 | 3; object?: number; triangles?: number[]; black?: number }

    /** A level without rooms, whose one object has a textured quad, a plain one and plain triangles of these colours. */
    function sample({ game = 3, object = SKY, triangles = times(32, PINK), black = BLACK }: Sample = {}): Uint8Array {
        const palette = Array.from({ length: 256 }, (_, i) => (i === black ? zeros(4) : i === PINK ? [0xc0, 0x70, 0x48, 0] : [0, 0, 8, 0])).flat();
        const face = (corners: number, colour: number): number[] => [...zeros(corners * 2), 156, colour];
        const mesh = [
            ...zeros(10), ...s16(1), ...zeros(6), ...s16(-1), ...zeros(2), // a vertex and its shade
            ...s16(1), ...face(4, 1), ...s16(0), ...s16(1), ...face(4, PINK), ...s16(triangles.length), ...triangles.flatMap((colour) => face(3, colour)),
        ];
        return Uint8Array.from([
            ...s32(game === 2 ? 45 : 0xff180038), ...zeros(768), ...palette, ...s32(0, 0), ...s16(0), // palettes, pages, rooms
            ...s32(0), ...s32(mesh.length / 2), ...mesh, ...s32(1, 0), // floor data, the mesh and its pointer
            ...zeros(6 * 4), // animations to frames
            ...s32(1), ...s32(object), ...s16(1, 0), ...zeros(10), // the object
        ]);
    }

    /** The original program's script, with nothing but these level files. */
    function script(levels: string[]): Uint8Array {
        const block = (names: string[]): number[] => {
            const texts = names.map((name) => [...encoder.encode(name), 0]);
            return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
        };
        return Uint8Array.from([
            ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(levels.length), ...zeros(58), // options
            ...block(levels), ...block([]), ...block([]), ...block([]), ...block(levels), ...block([]), // titles, pictures, films, files, scenes
            ...zeros((levels.length + 1) * 2), ...s16(2, 9), // where each level's sequence starts, and one that ends at once
        ]);
    }

    interface Game { gameVersion?: number; upload?: string[]; name?: string; levels?: string[] }

    function convert(data: Uint8Array, { gameVersion = 3, upload = [], name = 'a.tr2', levels }: Game = {}) {
        const sky: MappedFile = { path: `games/${mod}/levels/${name}`, data };
        const files = [...(levels ? [{ path: `games/${mod}/tombpc.dat`, data: script(levels) }] : []), sky];
        const notes = blackenSkies(files, mod, gameVersion, upload.map((path) => ({ path, data: Uint8Array.of() })));
        return { data: sky.data, notes };
    }

    /** The level with these triangles black. They lose the low byte of their colour too, as in the original. */
    function painted(first: number, count: number): Uint8Array {
        const isBlack = (i: number): boolean => i >= first && i < first + count;
        const data = sample({ triangles: Array.from({ length: 32 }, (_, i) => (isBlack(i) ? BLACK : PINK)) });
        const triangles = data.length - (4 + 18 + 6 * 4 + 8) - 32 * 8;
        for (let i = first; i < first + count; i++) data[triangles + i * 8 + 6] = 0;
        return data;
    }

    it('is black from the 17th plain triangle on, as in the original program', () => {
        const data = sample();
        const before = data.slice();
        const sky = convert(data, { upload: ['DATA/a.tr2', 'data/tombpc.dat'] });
        expect(sky.data).toEqual(painted(16, 16));
        expect(sky.notes).toEqual(['Made the sky of a.tr2 black below the horizon, as the original program does.']);
        expect(data).toEqual(before);
        expect(convert(sky.data).notes).toEqual([]);
    });

    it('has its lower faces first in the level at the place of the Meteorite Cavern', () => {
        const others = times(19, 'data\\b.tr2');
        expect(convert(sample(), { levels: [...others, 'data\\A.TR2'] }).data).toEqual(painted(0, 16));
        expect(convert(sample(), { levels: ['data\\A.TR2', ...others] }).data).toEqual(painted(16, 16));
        expect(convert(sample(), { name: 'chamber.tr2' }).data).toEqual(painted(0, 16));
        expect(convert(sample(), { name: 'chamber.tr2', levels: ['data\\HOUSE.TR2', 'data\\CHAMBER.TR2'] }).data).toEqual(painted(16, 16));
    });

    it('stays where the original program leaves it', () => {
        const samples: [Uint8Array, Game?][] = [
            [sample({ triangles: times(16, PINK) })],
            [sample({ triangles: [] })],
            [sample({ triangles: [...times(16, PINK), ...times(16, BLACK)] })],
            [sample({ object: 254 })],
            [sample({ black: -1 })],
            [sample({ game: 2, object: 254 }), { gameVersion: 2 }],
            [sample().slice(0, -10)],
            [Uint8Array.of(1, 2, 3)],
        ];
        for (const [data, game] of samples) {
            const sky = convert(data, game);
            expect(sky.data).toBe(data);
            expect(sky.notes).toEqual([]);
        }
    });

    it('stays as the builder saw it in a game made with TRX', () => {
        for (const flow of ['games/x/gameflow.json5', 'cfg/TR3X_gameflow.json5']) {
            expect(convert(sample(), { upload: [flow] }).notes).toEqual([]);
        }
    });
});
