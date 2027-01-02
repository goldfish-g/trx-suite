// Games made for TR1X 4.14, TR2X 1.4 and TRX up to 1.4 kept their game flow
// and strings in cfg/<game>/, and TRX's catalogs beside them in cfg/; since
// TRX 1.5 a game keeps them in a directory of its own. The converter moves
// them there and names the files they list the way TRX looks them up now.
// Settings a game enforces by an older name take their current one.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const json = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value));

// Level files: their version is all the converter reads here.
function level(version: number): Uint8Array {
    const data = new Uint8Array(64);
    new DataView(data.buffer).setUint32(0, version, true);
    return data;
}
const TR1_LEVEL = level(0x20);
const TR2_LEVEL = level(0x2d);

// A Windows executable, as far as its version resource goes.
function executable(version: string): Uint8Array {
    const utf16 = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
    return Uint8Array.from([0x4d, 0x5a, 0, 0, ...utf16('ProductVersion\0'), 0, 0, ...utf16(version), 0, 0, 0, 0]);
}

async function convert(files: MappedFile[], mod: string, fetchBase = false) {
    const version = Number(detectGameVersion(files));
    const { mapped } = processFiles(files, mod);
    const flow = await setupCustomGameflow(mapped, mod, version, false, 'Test');
    const { files: out, notes, needs } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: version, upload: files, fetchBase });
    const byPath = new Map(out.map((file) => [file.path, file.data]));
    const read = (name: string) => {
        const data = byPath.get(`games/${mod}/${name}`);
        return data === undefined ? undefined : decoder.decode(data);
    };
    return { byPath, notes, needs, read, gameflow: JSON.parse(read('gameflow.json5') ?? 'null') };
}

// A TR2 game laid out for TRX 1.0, as the Advent Calendar 2025's "A (Not So)
// Peaceful Christmas" is, made with a TRX built before 1.0.
function trx10Game(exe: string, extra: Record<string, unknown> = {}): MappedFile[] {
    return [
        { path: 'Game/TRX.exe', data: executable(exe) },
        { path: 'Game/cfg/tr2/gameflow.json5', data: json({
            main_menu_picture: 'data/images/Title.png',
            savegame_fmt_legacy: 'savegame.%d',
            demo_delay: 9999,
            secret_track: 43,
            enforced_config: { enable_braid: true, enable_game_modes: false, enable_loading_screens: true },
            hidden_config: ['enable_braid', 'enable_game_modes', 'enable_cheats'],
            title: { path: 'data/Title.tr2', music_track: 42, sequence: [{ type: 'exit_to_title' }] },
            sfx_path: 'data/main.sfx',
            injections: ['data/injections/pda_model.bin'],
            levels: [{
                path: 'data/Croft_Manor.tr2',
                music_track: 44,
                sequence: [
                    { type: 'loading_screen', path: 'data/images/Croft Manor.png' },
                    { type: 'loop_game' },
                    { type: 'level_stats' },
                ],
                ...extra,
            }],
            fmvs: [{ path: 'data/PSX_Start.avi', legal: true }],
        }) },
        { path: 'Game/cfg/tr2/strings.json5', data: json({ levels: [{ title: 'Croft Manor' }] }) },
        { path: 'Game/cfg/tr1-level/gameflow.json5', data: json({ levels: [] }) },
        { path: 'Game/data/Title.tr2', data: TR2_LEVEL },
        { path: 'Game/data/Croft_Manor.tr2', data: TR2_LEVEL },
        { path: 'Game/data/images/title.png', data: new Uint8Array([1]) },
        { path: 'Game/data/images/Croft Manor.png', data: new Uint8Array([1]) },
        { path: 'Game/data/main.sfx', data: new Uint8Array([1]) },
        { path: 'Game/music/42.mp3', data: new Uint8Array([1]) },
    ];
}

