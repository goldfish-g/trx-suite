import { describe, expect, it } from 'vitest';
import { firstRunLanguage, languagesIn, prepareStartSettings, settingsVersion, startInputFor, withStartInput, withStartingSettings } from './settings';
import type { EngineFs } from './types';

// A settings file as TRX writes it: two spaces in, keys in its own order.
const WRITTEN = `{
  "config_version": 2,
  "language": "de",
  "brightness": 1.0,
  "backend": "keyboard",
  "enable_touch_controls": true,
  "keyboard_layout": 0
}`;

describe('the device a game starts with', () => {
    it('picks the prompts, and brings the touch controls for a finger alone', () => {
        expect(startInputFor('gamepad')).toEqual({ backend: 'controller', touchControls: false });
        expect(startInputFor('touch')).toEqual({ backend: 'touch', touchControls: true });
        expect(startInputFor('keyboard')).toEqual({ backend: 'keyboard', touchControls: false });
        expect(startInputFor('mouse')).toEqual({ backend: 'keyboard', touchControls: false });
    });

    it('changes those two settings and leaves every other line as the game wrote it', () => {
        const next = withStartInput(WRITTEN, startInputFor('gamepad'), null)!;
        expect(next).toBe(WRITTEN.replace('"backend": "keyboard"', '"backend": "controller"').replace('"enable_touch_controls": true', '"enable_touch_controls": false'));
        // 1.0 stays 1.0, which JSON.stringify would have made 1.
        expect(next).toContain('"brightness": 1.0,');
    });

    it('adds them to a file that lacks them', () => {
        const next = withStartInput('{\n  "language": "fr"\n}', startInputFor('touch'), null)!;
        expect(JSON.parse(next)).toEqual({ language: 'fr', backend: 'touch', enable_touch_controls: true });
    });

    it('leaves alone a file that already says so, or that does not parse', () => {
        expect(withStartInput(WRITTEN, { backend: 'keyboard', touchControls: true }, null)).toBeNull();
        expect(withStartInput('{ broken', startInputFor('gamepad'), null)).toBeNull();
    });

    it('writes a first file with the language the game would have picked on its first run', () => {
        expect(JSON.parse(withStartInput(null, startInputFor('gamepad'), 'de')!)).toEqual({ language: 'de', backend: 'controller', enable_touch_controls: false });
        expect(JSON.parse(withStartInput(null, startInputFor('keyboard'), null)!)).toEqual({ backend: 'keyboard', enable_touch_controls: false });
    });
});

describe('the language of a first run', () => {
    const available = languagesIn(['base_strings.json5', 'base_strings-de.json5', 'base_strings-en-gb.json5', 'strings-pl.json5', 'gameflow.json5', 'base_strings-de.json5']);

    it('comes in the languages the strings files are in', () => {
        expect(available.sort()).toEqual(['de', 'en', 'en-gb', 'pl']);
    });

    it('is picked as TRX picks it', () => {
        expect(firstRunLanguage(['de-DE', 'en-US'], available)).toBe('de');
        expect(firstRunLanguage(['en-GB'], available)).toBe('en-gb');
        expect(firstRunLanguage(['en-US'], available)).toBe('en');
        // A language it lacks gives way to the next one the player reads.
        expect(firstRunLanguage(['pt-BR', 'pl'], available)).toBe('pl');
        // Only a region it has: another region of the language.
        expect(firstRunLanguage(['en-AU'], ['en-gb'])).toBe('en-gb');
        expect(firstRunLanguage(['pt-BR'], available)).toBeNull();
    });
});

