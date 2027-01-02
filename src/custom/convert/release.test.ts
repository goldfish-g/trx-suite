// What changed for a level's files from TRX 1.12 to 1.13, and that a game made
// for 1.13 itself stays as its builder made it.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { startAllies } from '../../../converter/client/src/converter/lua.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import { parseJSON5 } from '../../../converter/client/src/converter/json5.ts';
import { BASE_FILES } from '../../../converter/client/src/templates/base/index.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const TR3_LEVEL = new Uint8Array(64);
new DataView(TR3_LEVEL.buffer).setUint32(0, 0xff180038, true);

function executable(version: string): Uint8Array {
    const utf16 = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
    return Uint8Array.from([0x4d, 0x5a, 0, 0, ...utf16('ProductVersion\0'), 0, 0, ...utf16(version), 0, 0, 0, 0]);
}

async function convert(files: MappedFile[], mod: string) {
    const version = Number(detectGameVersion(files));
    const { mapped } = processFiles(files, mod);
    const flow = await setupCustomGameflow(mapped, mod, version, false, 'Test');
    const { files: out } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: version, upload: files });
    const byPath = new Map(out.map((file) => [file.path, file.data]));
    return (name: string) => {
        const data = byPath.get(`games/${mod}/${name}`);
        return data === undefined ? undefined : decoder.decode(data);
    };
}

const FLOW = {
    extends: 'tr3',
    main_menu_picture: 'title.webp',
    title: { path: 'title.tr2', sequence: [{ type: 'exit_to_title' }] },
    levels: [
        { path: 'hub.tr2', sequence: [{ type: 'loop_game' }, { type: 'level_complete' }] },
        { path: 'side.tr2', sequence: [
            { type: 'display_picture', display_time: 2 },
            { type: 'loop_game' },
            { type: 'reset_hub', level_idx: 1 },
            { type: 'level_complete' },
        ] },
    ],
};

// A game laid out as a whole TRX, as Tomb Editor builds one.
function game(release: string, files: Record<string, string>): MappedFile[] {
    const all: Record<string, string> = { 'gameflow.json5': JSON.stringify(FLOW), 'strings.json5': JSON.stringify({ levels: [{ title: 'Hub' }, { title: 'Side' }] }), ...files };
    return [
        { path: 'Engine/TRX.exe', data: executable(release) },
        ...['title', 'hub', 'side'].map((name) => ({ path: `Engine/games/tr3-custom/levels/${name}.tr2`, data: TR3_LEVEL })),
        ...Object.entries(all).map(([name, text]) => ({ path: `Engine/games/tr3-custom/${name}`, data: encoder.encode(text) })),
    ];
}

const types = (gameflow: string | undefined, index: number): string[] => JSON.parse(gameflow!).levels[index].sequence.map((event: { type: string }) => event.type);

describe('levels Lara comes back to', () => {
    it('start afresh in a game made before TRX 1.13, whose scripts set up what had been done there', async () => {
        const read = await convert(game('TRX 1.12', {}), 'custom-hub112');
        expect(types(read('gameflow.json5'), 1)).toEqual(['display_picture', 'loop_game', 'level_complete']);
    });

    it('are remembered in a game made for TRX 1.13', async () => {
        const read = await convert(game('TRX 1.13', {}), 'custom-hub113');
        expect(types(read('gameflow.json5'), 1)).toEqual(['display_picture', 'loop_game', 'reset_hub', 'level_complete']);
    });

    it('still take keys away where the game lets Lara carry them along', async () => {
        const read = await convert(game('TRX 1.12', { 'scripts/hub.lua': 'trx.rules.inventory.keep_plot_items = true\n' }), 'custom-hubkeys');
        expect(types(read('gameflow.json5'), 1)).toContain('reset_hub');
    });
});

describe("a level's own colors", () => {
    it('are hex text, as TRX since 1.11 stops at the list of channels its documentation shows', async () => {
        const levels = [
            { ...FLOW.levels[0], fog_color: [0, 0.5, 1], water_color: [0.6, 1, 1] },
            { ...FLOW.levels[1], fog_color: '#102030' },
        ];
        const read = await convert(game('TRX 1.10', { 'gameflow.json5': JSON.stringify({ ...FLOW, levels }) }), 'custom-fog');
        const [hub, side] = JSON.parse(read('gameflow.json5')!).levels;
        expect([hub.fog_color, hub.water_color, side.fog_color]).toEqual(['#0080FF', '#99FFFF', '#102030']);
    });

    // TRCustoms 3976, whose builder has see-through fog switched on.
    it('of the fog win over see-through fog in the settings, as up to TRX 1.10', async () => {
        const flows = async (engine: string, extra: Record<string, unknown> = {}) => {
            const levels = [{ ...FLOW.levels[0], fog_color: '#000000' }, { ...FLOW.levels[1], ...extra }];
            const read = await convert(game(engine, { 'gameflow.json5': JSON.stringify({ ...FLOW, levels }) }), 'custom-fog');
            return JSON.parse(read('gameflow.json5')!).levels.map((level: Record<string, unknown>) => level.fog_transparency);
        };
        expect(await flows('TRX 1.10')).toEqual([false, undefined]);
        expect(await flows('TRX 1.10', { fog_color: '#102030', fog_transparency: true })).toEqual([false, true]);
        expect(await flows('TRX 1.11')).toEqual([undefined, undefined]);
    });
});