describe('a game made for TRX 1.0 to 1.4', () => {
    it('keeps its own game flow, title and music, with its files named as TRX looks them up', async () => {
        const mod = 'custom-trx10';
        const { gameflow, read, notes } = await convert(trx10Game('TRX 0.0-18-g3cde9d3'), mod);
        expect(gameflow.title).toMatchObject({ path: 'title.tr2', music_track: 42 });
        // The picture is title.png, which the game named Title.png.
        expect(gameflow.main_menu_picture).toBe('title.png');
        expect(gameflow.sfx_path).toBe('main.sfx');
        expect(gameflow.levels).toHaveLength(1);
        expect(gameflow.levels[0].path).toBe('croft_manor.tr2');
        expect(gameflow.levels[0].music_track).toBe(44);
        expect(gameflow.levels[0].sequence[0]).toMatchObject({ type: 'loading_screen', path: 'croft manor.png' });
        expect(gameflow.fmvs).toEqual([{ path: 'psx_start.avi', legal: true }]);
        expect(gameflow.extends).toBe('tr2');
        // What TRX 1.0 dropped, and the settings it made the player's.
        expect(gameflow.savegame_fmt_legacy).toBeUndefined();
        expect(gameflow.secret_track).toBeUndefined();
        expect(gameflow.demo_delay).toBeUndefined();
        expect(gameflow.enforced_config.demo_delay).toBe(9999);
        expect(JSON.parse(read('strings.json5')!).levels[0].title).toBe('Croft Manor');
        expect(notes.join('\n')).toContain('Made for TRX 1.0 (TRX 0.0-18-g3cde9d3)');
    });

    it('dresses Lara in what her levels carry before TRX 1.2 had outfits', async () => {
        const mod = 'custom-trx10-outfit';
        const { gameflow, read } = await convert(trx10Game('TRX 1.0.3'), mod);
        expect(gameflow.levels[0].lara_outfit).toBe('level_default');
        expect(JSON.parse(read('outfits.json5')!).outfits.level_default).toBeDefined();
        // TRX's own Winston, which would take the place of the level's, is not injected.
        expect(gameflow.injections).not.toContain('winston_model.bin');
    });

    it('keeps the outfits a game made for TRX 1.2 or later gave', async () => {
        const mod = 'custom-trx13';
        const { gameflow, notes } = await convert(trx10Game('TRX 1.3.1', { lara_outfit: 'tr2_classic' }), mod);
        expect(gameflow.levels[0].lara_outfit).toBe('tr2_classic');
        expect(notes.join('\n')).toContain('Made for TRX 1.3');
    });

    it('enforces its settings by their current names', async () => {
        const { gameflow } = await convert(trx10Game('TRX 1.0'), 'custom-settings');
        expect(gameflow.enforced_config).toMatchObject({ braid_status: 'on', game_modes_policy: 'never', loading_screens: 'always' });
        expect(gameflow.enforced_config.enable_braid).toBeUndefined();
        expect(gameflow.enforced_config.enable_loading_screens).toBeUndefined();
        expect(gameflow.hidden_config).toEqual(['braid_status', 'game_modes_policy', 'enable_cheats']);
    });
});

// TRX looks for a game in cfg/<game>/ to this day where the archive has no
// games/, and takes its lists from there before the ones in cfg/. Shadoofus's
// Return To Italy Remake (TRCustoms 3987, TRX 1.12) has the number of its
// secret's chime in one.
describe('the lists a game keeps beside its game flow in cfg/<game>/', () => {
    const game = (exe: string, files: Record<string, string>) => [
        ...trx10Game(exe),
        ...Object.entries(files).map(([path, text]) => ({ path: `Game/${path}`, data: encoder.encode(text) })),
    ];
    // TRX takes the last line that names a track.
    const track = (list: string | undefined, name: string) => list?.split('\n').findLast((line) => line.split(',')[1]?.trim() === name)?.split(',')[0];

    it('are the game\'s, before the engine\'s own in cfg/', async () => {
        const { read } = await convert(game('TRX 1.12', { 'cfg/tr2/catalog_music.csv': '4, secret\n', 'cfg/catalog_music.csv': '6, secret\n' }), 'custom-lists');
        expect(track(read('catalog_music.csv'), 'secret')).toBe('4');
    });

    it('count since TRX 1.3, as the releases before took those in cfg/', async () => {
        for (const [exe, number] of [['TRX 1.2.1', '6'], ['TRX 1.3', '4']]) {
            const { read } = await convert(game(exe!, { 'cfg/tr2/catalog_music.csv': '4, secret\n', 'cfg/catalog_music.csv': '6, secret\n' }), 'custom-lists');
            expect(track(read('catalog_music.csv'), 'secret'), exe).toBe(number);
        }
    });

    it('keep their number where TRX has another track there, further up its list', async () => {
        const { read } = await convert(game('TRX 1.12', { 'cfg/tr2/catalog_music.csv': '18, reveal_1\n' }), 'custom-lists');
        expect(track(read('catalog_music.csv'), 'reveal_1')).toBe('18');
        expect(read('catalog_music.csv')).not.toContain('tr2_gym_hint_14');
    });

    it('leave those of the games the engine shipped with', async () => {
        const { byPath } = await convert(game('TRX 1.12', { 'cfg/tr1-level/catalog_music.csv': '4, secret\n' }), 'custom-lists');
        expect(byPath.has('games/custom-lists/catalog_music.csv')).toBe(false);
    });
});

