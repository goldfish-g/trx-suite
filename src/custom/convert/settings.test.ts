// What a game's archive carries beside the game itself, in the engine's cfg/:
// the settings the engine wrote while the builder played, which the game's
// look can rest on (Temple of Orca's PS1 look), the outfits file the game's
// outfit objects are laid out by, the builder's settings presets, and the
// engine's own strings as the builder edited them.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { STOCK_BLOBS } from '../../../converter/client/src/converter/history.generated.ts';
import { LATER_DEFAULTS } from '../../../converter/client/src/converter/laterdefaults.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import { startingSettings } from '../../../converter/client/src/converter/settings.ts';
import { settleSingleLevels, SINGLE_LEVELS, viewDistance } from '../../../converter/client/src/converter/singlelevels.ts';
import { blobId } from '../../../converter/client/src/converter/stock.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const json = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value, null, 2));

// A TR3 level file: its version is all the converter reads here.
const TR3_LEVEL = new Uint8Array(64);
new DataView(TR3_LEVEL.buffer).setUint32(0, 0xff180038, true);

// A Windows executable, as far as its version resource goes.
function executable(version: string): Uint8Array {
    const utf16 = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
    return Uint8Array.from([0x4d, 0x5a, 0, 0, ...utf16('ProductVersion\0'), 0, 0, ...utf16(version), 0, 0, 0, 0]);
}

async function convert(files: MappedFile[], mod: string, fetchBase = false) {
    const version = Number(detectGameVersion(files));
    const { mapped } = processFiles(files, mod);
    const flow = await setupCustomGameflow(mapped, mod, version, false, 'Test');
    const { files: out, notes } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: version, upload: files, fetchBase });
    const byPath = new Map(out.map((file) => [file.path, file.data]));
    const read = (name: string) => {
        const data = byPath.get(`games/${mod}/${name}`);
        return data === undefined ? undefined : decoder.decode(data);
    };
    return { notes, read };
}

// The settings TRX 1.10 wrote for a builder who played with a PS1 look.
const BUILDER_SETTINGS = {
    texture_filter: 'point',
    vertex_snap_mode: '320x240',
    enable_affine_mapping: true,
    upscaling_factor: 3,
    menu_style: 'ps1',
    enable_braid: true,
    lara_outfit: 'tr3_gym',
    language: 'en',
    backend: 'controller',
    is_fullscreen: true,
    width: 1280,
    fs_width: 1920,
    keyboard_layout: 0,
    input: { keyboard: {}, controller: {}, touch: {} },
    assault_stats: { entries: [], total_attempts: 0 },
    enable_fps_counter: true,
};

// A game laid out as a whole TRX 1.10 is, as Temple of Orca's archive is:
// TRX.exe and cfg/ above games/tr3/, which holds the game and its audio.
function wholeTRX(extra: MappedFile[] = [], flow: Record<string, unknown> = {}): MappedFile[] {
    return [
        { path: 'CAC/TRX.exe', data: executable('TRX 1.10.2-304-g1f5f941') },
        { path: 'CAC/cfg/TR3X.json5', data: json(BUILDER_SETTINGS) },
        { path: 'CAC/cfg/TR2X.json5', data: json({ texture_filter: 'bilinear' }) },
        { path: 'CAC/games/tr3/gameflow.json5', data: json({
            title: { path: 'title.tr2', sequence: [{ type: 'exit_to_title' }] },
            injections: ['lara_outfits.bin'],
            levels: [{ path: 'antarc.tr2', lara_outfit: 'tr3_antarctica_beta', sequence: [{ type: 'loop_game' }] }],
            ...flow,
        }) },
        { path: 'CAC/games/tr3/levels/title.tr2', data: TR3_LEVEL },
        { path: 'CAC/games/tr3/levels/antarc.tr2', data: TR3_LEVEL },
        { path: 'CAC/games/tr3/audio/cdaudio.wad', data: new Uint8Array(16) },
        ...extra,
    ];
}

