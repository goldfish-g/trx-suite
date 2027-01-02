// What a builder added to the scripts and the modules beside TRX: here all
// games share one TRX, so it moves into the game's own folder, and runs in
// the order TRX ran it.
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import tr3GameScript from '../../../converter/client/src/converter/lua/base/tr3_game.lua?raw';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const TR3_LEVEL = new Uint8Array(64);
new DataView(TR3_LEVEL.buffer).setUint32(0, 0xff180038, true);

// Two of TRX 1.12's own, as it ships them.
const STOCK_WEAPONS = 'require("common.weapons")\n';
const STOCK_SECRET_MUSIC = 'require("common.secret_music").setup()\n';

function executable(version: string): Uint8Array {
    const utf16 = (text: string) => Uint8Array.from([...text].flatMap((c) => [c.charCodeAt(0), 0]));
    return Uint8Array.from([0x4d, 0x5a, 0, 0, ...utf16('ProductVersion\0'), 0, 0, ...utf16(version), 0, 0, 0, 0]);
}

/** A whole TRX with a game in games/<dir>/ and these Lua files and injections beside it. */
async function convert(engine: string, beside: Record<string, string>, dir = 'tr3') {
    const text = (path: string, value: string): MappedFile => ({ path: `My Level/${path}`, data: encoder.encode(value) });
    const files: MappedFile[] = [
        { path: 'My Level/TRX.exe', data: executable(engine) },
        text(`games/${dir}/gameflow.json5`, JSON.stringify({ extends: 'tr3', levels: [{ path: 'antarc.tr2', sequence: [{ type: 'loop_game' }] }] })),
        text(`games/${dir}/strings.json5`, JSON.stringify({ levels: [{ title: 'Antarctica' }] })),
        { path: `My Level/games/${dir}/levels/antarc.tr2`, data: TR3_LEVEL },
        ...Object.entries(beside).map(([path, value]) => text(path, value)),
    ];
    const mod = 'custom-own';
    const version = Number(detectGameVersion(files));
    const { mapped } = processFiles(files, mod);
    const flow = await setupCustomGameflow(mapped, mod, version, false, 'Test');
    const { files: out, notes } = await migrateToCurrentTRX(flow, { modDir: mod, gameVersion: version, upload: files });
    const lua = Object.fromEntries(out.filter(({ path }) => /\.(lua|bin)$/.test(path)).map(({ path, data }) => [path.replace(`games/${mod}/`, ''), decoder.decode(data)]));
    return { lua, notes };
}

const own = (lua: Record<string, string>) => Object.keys(lua).filter((path) => /trx_(startup|common)/.test(path)).sort();
const list = (lua: Record<string, string>) => /ipairs\(\{ (.*) \}\)/.exec(lua['modules/trx_startup/init.lua'] ?? '')?.[1];