describe('the settings a game came with', () => {
    // The look a builder played their level with, as the converter keeps it.
    const STARTING = JSON.stringify({ texture_filter: 'point', vertex_snap_mode: '320x240', music_volume: 0.3 }, null, 2);
    const STORAGE = '/profiles/p1/custom-3952';
    const CFG = `${STORAGE}/cfg/TR3X.json5`;
    const GAME = '/games/custom-3952/starting_settings.json5';

    function memoryFs(files: Record<string, string>): EngineFs & { files: Map<string, string> } {
        const map = new Map(Object.entries(files));
        return {
            files: map,
            mkdirTree: () => {},
            writeFile: (path, data) => void map.set(path, new TextDecoder().decode(data)),
            readFile: (path) => new TextEncoder().encode(map.get(path)),
            analyzePath: (path) => ({ exists: map.has(path) || [...map.keys()].some((key) => key.startsWith(`${path}/`)) }),
            readdir: (path) => [...map.keys()].filter((key) => key.startsWith(`${path}/`)).map((key) => key.slice(path.length + 1).split('/')[0]!),
            symlink: () => {},
            unlink: (path) => void map.delete(path),
            mount: () => ({ mount: null }),
            syncfs: () => {},
        };
    }
    const prepare = (fs: EngineFs, device: 'gamepad' | 'keyboard' = 'gamepad') =>
        prepareStartSettings(fs, { storagePath: STORAGE, engine: 3, stringsDirs: ['/games/custom-3952'], startingSettingsPath: GAME, deviceSettingsPath: GAME.replace('starting_settings', 'device_settings'), device, languages: ['de-DE'] });

    it('start a new profile, in the language the game would pick and with the starting device', () => {
        const fs = memoryFs({ [GAME]: STARTING, '/games/custom-3952/strings-de.json5': '{}' });
        prepare(fs);
        expect(JSON.parse(fs.files.get(CFG)!)).toEqual({
            language: 'de', texture_filter: 'point', vertex_snap_mode: '320x240', music_volume: 0.3,
            backend: 'controller', enable_touch_controls: false,
        });
    });

    it('go over the settings of a profile made before the level brought them, once', () => {
        const fs = memoryFs({ [GAME]: STARTING, [CFG]: WRITTEN.replace('"brightness": 1.0', '"texture_filter": "bilinear"') });
        prepare(fs, 'keyboard');
        const first = JSON.parse(fs.files.get(CFG)!);
        expect(first).toMatchObject({ language: 'de', texture_filter: 'point', vertex_snap_mode: '320x240', keyboard_layout: 0 });

        // The player turns the filter back on; their choice stays.
        fs.files.set(CFG, fs.files.get(CFG)!.replace('"point"', '"bilinear"'));
        prepare(fs, 'keyboard');
        expect(JSON.parse(fs.files.get(CFG)!).texture_filter).toBe('bilinear');
    });

    const change = (fs: ReturnType<typeof memoryFs>, path: string, values: Record<string, unknown>) =>
        fs.files.set(path, JSON.stringify({ ...JSON.parse(fs.files.get(path) ?? '{}'), ...values }, null, 2));
    const played = (fs: ReturnType<typeof memoryFs>) => JSON.parse(fs.files.get(CFG)!) as Record<string, unknown>;

    it('take the place of the earlier ones when the level brings others, but not of what the player chose', () => {
        const fs = memoryFs({ [GAME]: STARTING });
        prepare(fs);
        // The game writes its numbers its own way.
        change(fs, CFG, { texture_filter: 'bilinear', music_volume: 0.30000001 });
        change(fs, GAME, { texture_filter: 'anisotropic', music_volume: 0.5, vertex_snap_mode: '320x240' });
        prepare(fs);
        expect(played(fs)).toMatchObject({ texture_filter: 'bilinear', music_volume: 0.5, vertex_snap_mode: '320x240' });
        // And what stayed the same in the next ones is no news.
        change(fs, CFG, { vertex_snap_mode: 'off' });
        change(fs, GAME, { music_volume: 0.7 });
        prepare(fs);
        expect(played(fs)).toMatchObject({ texture_filter: 'bilinear', music_volume: 0.7, vertex_snap_mode: 'off' });
    });

    it('reach a level already played where they are new, unless the player set them', () => {
        const TRX_WRITES = { gamma: 2.5, water_color: '#80e0ff', fog_start: 22, fog_end: 30, loading_screens: 'disabled', lighting_curve: 'saturate' };
        const AUTHORS = { gamma: 5, water_color: '#4DFFFF', loading_screens: 'always' };
        const untouched = memoryFs({ [GAME]: JSON.stringify(AUTHORS, null, 2), [CFG]: JSON.stringify(TRX_WRITES, null, 2) });
        prepare(untouched);
        expect(played(untouched)).toMatchObject({ ...TRX_WRITES, ...AUTHORS });

        const chosen = memoryFs({ [GAME]: JSON.stringify(AUTHORS, null, 2), [CFG]: JSON.stringify({ ...TRX_WRITES, gamma: 3.5 }, null, 2) });
        prepare(chosen);
        expect(played(chosen)).toMatchObject({ ...AUTHORS, gamma: 3.5 });
    });

    it('come one by one to a profile that kept only the version of the earlier ones', () => {
        const EARLIER = { lighting_curve: 'flat', enable_rain_splashes: false };
        const mark = `${STORAGE}/cfg/starting_settings.version`;
        const start = (cfg: Record<string, unknown>, now: Record<string, unknown>) => {
            const fs = memoryFs({
                [GAME]: JSON.stringify(now, null, 2),
                [mark]: settingsVersion(JSON.stringify(EARLIER, null, 2)),
                [CFG]: JSON.stringify(cfg, null, 2),
            });
            prepare(fs);
            return played(fs);
        };
        // The player went back to the usual light, and that is theirs.
        const cfg = { lighting_curve: 'saturate', enable_rain_splashes: false, gamma: 2.5, music_volume: 7 };
        expect(start(cfg, { ...EARLIER, gamma: 5 })).toMatchObject({ lighting_curve: 'saturate', enable_rain_splashes: false, gamma: 5, music_volume: 7 });
        // Nobody knows which these were: what may be the player's stays.
        expect(start(cfg, { music_volume: 3, gamma: 5, texture_filter: 'point' })).toMatchObject({ music_volume: 7, gamma: 5, texture_filter: 'point' });
    });

    it('put right a contrast an earlier conversion set too low, but not one the player chose (TRCustoms 3926)', () => {
        const mark = `${STORAGE}/cfg/starting_settings.version`;
        const kept = `${STORAGE}/cfg/starting_settings.taken.json5`;
        const start = (earlier: Record<string, unknown>, contrast: string, withText: boolean) => {
            const before = JSON.stringify(earlier, null, 2);
            const fs = memoryFs({
                [GAME]: JSON.stringify({ lighting_contrast: 'medium', water_color: '#4DFFFF' }, null, 2),
                [mark]: settingsVersion(before),
                ...(withText ? { [kept]: before } : {}),
                [CFG]: JSON.stringify({ lighting_contrast: contrast, water_color: '#80e0ff' }, null, 2),
            });
            prepare(fs);
            return played(fs).lighting_contrast;
        };
        for (const withText of [true, false]) {
            for (const earlier of [{ lighting_contrast: 'low' }, { lighting_contrast: 'low', water_color: '#4DFFFF' }]) {
                expect(start(earlier, 'low', withText)).toBe('medium');
                expect(start(earlier, 'high', withText)).toBe('high');
                expect(start(earlier, 'medium', withText)).toBe('medium');
            }
        }
        // Low from a player who had it from no conversion is theirs.
        expect(start({ water_color: '#4DFFFF' }, 'low', false)).toBe('low');
    });

    describe("no longer bring what fits the builder's screen alone (TRCustoms 3987)", () => {
        const mark = `${STORAGE}/cfg/starting_settings.version`;
        const kept = `${STORAGE}/cfg/starting_settings.taken.json5`;
        const screen = GAME.replace('starting_settings', 'device_settings');
        const text = (settings: object) => JSON.stringify(settings, null, 2);
        const LOOK = { fps: 30, gamma: 1.5, text_scale: 1.4 };
        const FIXED = { fps: 30, enable_vsync: false, aspect_mode: '16:9', gamma: 1.5, text_scale: 1.4 };

        it('to a new player, from an old conversion or a new one', () => {
            for (const game of [FIXED, LOOK]) {
                const fs = memoryFs({ [GAME]: text(game) });
                prepare(fs);
                expect(played(fs)).toMatchObject(LOOK);
                for (const key of ['aspect_mode', 'enable_vsync']) expect(played(fs)).not.toHaveProperty(key);
            }
        });

        // Whether the profile kept the text of what it took, or only its version as before 1.2.
        for (const withText of [true, false]) {
            const start = (level: Record<string, string>, cfg: Record<string, unknown>) => {
                const fs = memoryFs({ ...level, [mark]: settingsVersion(text(FIXED)), ...(withText ? { [kept]: text(FIXED) } : {}), [CFG]: text({ ...FIXED, text_scale: 1, ...cfg }) });
                prepare(fs);
                return fs;
            };
            const levels = { 'the level as it was': { [GAME]: text(FIXED) }, 'a conversion in between': { [GAME]: text({ ...FIXED, master_volume: 0.8 }) }, 'a new conversion': { [GAME]: text(LOOK), [screen]: text({ aspect_mode: '16:9', enable_vsync: false }) } };

            for (const [name, level] of Object.entries(levels)) {
                it(`and take it back from a player who has it: ${name}, ${withText ? 'text kept' : 'only the version kept'}`, () => {
                    const fs = start(level, {});
                    for (const key of ['aspect_mode', 'enable_vsync']) expect(played(fs)).not.toHaveProperty(key);
                    // The rest is the builder's, and the size of the text the player's.
                    expect(played(fs)).toMatchObject({ fps: 30, gamma: 1.5, text_scale: 1 });

                    // Who picks the shape themselves afterwards keeps it.
                    change(fs, CFG, { aspect_mode: '16:9' });
                    prepare(fs);
                    change(fs, GAME, { gamma: 2 });
                    prepare(fs);
                    expect(played(fs)).toMatchObject({ aspect_mode: '16:9', text_scale: 1 });
                });

                it(`but not what the player changed: ${name}, ${withText ? 'text kept' : 'only the version kept'}`, () => {
                    expect(played(start(level, { aspect_mode: '4:3', enable_vsync: true }))).toMatchObject({ aspect_mode: '4:3', enable_vsync: true, text_scale: 1 });
                });
            }
        }
    });

    it('leave a game without them, and a settings file that does not parse, as they were', () => {
        const without = memoryFs({});
        prepare(without);
        expect(JSON.parse(without.files.get(CFG)!)).toEqual({ backend: 'controller', enable_touch_controls: false });
        expect(without.files.has(`${STORAGE}/cfg/starting_settings.version`)).toBe(false);

        expect(withStartingSettings('{ broken', STARTING, null)).toBeNull();
        const broken = memoryFs({ [GAME]: STARTING, [CFG]: '{ broken' });
        prepare(broken);
        expect(broken.files.get(CFG)).toBe('{ broken');
    });
});