describe('the settings a game came with', () => {
    it('are kept for its players to start from, from the engine cfg/ above the game', async () => {
        const { read, notes } = await convert(wholeTRX(), 'custom-look');
        const settings = JSON.parse(read('starting_settings.json5')!) as Record<string, unknown>;
        expect(Object.fromEntries(Object.entries(settings).filter(([key]) => !LATER_DEFAULTS.has(key)))).toEqual({
            texture_filter: 'point',
            vertex_snap_mode: '320x240',
            enable_affine_mapping: true,
            upscaling_factor: 3,
            menu_style: 'ps1',
            braid_status: 'on',
            lighting_curve: 'flat',
        });
        expect(notes.join('\n')).toContain('cfg/TR3X.json5');
    });

    it("leave out the builder's machine, controls, language, records and outfit", () => {
        expect(startingSettings(JSON.stringify({ layout_1: [], cntlr_layout_2: [], touch_opacity: 0.5, x: 3, fov: 80 }), 1)).toEqual({ fov: 80 });
        expect(startingSettings(JSON.stringify({ language: 'de', width: 640 }), 1)).toBeNull();
        expect(startingSettings('{ broken', 1)).toBeNull();
    });

    // 22 games ask for a gold health bar, 3814 for the look of the PlayStation too.
    it('name the looks and colors of the bars as TRX does now', () => {
        const old = { bar_look: 'ps1', healthbar_color: 'gold', airbar_color: 'blue2', sprintbar_color: 'green2', enemy_healthbar_color: 'red', enemy_healthbar_color_allies: 'green' };
        expect(startingSettings(JSON.stringify(old), 1)).toEqual({
            bar_look: 'tr2_ps1', healthbar_color: 'brown', airbar_color: 'cyan', sprintbar_color: 'green', enemy_healthbar_color: 'red', enemy_healthbar_color_allies: 'teal',
        });
        expect(startingSettings(JSON.stringify({ bar_look: 'tr1', healthbar_color: 'gold2' }), 1)).toEqual({ bar_look: 'tr1_pc', healthbar_color: 'yellow' });
        expect(startingSettings(JSON.stringify({ bar_look: 'tr2' }), 1)).toEqual({ bar_look: 'tr2_pc' });
    });

    it('leave the green of the bars alone in settings from TRX 1.2 on, where it is no old name', () => {
        for (const config_version of [-1, 1, 2]) {
            const own = { config_version, bar_look: 'tr2_ps1', enemy_healthbar_color_allies: 'green', sprintbar_color: 'green' };
            expect(startingSettings(JSON.stringify(own), 1)).toEqual(own);
        }
    });

    // Three games hide every bar; TR1X had a setting for each.
    it('hide the bars where the builder hid each of them', () => {
        const hidden = { healthbar_showing_mode: 'never', airbar_showing_mode: 'never', enable_enemy_healthbar: false };
        expect(startingSettings(JSON.stringify(hidden), 1)).toMatchObject({ show_bars: false, enemy_healthbar_show_mode: 'never' });
        expect(startingSettings(JSON.stringify({ ...hidden, airbar_showing_mode: 'default' }), 1)).not.toHaveProperty('show_bars');
        expect(startingSettings(JSON.stringify({ enable_enemy_healthbar: true }), 1)).toEqual({ enemy_healthbar_show_mode: 'always' });
    });

    // Return To Italy - Shadoofus's Redux (3987) came with a picture fixed at 16:9.
    it("leave the shape of the picture and vertical sync to the player's screen, and say what the builder had", async () => {
        const own = (settings: object) => wholeTRX().map((file) => (file.path.endsWith('TR3X.json5') ? { ...file, data: json(settings) } : file));
        const look = { fps: 30, gamma: 1.5, text_scale: 1.4, bar_scale: 2, master_volume: 0.8 };
        const fixed = await convert(own({ aspect_mode: '16:9', enable_vsync: false, ...look }), 'custom-fixed');
        const starting = JSON.parse(fixed.read('starting_settings.json5')!);
        expect(starting).toMatchObject(look);
        for (const key of ['aspect_mode', 'enable_vsync']) expect(starting).not.toHaveProperty(key);
        expect(JSON.parse(fixed.read('device_settings.json5')!)).toEqual({ aspect_mode: '16:9', enable_vsync: false });
        const free = await convert(own({ aspect_mode: 'any', enable_vsync: true, ...look }), 'custom-free');
        expect(JSON.parse(free.read('starting_settings.json5')!)).toEqual(starting);
        expect(free.read('device_settings.json5')).toBeUndefined();
    });

    // The second version of Advent Calendar 2025 - A (Not So) Peaceful Christmas (3835) ran at double speed.
    it('have what the builder left on from testing switched off, and say so', async () => {
        const own = (settings: object) => wholeTRX().map((file) => (file.path.endsWith('TR3X.json5') ? { ...file, data: json(settings) } : file));
        const look = { fps: 30, enable_cheats: true, gamma: 1.5 };
        const left = await convert(own({ ...look, turbo_speed: 1 }), 'custom-tested');
        expect(JSON.parse(left.read('starting_settings.json5')!)).toMatchObject({ ...look, turbo_speed: 0 });
        expect(JSON.parse(left.read('device_settings.json5')!)).toEqual({ turbo_speed: 1 });
        expect(left.notes.join('\n')).toContain('left on from testing: turbo_speed.');
        // Everybody else's package stays as it was, byte for byte, or they would all be offered a new conversion.
        const off = await convert(own({ ...look, turbo_speed: 0 }), 'custom-off');
        expect(off.read('starting_settings.json5')).toBe(left.read('starting_settings.json5'));
        expect(off.read('device_settings.json5')).toBeUndefined();
        expect(off.notes.join('\n')).not.toContain('testing');
    });

    it('leave alone what a game asks for itself, in its game flow', async () => {
        const { read } = await convert(wholeTRX([], { enforced_config: { turbo_speed: 1 } }), 'custom-meant');
        expect(JSON.parse(read('gameflow.json5')!).enforced_config).toMatchObject({ turbo_speed: 1 });
    });

    // Ten archives have zeros after the last bracket, The Lost Domain (3831) for one.
    it('are read up to the first zero byte, as in TRX', async () => {
        const own = JSON.stringify({ water_color: '#0FCDFF', aspect_mode: '16:10', bar_scale: 0.8 }, null, 2);
        const { read } = await convert(wholeTRX().map((file) => (file.path.endsWith('TR3X.json5') ? { ...file, data: encoder.encode(`${own}\0\0\0`) } : file)), 'custom-zeros');
        expect(JSON.parse(read('starting_settings.json5')!)).toMatchObject({ water_color: '#0FCDFF', bar_scale: 0.8 });
        expect(JSON.parse(read('device_settings.json5')!)).toEqual({ aspect_mode: '16:10' });
    });

    it("come from Tomb1Main's commented file, under the names TRX knows them by now", () => {
        const text = '{\n    // Enables the cutscenes.\n    "enable_cine": false,\n    "enable_braid": false,\n    "fov_value": 65,\n}';
        expect(startingSettings(text, 1)).toEqual({ enable_cutscenes: false, braid_status: 'off' });
    });

    it('are left alone where a game has none', async () => {
        const files = wholeTRX().filter((f) => !f.path.endsWith('TR3X.json5')).map((f) => (f.path.endsWith('TRX.exe') ? { ...f, data: executable('TRX 1.12') } : f));
        const { read } = await convert(files, 'custom-nolook');
        expect(read('starting_settings.json5')).toBeUndefined();
    });
});