describe("Lara's allies in a builder's script", () => {
    const ally = 'trx.creatures.add_ally(trx.catalog.objects.monkey)';

    it('are found where the start of the level is sure to name them', () => {
        expect(startAllies(`trx.events.on_game_start(function()\n  ${ally}\n  trx.creatures.add_ally_target(trx.catalog.objects.tiger)\nend)`))
            .toEqual([ally, 'trx.creatures.add_ally_target(trx.catalog.objects.tiger)']);
        expect(startAllies(`trx.events.before_level_file(function(level)\n  for i = 1, 2 do print(i) end\n  ${ally}\nend)`)).toEqual([ally]);
    });

    it('are left alone where they depend on something, or a later moment names them', () => {
        expect(startAllies(`trx.events.on_game_start(function(is_save)\n  if is_save then ${ally} end\nend)`)).toEqual([]);
        expect(startAllies(`trx.events.on_game_start(function(is_save)\n  if is_save then return end\n  ${ally}\nend)`)).toEqual([]);
        expect(startAllies(`trx.events.on_pickup(function()\n  ${ally}\nend)`)).toEqual([]);
        expect(startAllies(`local function friends()\n  ${ally}\nend\ntrx.events.on_game_start(friends)`)).toEqual([]);
        expect(startAllies(`-- trx.events.on_game_start(function() ${ally} end)\nlocal s = "${ally}"`)).toEqual([]);
        // At the top level already, where the count finds them.
        expect(startAllies(ally)).toEqual([]);
    });

    it('are named before the level starts in a game made before TRX 1.13, on the line that was there', async () => {
        const script = `-- Friends\ntrx.events.on_game_start(function()\n  ${ally}\nend)\n`;
        const old = (await convert(game('TRX 1.12', { 'scripts/hub.lua': script }), 'custom-ally112'))('scripts/hub.lua')!;
        expect(old.split('\n')[0]).toContain(ally);
        expect(old.split('\n').slice(1)).toEqual(script.split('\n').slice(1));
        const own = (await convert(game('TRX 1.13', { 'scripts/hub.lua': script }), 'custom-ally113'))('scripts/hub.lua')!;
        expect(own).toBe(script);
    });
});

describe('the list of all weapons', () => {
    const script = 'for _, weapon in ipairs(trx.weapons.all) do weapon.damage = 1 end\n';

    it('is the one the script was written for', async () => {
        const read = await convert(game('TRX 1.12', { 'scripts/hub.lua': script, 'scripts/side.lua': 'trx.log.info("side")\n' }), 'custom-torch112');
        expect(read('scripts/hub.lua')).toMatch(/^local trx, require = .*trx_compat"\)\(12\); for _, weapon/);
        expect(read('modules/trx_compat.lua')).toContain('TORCH');
        // A script of TRX 1.12 that does not read it needs nothing.
        expect(read('scripts/side.lua')).toBe('trx.log.info("side")\n');
    });

    it('is left to a game made for TRX 1.13', async () => {
        const read = await convert(game('TRX 1.13', { 'scripts/hub.lua': script }), 'custom-torch113');
        expect(read('scripts/hub.lua')).toBe(script);
        expect(read('modules/trx_compat.lua')).toBeUndefined();
    });
});

describe("a TR3 game's data files", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const weapons = (): any => parseJSON5(BASE_FILES['tr3/weapons.json5']!);

    it("give the M16 the sound that ends its fire's, which TRX 1.12's file lacks", async () => {
        const own = weapons();
        delete own.m16.sound.overlay;
        delete own.m16.sound.overlay_pitch;
        own.flare.ammo.box_shots = 6;
        own.uzis.damage = 7;
        const read = await convert(game('TRX 1.12', { 'weapons.json5': JSON.stringify(own) }), 'custom-m16');
        const out = JSON.parse(read('weapons.json5')!);
        expect(out.m16.sound).toEqual(weapons().m16.sound);
        // The builder's own numbers stay, and so do those of the TRX it was made with.
        expect(out.uzis.damage).toBe(7);
        expect(out.flare.ammo.box_shots).toBe(6);
    });

    it('keep the sample and object names TRX knows and the game gives', async () => {
        const read = await convert(game('TRX 1.13', {
            'catalog_samples.csv': BASE_FILES['tr3/catalog_samples.csv']!.trimEnd() + '\n700, footsteps_marble\n',
            'catalog_objects.csv': BASE_FILES['tr3/catalog_objects.csv']!.trimEnd() + '\n900, lara_start_pos\n',
        }), 'custom-names');
        expect(read('catalog_samples.csv')).toMatch(/^700, footsteps_marble$/m);
        expect(read('catalog_samples.csv')).toMatch(/^292, footsteps_old_wood$/m);
        expect(read('catalog_objects.csv')).toMatch(/^900, lara_start_pos$/m);
    });
});

describe('pictures of the game it extends', () => {
    it('show where the archive brings that game too', async () => {
        const files = game('TRX 1.13', {});
        expect(JSON.parse((await convert(files, 'custom-nopic'))('gameflow.json5')!).main_menu_picture).toBe('missing/title.webp');
        files.push({ path: 'Engine/games/tr3/images/title.webp', data: Uint8Array.from([1, 2, 3]) });
        expect(JSON.parse((await convert(files, 'custom-basepic'))('gameflow.json5')!).main_menu_picture).toBe('title.webp');
    });

    it('stay out of a title that shows its own level (TRCustoms 3985)', async () => {
        const { main_menu_picture: _, ...own } = FLOW;
        const live = JSON.parse((await convert(game('TRX 1.13', { 'gameflow.json5': JSON.stringify(own) }), 'custom-live'))('gameflow.json5')!);
        expect(live.title.path).toBe('title.tr2');
        expect(live).not.toHaveProperty('main_menu_picture');
        // Without a title level the menu keeps the original's picture.
        const { title: __, ...bare } = own;
        const none = JSON.parse((await convert(game('TRX 1.13', { 'gameflow.json5': JSON.stringify(bare) }), 'custom-notitle'))('gameflow.json5')!);
        expect(none.main_menu_picture).toMatch(/title/);
    });
});