describe('the poses of the photo mode', () => {
    const poses = (offset: number) => encoder.encode(JSON.stringify([{ offset: [0, offset, 0], rots: [] }]));
    const laidOut = (files: MappedFile[]): MappedFile[] => [
        { path: 'TRX.exe', data: executable('TRX 1.10') },
        { path: 'games/demo/gameflow.json5', data: json({ engine: 2, extends: 'tr2', levels: [{ path: 'a.tr2', sequence: [{ type: 'loop_game' }] }] }) },
        { path: 'games/demo/strings.json5', data: json({ levels: [{ title: 'A' }] }) },
        { path: 'games/demo/levels/a.tr2', data: TR2_LEVEL },
        ...files,
    ];

    it('come along where the builder made some (TRCustoms 3976), in either layout', async () => {
        const old = await convert([...trx10Game('TRX 1.3.1'), { path: 'Game/cfg/poses.json5', data: poses(1) }], 'custom-poses');
        expect(JSON.parse(old.read('poses.json5')!)[0].offset[1]).toBe(1);
        const now = await convert(laidOut([{ path: 'cfg/poses.json5', data: poses(2) }]), 'custom-poses');
        expect(JSON.parse(now.read('poses.json5')!)[0].offset[1]).toBe(2);
    });

    it('are those of the game\'s own directory where it has any', async () => {
        const { read } = await convert(laidOut([{ path: 'cfg/poses.json5', data: poses(2) }, { path: 'games/demo/poses.json5', data: poses(3) }]), 'custom-poses');
        expect(JSON.parse(read('poses.json5')!)[0].offset[1]).toBe(3);
    });
});