describe('settings from a TR1X, TR2X or TRX that counted or named them another way', () => {
    const started = (settings: string | Record<string, unknown>, gameVersion = 1) => startingSettings(typeof settings === 'string' ? settings : JSON.stringify(settings), gameVersion);

    it('turn volumes from 0 to 10 into those from 0 to 1, and leave the one over all others out of the way (TRCustoms 3573, 3754, 3777)', () => {
        expect(started('{ "music_volume": 3, "sound_volume": 5 }')).toEqual({
            sound_volume: 0.5, music_volume: 0.3, master_volume: 1, ambient_volume: 0.3, cutscene_volume: 0.3, fmv_volume: 0.5,
        });
        // One of ten, and not all of it.
        expect(started('{\n  "sound_volume": 1,\n  "music_volume": 1\n}')).toMatchObject({ sound_volume: 0.1, music_volume: 0.1 });
        // TR2X played the music of cutscenes at full.
        expect(started('{ "music_volume": 6, "sound_volume": 6 }', 2)).toMatchObject({ music_volume: 0.6, master_volume: 1, cutscene_volume: 1 });
    });

    it('keep volumes from 0 to 1 as they are, and as loud as they were (TRCustoms 3541, 3834, 3899)', () => {
        expect(started('{ "sound_volume": 0.4, "music_volume": 0.2, "inventory_music_volume": 1.0 }')).toEqual({
            sound_volume: 0.4, music_volume: 0.2, inventory_music_volume: 1, master_volume: 1, ambient_volume: 0.2, cutscene_volume: 0.2, fmv_volume: 0.4,
        });
        expect(started('{ "sound_volume": 1.0, "music_volume": 1.0 }')).toMatchObject({ sound_volume: 1, music_volume: 1, master_volume: 1 });
        const own = { sound_volume: 0.5, music_volume: 0.2, master_volume: 0.5, ambient_volume: 0.5, cutscene_volume: 0.5, fmv_volume: 0.5 };
        expect(started(own, 2)).toEqual(own);
    });

    it('say how loud the music is under water (TRCustoms 3717, 3754)', () => {
        const under = (mode: string) => started({ underwater_music_mode: mode });
        expect(under('quiet')).toEqual({ underwater_music_volume: 0.5, underwater_ambient_volume: 0.5 });
        expect(under('quiet_no_ambient')).toEqual({ underwater_music_volume: 0.5, underwater_ambient_volume: 0 });
        expect(under('none')).toEqual({ underwater_music_volume: 0, underwater_ambient_volume: 0 });
        expect(under('loud')).toBeNull();
    });

    it('show as much of a level at once (TRCustoms 3514, 3645, 3812)', () => {
        expect(started({ fov_value: 48, fov_vertical: true })).toEqual({ fov: 61 });
        expect(started({ fov_value: 71 })).toEqual({ fov: 87 });
        expect(started({ fov_value: 90, fov_vertical: false })).toEqual({ fov: 90 });
        // What TR1X started with is what TRX starts with.
        expect(started({ fov_value: 65, fov_vertical: true })).toBeNull();
        expect(started({ fov: 80, use_psx_fov: true }, 2)).toEqual({ fov: 70 });
        // The later of two names is the one that TR2X read.
        expect(started({ fov: 80, use_ps1_fov: false, use_psx_fov: true }, 2)).toEqual({ fov: 80 });
    });

    it('tell as much in the statistics (TRCustoms 3514, 3541, 3835)', () => {
        expect(started({ enable_deaths_counter: false, enable_stats_level_header: true, stat_detail_mode: 'full' })).toEqual({
            show_deaths: false, show_level_header: true, style: 'bordered', show_totals: true,
        });
        const lines = { show_time_taken: true, show_secrets: true, show_kills: true, show_crystals: false };
        const none = { show_ammo: false, show_medipacks_used: false, show_distance_travelled: false };
        expect(started({ enable_detailed_stats: true })).toEqual({ style: 'bare', show_totals: true, ...lines, show_pickups: true, ...none });
        expect(started({ enable_detailed_stats: false })).toEqual({ style: 'bare', show_totals: false, ...lines, show_pickups: true, ...none });
        expect(started({ stat_detail_mode: 'minimal' }, 2)).toEqual({
            style: 'bordered', show_totals: false, ...lines, show_pickups: false, show_ammo: true, show_medipacks_used: true, show_distance_travelled: true,
        });
    });

    it('leave out the scenes, films, demos and music the builder left out (TRCustoms 3346, 3494)', () => {
        expect(started({ disable_cine: true, disable_fmv: true, disable_demo: true, disable_music_in_menu: false, disable_music_in_inventory: true })).toEqual({
            enable_cutscenes: false, enable_fmv: false, enable_demo: false, enable_music_in_menu: true, enable_music_in_inventory: false,
        });
    });

    it('smooth textures where they did, let Lara through walls where they did, and take the guns away together only', () => {
        expect(started({ texture_filter: 1 })).toEqual({ texture_filter: 'bilinear' });
        expect(started({ texture_filter: 0 })).toEqual({ texture_filter: 'point' });
        expect(started({ enable_bilinear_filter: true })).toEqual({ texture_filter: 'bilinear' });
        expect(started({ fix_wall_jump_glitch: false })).toEqual({ wall_glitch_mode: 'tr1' });
        expect(started({ disable_shotgun: true, disable_magnums: true, disable_uzis: true })).toEqual({ disable_extra_guns: true });
        expect(started({ disable_shotgun: true, disable_magnums: false, disable_uzis: false })).toBeNull();
        expect(started({ enable_vertex_snap: true, enable_vertex_snap_at_upscale: true })).toEqual({ vertex_snap_mode: 'upscale-res' });
    });
});