describe("a builder's own scripts beside TRX", () => {
    it('run before the game script, in the order TRX runs them', async () => {
        const { lua, notes } = await convert('TRX 1.12', {
            'scripts/rain.lua': 'trx.log.info("rain")\n',
            'scripts/Doors.lua': 'trx.log.info("doors")\n',
            'scripts/a gun/init.lua': 'trx.log.info("gun")\n',
            'scripts/notes.LUA': 'never run by TRX\n',
            'scripts/empty/readme.lua': 'no init.lua\n',
            'games/tr3/scripts/_game.lua': 'trx.log.info("game")\n',
        });
        // By the names as written: capitals first, folders last.
        expect(list(lua)).toBe('"1_doors", "2_rain", "3_a_gun"');
        expect(own(lua)).toEqual(['modules/trx_startup/1_doors.lua', 'modules/trx_startup/2_rain.lua', 'modules/trx_startup/3_a_gun/init.lua', 'modules/trx_startup/init.lua']);
        expect(lua['modules/trx_startup/2_rain.lua']).toBe('trx.log.info("rain")\n');
        expect(lua['scripts/_game.lua']).toBe('require(trx.mod.current.name .. ".trx_startup"); trx.log.info("game")\n');
        expect(notes).toContain("Runs what its builder added to the scripts of TRX before the game's own script: scripts/Doors.lua, scripts/rain.lua, scripts/a gun/init.lua.");
    });

    it("run before the script TRX ships, where the game has none of its own", async () => {
        for (const engine of ['TRX 1.11.1', 'TRX 1.12', 'TRX 1.13']) {
            const { lua } = await convert(engine, { 'scripts/rain.lua': 'trx.log.info("rain")\n' });
            const game = lua['scripts/_game.lua']!;
            expect(game.indexOf('.trx_startup"')).toBeGreaterThan(0);
            expect(game.indexOf('require("common.water_color").declare')).toBeGreaterThan(game.indexOf('.trx_startup"'));
        }
    });

    // The second version of TRCustoms 3835 has its heavy snow there.
    it('may be the game script with lines of their own, and an unchanged copy of it stays out', async () => {
        const snow = `${tr3GameScript}\ntrx.events.on_game_start(function()\n    trx.weather.severity = 4\nend)\n`;
        const changed = await convert('TRX 1.11.1', { 'scripts/_game.lua': snow });
        expect(list(changed.lua)).toBe('"1__game"');
        expect(changed.lua['modules/trx_startup/1__game.lua']).toContain('trx.weather.severity = 4');
        const stock = await convert('TRX 1.11.1', { 'scripts/_game.lua': tr3GameScript });
        expect(stock.lua).toEqual((await convert('TRX 1.11.1', {})).lua);
        // Beside one in the game's own folder both run, as TRX runs them.
        const both = await convert('TRX 1.11.1', { 'scripts/_game.lua': snow, 'games/tr3/scripts/_game.lua': 'trx.log.info("game")\n' });
        expect(list(both.lua)).toBe('"1__game"');
        expect(both.lua['scripts/_game.lua']).toContain('.trx_startup"); trx.log.info("game")');
    });

    it('reach the API of their release', async () => {
        const { lua } = await convert('TRX 1.11.1', { 'scripts/rain.lua': 'trx.log.info("rain")\n' });
        expect(lua['modules/trx_startup/1_rain.lua']).toBe('local trx, require = require(trx.mod.current.name .. ".trx_compat")(11); trx.log.info("rain")\n');
        expect(lua['modules/trx_compat.lua']).toBeDefined();
    });

    it('stay out where the TRX of the game did not run them', async () => {
        expect(own((await convert('TRX 1.10.2', { 'scripts/rain.lua': 'trx.log.info("rain")\n' })).lua)).toEqual([]);
        // A build on the way to 1.11 that did.
        const files = { 'scripts/rain.lua': 'trx.log.info("rain")\n' };
        expect(own((await convert('TRX 1.10.2-596-gdfeb436\0\0Running Lua startup script: %s', files)).lua)).toHaveLength(2);
    });

    it("keep only the lines added to one of TRX's own, which TRX runs as it is", async () => {
        const { lua, notes } = await convert('TRX 1.12', {
            'scripts/weapons.lua': STOCK_WEAPONS,
            'scripts/secret_music.lua': `${STOCK_SECRET_MUSIC}trx.log.info("more")\n`,
            'scripts/ammo_cycle.lua': '-- require("common.ammo_cycle").setup()\n',
        });
        expect(list(lua)).toBe('"1_secret_music"');
        expect(lua['modules/trx_startup/1_secret_music.lua']!.trim()).toBe('trx.log.info("more")');
        expect(notes).toContain("Leaves out what its builder changed in TRX's own scripts/ammo_cycle.lua, which TRX runs as it ships them.");
    });

    it('find the files of their folder', async () => {
        const { lua } = await convert('TRX 1.12', {
            'scripts/gun/init.lua': 'local aim = require(".aim")\ntrx.log.info(".aim")\ntrx.inject.declare(function() return { "gun.bin" } end)\n',
            'scripts/gun/aim.lua': 'return require ".parts.sight"\n',
            'scripts/gun/parts/sight.lua': 'return 1\n',
            'scripts/gun/gun.bin': 'TRXJ',
        });
        expect(lua['modules/trx_startup/1_gun/init.lua']).toContain('local aim = require((trx.mod.current.name .. ".trx_startup.1_gun.aim"))\ntrx.log.info(".aim")');
        expect(lua['modules/trx_startup/1_gun/aim.lua']).toBe('return require (trx.mod.current.name .. ".trx_startup.1_gun.parts.sight")\n');
        expect(lua['modules/trx_startup/1_gun/parts/sight.lua']).toBe('return 1\n');
        expect(lua['injections/gun.bin']).toBe('TRXJ');
    });
});

describe("a builder's own modules beside TRX", () => {
    it('come along where a script asks for them, with the modules those ask for', async () => {
        const { lua, notes } = await convert('TRX 1.12', {
            'games/tr3/scripts/antarc.lua': "local doors = require('common.Doors')\nrequire(\"common.timer\")\nlocal ok = pcall(require, \"common.signs\")\n",
            'modules/doors.lua': 'return require("common.tools.list")\n',
            'modules/tools/list/init.lua': 'return {}\n',
            'modules/signs.lua': 'return {}\n',
            'modules/unused.lua': 'return {}\n',
        });
        expect(own(lua)).toEqual(['modules/trx_common/doors.lua', 'modules/trx_common/signs.lua', 'modules/trx_common/tools/list/init.lua']);
        expect(lua['scripts/antarc.lua']).toBe('local doors = require((trx.mod.current.name .. ".trx_common.doors"))\nrequire("common.timer")\nlocal ok = pcall(require, (trx.mod.current.name .. ".trx_common.signs"))\n');
        expect(lua['modules/trx_common/doors.lua']).toBe('return require((trx.mod.current.name .. ".trx_common.tools.list"))\n');
        expect(lua['scripts/_game.lua']).toBeUndefined();
        expect(notes.find((note) => note.startsWith('Keeps the modules'))).toContain('modules/doors.lua');
    });

    it("are theirs too where they changed one of TRX's, for their scripts", async () => {
        const { lua } = await convert('TRX 1.12', {
            'games/tr3/scripts/antarc.lua': 'require("common.water_color")\n',
            'modules/water_color.lua': 'return { changed = true }\n',
        });
        expect(own(lua)).toEqual(['modules/trx_common/water_color.lua']);
        const { lua: untouched, notes } = await convert('TRX 1.12', { 'modules/water_color.lua': 'return { changed = true }\n' });
        expect(own(untouched)).toEqual([]);
        expect(notes).toContain("Leaves out what its builder changed in TRX's own modules/water_color.lua, which TRX runs as it ships them.");
    });

    it("are found under the name of the game's folder, which is another one here", async () => {
        const { lua } = await convert('TRX 1.12', {
            'games/mygame/scripts/antarc.lua': 'require("mygame.doors")\nrequire("tr3.quest_items")\ntrx.log.info("mygame.doors")\n',
            'games/mygame/modules/doors.lua': 'return {}\n',
        }, 'mygame');
        expect(lua['scripts/antarc.lua']).toBe('require((trx.mod.current.name .. ".doors"))\nrequire("tr3.quest_items")\ntrx.log.info("mygame.doors")\n');
    });
});