describe('a TR1X game', () => {
    const legacyLevel = (file: string) => ({ file, type: 'normal', music: 0, sequence: [{ type: 'loop_game' }] });

    it('takes the game flow of cfg/tr1/ that TR1X 4.14 and later read, over an older one and the lone-level game beside it', async () => {
        const mod = 'custom-tr1x415';
        const { gameflow } = await convert([
            { path: 'TR1X.exe', data: executable('TR1X 4.15.1-228-b2a47285e') },
            { path: 'cfg/TR1X_gameflow.json5', data: json({ levels: [legacyLevel('data/old.phd')] }) },
            { path: 'cfg/tr1/gameflow.json5', data: json({ levels: [legacyLevel('data/new.phd')] }) },
            { path: 'cfg/tr1/strings.json5', data: json({ levels: [{ title: 'The New One' }] }) },
            { path: 'cfg/tr1-level/gameflow.json5', data: json({ levels: [{ path: 'data/level.phd', type: 'normal' }] }) },
            { path: 'data/old.phd', data: TR1_LEVEL },
            { path: 'data/new.phd', data: TR1_LEVEL },
        ], mod);
        expect(gameflow.levels.map((l: { path: string }) => l.path)).toEqual(['new.phd']);
        expect(gameflow.levels[0].lara_outfit).toBe('level_default');
    });

    it.each([['TR1X 4.1.2', 'level1.phd'], ['T1M 2.16', 'caves.phd'], [null, 'level1.phd']])('takes the game flow its own engine read where it carries one of each name (%s)', async (engine, path) => {
        const { gameflow } = await convert([
            ...(engine === null ? [] : [{ path: engine.startsWith('T1M') ? 'Tomb1Main.exe' : 'TR1X.exe', data: executable(engine) }]),
            { path: 'cfg/Tomb1Main_gameflow.json5', data: json({ levels: [legacyLevel('data/caves.phd')] }) },
            { path: 'cfg/TR1X_gameflow.json5', data: json({ levels: [legacyLevel('data/level1.phd')] }) },
            { path: 'data/caves.phd', data: TR1_LEVEL },
            { path: 'data/level1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-two');
        expect(gameflow.levels.map((l: { path: string }) => l.path)).toEqual([path]);
    });

    it('leaves out the events TRX no longer knows, as it refuses a game that has one', async () => {
        const events = (...types: string[]) => types.map((type) => ({ type }));
        const { gameflow } = await convert([
            { path: 'cfg/Tomb1Main_gameflow.json5', data: json({ levels: [
                { ...legacyLevel('data/level10c.phd'), sequence: events('fix_pyramid_secret', 'start_game', 'loop_game', 'stop_game', 'level_stats') },
                { ...legacyLevel('data/cut1.phd'), type: 'cutscene', sequence: events('start_cine', 'set_cam_x', 'loop_cine', 'stop_cine') },
            ] }) },
            { path: 'data/level10c.phd', data: TR1_LEVEL },
            { path: 'data/cut1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-events');
        const types = (entry: { sequence: { type: string }[] }) => entry.sequence.map((event) => event.type);
        expect(types(gameflow.levels[0])).toEqual(['loop_game', 'level_stats']);
        expect(types(gameflow.cutscenes[0])).toEqual(['loop_game']);
    });

    it.each([
        [{ disable_cine: true }, ['loop_game', 'play_cutscene', 'level_stats', 'level_complete'], ['loop_game', 'level_complete']],
        [{ enable_cine: false }, ['loop_game', 'play_cutscene', 'level_stats', 'level_complete'], ['loop_game', 'level_complete']],
        [{ disable_cine: false }, ['loop_game', 'play_cutscene'], ['loop_game', 'level_stats', 'level_complete']],
        [{ enable_cutscenes: false }, ['loop_game', 'play_cutscene'], ['loop_game', 'level_stats', 'level_complete']],
    ])('shows the statistics after a scene its author left out before TR1X 4.10 (TRCustoms 3346, 3645, %o)', async (settings, level, scene) => {
        const events = (...types: string[]) => types.map((type) => ({ type }));
        const { gameflow } = await convert([
            { path: 'cfg/Tomb1Main.json5', data: json(settings) },
            { path: 'cfg/Tomb1Main_gameflow.json5', data: json({ levels: [
                { ...legacyLevel('data/level3b.phd'), sequence: [...events('start_game', 'loop_game', 'stop_game'), { type: 'exit_to_cine', level_id: 1 }] },
                { ...legacyLevel('data/cut1.phd'), type: 'cutscene', sequence: [...events('start_cine', 'loop_cine', 'stop_cine'), { type: 'level_stats', level_id: 0 }, { type: 'exit_to_level', level_id: 0 }] },
            ] }) },
            { path: 'data/level3b.phd', data: TR1_LEVEL },
            { path: 'data/cut1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-scenes');
        const types = (entry: { sequence: { type: string }[] }) => entry.sequence.map((event) => event.type);
        expect(types(gameflow.levels[0])).toEqual(level);
        expect(types(gameflow.cutscenes[0])).toEqual(scene);
    });

    it.each([
        ['TR1X 4.1.2', { force_game_modes: false, force_save_crystals: true }, { game_modes_policy: 'never', save_crystal_mode: 'save' }],
        ['T1M 2.16', { force_disable_game_modes: true, force_enable_save_crystals: false }, { game_modes_policy: 'never' }],
        ['TR1X 4.5', { force_game_modes: null, force_save_crystals: null }, {}],
        ['TR1X 4.7.1', { force_game_modes: true, force_save_crystals: true }, {}],
    ])('forces the game modes and save crystals as its engine did (%s, %o)', async (engine, forced, enforced) => {
        const { gameflow } = await convert([
            { path: 'TR1X.exe', data: executable(engine) },
            { path: 'cfg/TR1X_gameflow.json5', data: json({ ...forced, levels: [legacyLevel('data/level1.phd')] }) },
            { path: 'data/level1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-forced');
        const { demo_delay: _, ...rest } = gameflow.enforced_config ?? {};
        expect(rest).toEqual(enforced);
    });

    it('starts with the loading screens its game flow turned on', async () => {
        const { gameflow } = await convert([
            { path: 'cfg/TR1X_gameflow.json5', data: json({
                enforced_config: { enable_loading_screens: true, enable_enhanced_look: true, revert_to_pistols: true },
                levels: [legacyLevel('data/level1.phd')],
            }) },
            { path: 'data/level1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-loading');
        expect(gameflow.enforced_config).toMatchObject({ loading_screens: 'always', look_mode: 'unrestricted', remember_gun_status: false });
    });

    // A level of one room of one square, whose floor ends the level, with the number a builder's tool left there.
    const ending = (number: number): Uint8Array => {
        const s16 = (...values: number[]) => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
        const none = (count: number) => new Array<number>(count).fill(0);
        return Uint8Array.from([
            0x20, 0, 0, 0, ...none(4 + 4), ...s16(1), ...none(16 + 4 + 2), ...s16(1, 1), ...s16(1), ...none(6), ...none(2 + 2 + 2 + 4), // one room
            4, 0, 0, 0, ...s16(0, 0x8004, 0x3e00, 0x8000 | 7 << 10 | number), // its floor
            ...none(1000),
        ]);
    };
    // The number the converter leaves there: 0 for the next level of the list, else one more than the place of another.
    const numberIn = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset).getUint16(12 + 2 + 16 + 4 + 2 + 4 + 8 + 10 + 4 + 6, true) & 0x3ff;

    it.each([
        ['back to the first', [1, 2, 0], ['a', 'b', 'c'], { a: 0, b: 0, c: 1 }],
        ['back to the first, past levels nobody comes to', [1, 0, 3], ['a', 'b'], { a: 0, b: 1 }],
        ['over one', [2, 2, 3], ['a', 'b', 'c'], { a: 3, b: 0, c: 0 }],
        ['straight on', [1, 2, 3], ['a', 'b', 'c'], { a: 0, b: 0, c: 0 }],
    ])('leads from level to level as its list says: %s', async (_, ways, brings, numbers) => {
        const files = ['a', 'b', 'c', 'level4'];
        const { byPath, gameflow } = await convert([
            { path: 'cfg/Tomb1Main_gameflow.json5', data: json({
                levels: files.map((name, i) => ({ ...legacyLevel(`data/${name}.phd`), sequence: [{ type: 'loop_game' }, { type: 'exit_to_level', level_id: ways[i] ?? 4 }] })),
            }) },
            ...brings.map((name) => ({ path: `data/${name}.phd`, data: ending(name === 'a' ? 9 : 0) })),
        ], 'custom-tr1x-ways');
        expect(Object.fromEntries(brings.map((name) => [name, numberIn(byPath.get(`games/custom-tr1x-ways/levels/${name}.phd`)!)]))).toEqual(numbers);
        expect(gameflow.levels[0].sequence).toEqual([{ type: 'loop_game' }, { type: 'level_complete' }]);
    });

    it('goes on from the cutscene a level ends with, and takes no level of the original its list never comes to', async () => {
        const mod = 'custom-tr1x-cut-way';
        const files: MappedFile[] = [
            { path: 'cfg/Tomb1Main_gameflow.json5', data: json({ levels: [
                { ...legacyLevel('data/a.phd'), sequence: [{ type: 'loop_game' }, { type: 'exit_to_cine', level_id: 2 }] },
                legacyLevel('data/level4.phd'),
                { ...legacyLevel('data/scene.phd'), type: 'cutscene', sequence: [{ type: 'loop_cine' }, { type: 'exit_to_level', level_id: 0 }] },
            ] }) },
            { path: 'data/a.phd', data: ending(0) },
            { path: 'data/scene.phd', data: TR1_LEVEL },
        ];
        const { byPath, needs, gameflow } = await convert(files, mod, true);
        expect(numberIn(byPath.get(`games/${mod}/levels/a.phd`)!)).toBe(1);
        expect(needs.filter((need) => need.kind === 'level')).toEqual([]);
        expect(gameflow.levels[1].type).toBe('dummy');
    });

    it('forces and hides what its older settings became (TRCustoms 3733, 3800)', async () => {
        const { gameflow } = await convert([
            { path: 'cfg/TR1X_gameflow.json5', data: json({
                enforced_config: {
                    disable_magnums: true, disable_shotgun: true, disable_uzis: true, enable_detailed_stats: true, enable_deaths_counter: true,
                    fov_value: 69, fov_vertical: true, underwater_music_mode: 'full', texture_filter: 0, sound_volume: 5,
                },
                hidden_config: ['disable_magnums', 'disable_shotgun', 'disable_uzis', 'fov_value', 'enable_deaths_counter', 'enable_skybox'],
                levels: [legacyLevel('data/level1.phd')],
            }) },
            { path: 'data/level1.phd', data: TR1_LEVEL },
        ], 'custom-tr1x-enforced');
        const { enforced_config: enforced, hidden_config: hidden } = gameflow;
        expect(enforced).toMatchObject({
            disable_extra_guns: true, style: 'bare', show_totals: true, show_ammo: false, show_deaths: true,
            fov: 85, underwater_music_volume: 1, underwater_ambient_volume: 1, texture_filter: 'point', sound_volume: 0.5,
        });
        for (const gone of ['disable_shotgun', 'enable_detailed_stats', 'fov_value', 'fov_vertical', 'underwater_music_mode']) expect(enforced).not.toHaveProperty(gone);
        // How loud the rest is stays the player's.
        expect(enforced).not.toHaveProperty('master_volume');
        expect(hidden).toEqual(['disable_extra_guns', 'fov', 'show_deaths', 'enable_skybox']);
    });
});

describe('a TR2X game', () => {
    it('has its cutscenes without the camera events TRX no longer knows', async () => {
        const { gameflow } = await convert([
            { path: 'cfg/TR2X_gameflow.json5', data: json({
                levels: [{ path: 'data/wall.tr2', type: 'normal', music_track: 0, sequence: [{ type: 'loop_game' }] }],
                cutscenes: [{ path: 'data/cut1.tr2', music_track: 2, sequence: [{ type: 'set_cutscene_angle', angle: 0 }, { type: 'loop_game' }] }],
            }) },
            { path: 'data/wall.tr2', data: TR2_LEVEL },
            { path: 'data/cut1.tr2', data: TR2_LEVEL },
        ], 'custom-tr2x-cut');
        expect(gameflow.cutscenes[0].sequence).toEqual([{ type: 'loop_game' }]);
    });

    it('forces the view its formula made of the one it forces (TRCustoms 3812)', async () => {
        const forced = async (config: Record<string, unknown>) => (await convert([
            { path: 'cfg/TR2X_gameflow.json5', data: json({
                enforced_config: config,
                levels: [{ path: 'data/wall.tr2', type: 'normal', music_track: 0, sequence: [{ type: 'loop_game' }] }],
            }) },
            { path: 'data/wall.tr2', data: TR2_LEVEL },
        ], 'custom-tr2x-view')).gameflow.enforced_config;
        expect(await forced({ fov: 80, use_psx_fov: true })).toMatchObject({ fov: 70 });
        // The formula alone left the angle to the player.
        expect(await forced({ use_psx_fov: true, enable_braid: true })).not.toHaveProperty('fov');
    });

    it('keeps the monks on Lara\'s side, as tomb2.exe and TR2X had them', async () => {
        const { read } = await convert([
            { path: 'cfg/TR2X_gameflow.json5', data: json({
                levels: [{ path: 'data/monastry.tr2', type: 'normal', music_track: 0, sequence: [{ type: 'loop_game' }] }],
            }) },
            { path: 'data/monastry.tr2', data: TR2_LEVEL },
        ], 'custom-tr2x');
        // At the script's top level: the kill count runs no event.
        expect(read('scripts/monastry.lua')).toMatch(/^  if id\("monk_1"\) ~= nil then trx\.creatures\.add_ally\(id\("monk_1"\)\) end$/m);
        expect(read('scripts/_game.lua')).not.toContain('monk_1');
    });
});