// Releases bring repairs and touches that start switched on. Their builders
// never saw them in a game made before.
describe('what TRX does by itself only since a game was made', () => {
    const SINCE_1 = ['enable_spherical_fog'];
    const SINCE_3 = ['fix_wade_sprint'];
    const SINCE_11 = ['enable_swamp_sidestepping', 'enable_monkey_bar_shimmy_turn', 'fix_breakable_wall_clip', 'fix_sliding_sfx', 'enable_photo_mode_collision'];
    const SINCE_12 = ['enable_monkey_bar_edge_deflect', 'fix_falling_glitch', 'fix_enemy_route_delay', 'fix_bird_start_pos', 'enable_ambient_crossfade', 'fix_projectile_brightness', 'enable_rain_splashes'];
    const game = (program: Uint8Array, settings?: Record<string, unknown>): MappedFile[] => [
        { path: 'TRX.exe', data: program },
        { path: 'games/tr3/gameflow.json5', data: json({ levels: [{ path: 'antarc.tr2', sequence: [{ type: 'loop_game' }] }] }) },
        { path: 'games/tr3/strings.json5', data: json({ levels: [{ title: 'Antarctica' }] }) },
        { path: 'games/tr3/levels/antarc.tr2', data: TR3_LEVEL },
        ...(settings ? [{ path: 'cfg/TR3X.json5', data: json(settings) }] : []),
    ];
    const starts = async (files: MappedFile[]): Promise<Record<string, unknown>> => {
        const { read } = await convert(files, 'custom-later');
        // The light of a game made before TRX had a choice of them is in lighting.test.ts.
        return Object.fromEntries(Object.entries(JSON.parse(read('starting_settings.json5') ?? '{}') as Record<string, unknown>).filter(([key]) => key !== 'lighting_curve'));
    };
    const off = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, false]));

    it('starts switched off, by the release it was made for', async () => {
        expect(await starts(game(executable('TRX 1.0.3')))).toEqual(off([...SINCE_1, ...SINCE_3, ...SINCE_11, ...SINCE_12]));
        expect(await starts(game(executable('TRX 1.2.1')))).toEqual(off([...SINCE_3, ...SINCE_11, ...SINCE_12]));
        expect(await starts(game(executable('TRX 1.3')))).toEqual(off([...SINCE_11, ...SINCE_12]));
        expect(await starts(game(executable('TRX 1.10.2')))).toEqual(off([...SINCE_11, ...SINCE_12]));
        expect(await starts(game(executable('TRX 1.11.1')))).toEqual(off(SINCE_12));
        expect(await starts(game(executable('TRX 1.12')))).toEqual({});
        expect(await starts(game(executable('TRX 1.13')))).toEqual({});
    });

    it('starts as the builder had it, where their settings file says', async () => {
        const settings = await starts(game(executable('TRX 1.11.1'), { enable_rain_splashes: true, 'audio.enable_ambient_crossfade': true, fix_sliding_sfx: true }));
        expect(settings).toMatchObject({ enable_rain_splashes: true, 'audio.enable_ambient_crossfade': true, fix_sliding_sfx: true, fix_bird_start_pos: false });
        expect(settings.enable_ambient_crossfade).toBeUndefined();
    });

    it('goes by what the program knows, for a build between two releases', async () => {
        const program = Uint8Array.from([...executable('TRX 1.11.1-57-g1f5f941'), ...encoder.encode('visuals.enable_rain_splashes\0gameplay.fix_bird_start_pos\0')]);
        expect(await starts(game(program))).toEqual(off(SINCE_12.filter((key) => key !== 'enable_rain_splashes' && key !== 'fix_bird_start_pos')));
        // One of the release before knows nothing of the one after the next.
        const older = Uint8Array.from([...executable('TRX 1.10.2-304-g1f5f941'), ...encoder.encode('audio.fix_sliding_sfx\0')]);
        expect(await starts(game(older))).toEqual(off([...SINCE_11.filter((key) => key !== 'fix_sliding_sfx'), ...SINCE_12]));
    });

    it('starts switched off in a game for TR1X, TR2X or Tomb1Main, as they had none of it', async () => {
        const files: MappedFile[] = [
            { path: 'TR1X.exe', data: executable('TR1X 4.15.1') },
            { path: 'cfg/tr1/gameflow.json5', data: json({ levels: [{ path: 'data/a.phd', sequence: [{ type: 'loop_game' }] }] }) },
            { path: 'data/a.phd', data: Uint8Array.from([0x20, ...new Uint8Array(63)]) },
        ];
        expect(await starts(files)).toEqual(off([...SINCE_1, ...SINCE_3, ...SINCE_11, ...SINCE_12]));
    });

    it('stays as TRX has it in a game for an original program', async () => {
        const files: MappedFile[] = [
            { path: 'tomb3.exe', data: Uint8Array.from([0x4d, 0x5a]) },
            { path: 'data/antarc.tr2', data: TR3_LEVEL },
        ];
        expect(Object.keys(await starts(files)).filter((key) => LATER_DEFAULTS.has(key))).toEqual([]);
    });
});

