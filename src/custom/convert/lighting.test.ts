// Until TRX 1.11 Tomb Raider III had one lighting model, the one TRX calls
// flat now, and many found it dark. Builders made up for it with the game's
// brightness. The model TRX 1.11 brought lights rooms twice as bright on its
// own, so a brightness chosen on the old one needs the old one with it.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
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
    return { enforced: read('gameflow.json5').enforced_config, settings: read('starting_settings.json5') };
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

describe('the lighting stays as it is', () => {
    it('for a brightness chosen on an engine with lighting models, development builds among them', async () => {
        const enforced = { game_brightness: 1.3, gamma: 2.0 };
        for (const engine of ['TRX 1.12', 'TRX 1.10.2-304-g1f5f941']) {
            const out = await convert({ engine, shaders: NEW_SHADERS, enforced, settings: enforced });
            expect(out).toEqual({ enforced, settings: enforced });
        }
    });

    it('where the game keeps the brightness TRX starts with', async () => {
        // Stonehenge (TRCustoms 3951), TRX 1.10.2.
        const settings = { game_brightness: 1.0, gamma: 2.5 };
        expect(await convert({ engine: 'TRX 1.10.2', enforced: settings, settings })).toEqual({ enforced: settings, settings });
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