describe('the outfit picked in the settings a game came with', () => {
    const other = (name: string): MappedFile => ({ path: `CAC/games/tr3/levels/${name}`, data: TR3_LEVEL });
    const levels = [
        { path: 'house.tr2', type: 'gym', lara_outfit: 'tr3_gym', sequence: [{ type: 'loop_game' }] },
        { path: 'antarc.tr2', lara_outfit: 'tr3_antarctica_beta', sequence: [{ type: 'loop_game' }, { type: 'play_cutscene', cutscene_id: 0 }, { type: 'level_complete' }] },
        { path: 'shore.tr2', lara_outfit: 'tr3_south_pacific', sequence: [{ type: 'loop_game' }, { type: 'level_complete' }] },
    ];
    const worn = async (settings: object, flow: Record<string, unknown> = {}, extra: MappedFile[] = []) => {
        const files = wholeTRX([other('title.tr2'), other('house.tr2'), ...extra], { levels, ...flow }).map((file) => (file.path.endsWith('TR3X.json5') ? { ...file, data: json({ ...BUILDER_SETTINGS, ...settings }) } : file));
        const { read, notes } = await convert(files, 'custom-worn', true);
        const { title, levels: out } = JSON.parse(read('gameflow.json5')!) as { title: { lara_outfit?: string }; levels: { lara_outfit?: string }[] };
        return { title: title.lara_outfit, levels: out.map((level) => level.lara_outfit), settings: read('starting_settings.json5')!, notes };
    };

    it('is on her in every level the game brings, and in none of the original (TRCustoms 3951, 3959)', async () => {
        const { title, levels: out, settings, notes } = await worn({ lara_outfit: 'tr3_classic' });
        expect(title).toBe('tr3_classic');
        expect(out).toEqual(['tr3_classic', 'tr3_classic', 'tr3_south_pacific']);
        // As a setting it would be the player's own.
        expect(settings).not.toContain('outfit');
        expect(notes.filter((note) => note.includes('outfit tr3_classic'))).toHaveLength(1);
    });

    it('may be one the game brings itself (TRCustoms 3986)', async () => {
        const own = { outfits: { tr3_classic: { name_gs: 'LARA_OUTFIT_TR3_CLASSIC', mesh_object: 'lara_skin_swap_40' }, green: { name_gs: 'GREEN', mesh_object: 'lara_skin_swap_40' } } };
        const outfits = { path: 'CAC/games/tr3/outfits.json5', data: json(own) };
        expect((await worn({ lara_outfit: 'green' }, {}, [outfits])).levels[1]).toBe('green');
    });

    it('is what each level asks for where TRX does not know it, the game forces one, or nobody picked any (TRCustoms 3976)', async () => {
        const asked = levels.map((level) => level.lara_outfit);
        expect((await worn({ lara_outfit: 'of_another_game' })).levels).toEqual(asked);
        expect((await worn({ lara_outfit: 'tr3_classic' }, { enforced_config: { lara_outfit: 'tr3_catsuit' } })).levels).toEqual(asked);
        expect((await worn({ lara_outfit: undefined })).levels).toEqual(asked);
    });
});

describe('the outfits a game is laid out by', () => {
    // TRX 1.12 moved every gun four places on in the outfit objects; the
    // file TRX 1.10.2-304-g1f5f941 shipped still has them where it had.
    const OWN_OUTFITS = {
        outfits: {
            tr3_antarctica_beta: { name_gs: 'dynamic/enums/lara_outfit/tr3_antarctica_beta', mesh_object: 'O_LARA_SKIN_SWAP_21', gun_map: 0 },
        },
        gun_maps: [{ LGT_PISTOLS: { hand_r: 45, hand_l: 46, thigh_r: 3, thigh_l: 4 } }],
    };

    it('stay the game\'s own where it brings outfit objects of its own', async () => {
        const { read, notes } = await convert(wholeTRX([
            { path: 'CAC/cfg/outfits.json5', data: json(OWN_OUTFITS) },
            { path: 'CAC/games/tr3/injections/lara_outfits.bin', data: encoder.encode('TRXJ the builder\'s own objects') },
        ]), 'custom-ownobjects');
        const outfits = JSON.parse(read('outfits.json5')!);
        expect(outfits.gun_maps[0].pistols).toEqual({ hand_r: 45, hand_l: 46, thigh_r: 3, thigh_l: 4 });
        expect(outfits.outfits.tr3_antarctica_beta.mesh_object).toBe('lara_skin_swap_21');
        expect(notes.join('\n')).toContain('outfit objects of its own');
    });

    it("stay the game's own where its levels bring them, whatever a level it does not have gets", async () => {
        // Winston in Trouble AGAIN: TRX's stock game flow with lara_outfits.bin
        // taken out, except in the training house, which the game does not bring.
        const own = { ...OWN_OUTFITS, extra_meshes: { EXTRA_MESH_OAR: 36, EXTRA_MESH_GLASSES: 39 } };
        const { read, notes } = await convert(wholeTRX([{ path: 'CAC/cfg/outfits.json5', data: json(own) }], {
            injections: ['font.bin'],
            levels: [
                { path: 'house.tr2', type: 'gym', lara_outfit: 'tr3_gym', injections: ['lara_outfits.bin'], sequence: [{ type: 'loop_game' }] },
                { path: 'antarc.tr2', lara_outfit: 'tr3_antarctica_beta', sequence: [{ type: 'loop_game' }] },
            ],
        }), 'custom-ownlevels');
        const outfits = JSON.parse(read('outfits.json5')!);
        expect(outfits.outfits.tr3_antarctica_beta.mesh_object).toBe('lara_skin_swap_21');
        // TRX 1.4 told two kinds of sunglasses apart, and starts no game that says otherwise.
        expect(outfits.extra_meshes).toEqual({ oar: 36, glasses_opaque: 39, glasses_transparent: 39 });
        expect(notes.join('\n')).toContain('its levels carry their own outfits');
    });

    it("give way to TRX's where a level the game brings gets TRX's objects", async () => {
        const { read } = await convert(wholeTRX([{ path: 'CAC/cfg/outfits.json5', data: json(OWN_OUTFITS) }]), 'custom-trxobjects');
        expect(read('outfits.json5')).toBeUndefined();
    });

    it("know TRX's own files from the development builds builders play too", () => {
        // lara_outfits.bin and outfits.json5 as TRX 1.10.2-304-g1f5f941 had them,
        // which no release did.
        expect(STOCK_BLOBS['lara_outfits.bin']).toContain('0654150e165e95f9');
        expect(STOCK_BLOBS['outfits.json5']).toContain('02f456767b1f9876');
    });
});

describe("the engine's own strings a builder edited", () => {
    const BASE_STRINGS = {
        dynamic: { config_presets: { tr3_pc: 'TR3 PC', tr3_ps1: 'True PS1', my_look: 'My Look' } },
        objects: { key_item_1: { name: 'Secret Passage Key' }, key_item_2: { name: 'Rusty Key' }, puzzle_item_1: { name: 'Puzzle Item 1' } },
    };
    const GAME_STRINGS = { objects: { key_item_2: { name: 'Gate Key' } }, levels: [{ title: 'Antarctica' }] };

    it("go into the game's strings, where its own say nothing else", async () => {
        const { read, notes } = await convert(wholeTRX([
            { path: 'CAC/cfg/base_strings.json5', data: json(BASE_STRINGS) },
            { path: 'CAC/cfg/base_strings-fr.json5', data: json({ objects: { key_item_1: { name: 'Clé du passage' } } }) },
            { path: 'CAC/games/tr3/strings.json5', data: json(GAME_STRINGS) },
        ]), 'custom-strings');
        const strings = JSON.parse(read('strings.json5')!);
        expect(strings.objects.key_item_1.name).toBe('Secret Passage Key');
        expect(strings.dynamic.config_presets).toEqual({ tr3_ps1: 'True PS1' });
        // The game's own name wins, as it did over the engine's on the builder's TRX.
        expect(strings.objects.key_item_2.name).toBe('Gate Key');
        // Texts some TRX shipped, and strings no TRX has now, stay out.
        expect(strings.objects.puzzle_item_1).toBeUndefined();
        expect(strings.levels).toEqual([{ title: 'Antarctica' }]);
        expect(JSON.parse(read('strings-fr.json5')!).objects.key_item_1.name).toBe('Clé du passage');
        expect(notes.join('\n')).toContain('"Secret Passage Key"');
    });
});

describe('the settings presets a game came with', () => {
    const preset = (name: string, config: Record<string, unknown>) => json({ name_gs: `dynamic/config_presets/${name}`, config });

    it("replace TRX's when the builder made them their own, named as the builder named them", async () => {
        const { read, notes } = await convert(wholeTRX([
            { path: 'CAC/cfg/presets/tr3-pc.json5', data: preset('tr3_pc', { texture_filter: 'point', enable_vertex_snap: true }) },
            { path: 'CAC/cfg/presets/my-look.json5', data: preset('my_look', { upscaling_factor: 3 }) },
            { path: 'CAC/cfg/base_strings.json5', data: json({ dynamic: { config_presets: { tr3_pc: 'True PS1', my_look: 'My Look' } } }) },
        ]), 'custom-presets');
        expect(JSON.parse(read('presets/tr3-pc.json5')!)).toEqual({
            name_gs: 'dynamic/config_presets/tr3_pc',
            config: { texture_filter: 'point', vertex_snap_mode: '320x240' },
        });
        expect(JSON.parse(read('presets/my-look.json5')!).config).toEqual({ upscaling_factor: 3 });
        expect(JSON.parse(read('strings.json5')!).dynamic.config_presets).toEqual({ tr3_pc: 'True PS1', my_look: 'My Look' });
        expect(notes.join('\n')).toContain('Kept the 2 settings presets');
    });

    it('stay out where an archive has none', async () => {
        const { read } = await convert(wholeTRX(), 'custom-nopresets');
        expect(read('presets/tr3-pc.json5')).toBeUndefined();
    });
});

// Temple of Orca's game flow hides nearly every setting, the touch controls'
// among them, which on a phone are the only controls there are.
describe("the touch controls' settings", () => {
    it('stay in the settings menu and the player\'s hands, whatever the game flow hides or enforces', async () => {
        const { read, notes } = await convert(wholeTRX([], {
            hidden_config: ['backend', 'save_crystal_mode', 'enable_touch_controls', 'input.touch_opacity', 'touch_button_scale', 'touch_dpad_scale', 'touch_dpad_deadzone', 'touch_layout', 'texture_filter'],
            enforced_config: { enable_touch_controls: false, 'input.backend': 'keyboard', touch_opacity: 0.5, save_crystal_mode: 'off' },
        }), 'custom-touch');
        const gameflow = JSON.parse(read('gameflow.json5')!);
        expect(gameflow.hidden_config).toEqual(['save_crystal_mode', 'texture_filter']);
        expect(gameflow.enforced_config).toEqual({ save_crystal_mode: 'off' });
        expect(notes.join('\n')).toContain('Left 10 touch control settings');
    });

    it("are left out of a builder's settings presets", async () => {
        const { read } = await convert(wholeTRX([
            { path: 'CAC/cfg/presets/my-look.json5', data: json({ name_gs: 'dynamic/config_presets/my_look', config: { upscaling_factor: 3, enable_touch_controls: false, touch_opacity: 0.2 } }) },
        ]), 'custom-touch-presets');
        expect(JSON.parse(read('presets/my-look.json5')!).config).toEqual({ upscaling_factor: 3 });
    });

    it('leave a game flow that hides and enforces none of them as it was', async () => {
        const { read, notes } = await convert(wholeTRX([], { hidden_config: ['save_crystal_mode'], enforced_config: { save_crystal_mode: 'off' } }), 'custom-no-touch');
        const gameflow = JSON.parse(read('gameflow.json5')!);
        expect(gameflow.hidden_config).toEqual(['save_crystal_mode']);
        expect(gameflow.enforced_config).toEqual({ save_crystal_mode: 'off' });
        expect(notes.join('\n')).not.toContain('touch control setting');
    });
});

// A level that rests on what TRX puts right: the van of "Why do you bother".
describe('a single level', () => {
    const ini = (lines: string) => ({ path: 'Game/Patches/tombati.ini', data: encoder.encode(`[Patch]\r\n; draw_distance_override = false\r\n${lines}\r\n`) });
    const distance = 'draw_distance_override = true\r\ndraw_distance_fade = 73728\r\ndraw_distance_max = 20479';
    const level = { path: 'Game/DATA/LEVEL1.PHD', data: encoder.encode('the level as its author published it') };
    const game = () => ({ path: 'games/van/gameflow.json5', data: json({ enforced_config: { enable_braid: false }, levels: [] }) });
    const settle = async (upload: MappedFile[]) => {
        const flow = game();
        const known = [{ size: level.data.length, id: await blobId(level.data), config: { fix_bridge_collision: false, enable_crawling: false }, note: 'the van' }];
        const notes = await settleSingleLevels([flow], 'van', upload, known);
        return { notes, flow: JSON.parse(decoder.decode(flow.data)), untouched: decoder.decode(flow.data) === decoder.decode(game().data) };
    };

    it('fixes the settings its game needs, beside those it had', async () => {
        const { notes, flow } = await settle([level]);
        expect(flow.enforced_config).toEqual({ enable_braid: false, fix_bridge_collision: false, enable_crawling: false });
        expect(flow.fog_start).toBeUndefined();
        expect(notes).toEqual(['the van']);
    });

    it('is seen as far as its author set it', async () => {
        const { flow } = await settle([level, ini(distance)]);
        expect([flow.fog_start, flow.fog_end]).toEqual([72, 80]);
    });

    it('leaves every other game alone', async () => {
        const other = { path: level.path, data: encoder.encode('the level as its author published 1t') };
        expect(other.data.length).toBe(level.data.length);
        const { notes, untouched } = await settle([other, ini(distance)]);
        expect(untouched).toBe(true);
        expect(notes).toEqual([]);
    });

    it('reads the view distance of tombati.ini', () => {
        expect(viewDistance('draw_distance_override = true\ndraw_distance_fade = 12288\ndraw_distance_max = 20480')).toEqual({ fog_start: 12, fog_end: 20 });
        expect(viewDistance('draw_distance_override = false\ndraw_distance_fade = 73728\ndraw_distance_max = 81920')).toBeNull();
        expect(viewDistance('draw_distance_override = true')).toBeNull();
    });

    it('names Why do you bother', () => {
        expect(SINGLE_LEVELS.map((known) => [known.size, known.id, known.config])).toEqual([[1631157, '4e19e41056257b66', { fix_bridge_collision: false, enable_crawling: false }]]);
    });
});
