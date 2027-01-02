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
        const fs = memoryFs({ [GAME]: STARTING, [CFG]: WRITTEN.replace('"brightness": 1.0', '"music_volume": 1.0') });
        prepare(fs, 'keyboard');
        const first = JSON.parse(fs.files.get(CFG)!);
        expect(first).toMatchObject({ language: 'de', texture_filter: 'point', vertex_snap_mode: '320x240', music_volume: 0.3, keyboard_layout: 0 });

        // The player turns the music up again; their choice stays.
        fs.files.set(CFG, JSON.stringify({ ...first, music_volume: 1 }));
        prepare(fs, 'keyboard');
        expect(JSON.parse(fs.files.get(CFG)!).music_volume).toBe(1);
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

    // Ten levels brought none until 1.2, as their files end in zero bytes.
    it('leave what the player changed when they come for the first time, and all places to save in', () => {
        const AUTHORS = { fps: 30, music_volume: 0.5, text_scale: 1.4, maximum_save_slots: 20 };
        const TRX_WROTE = { fps: 60, music_volume: 1, text_scale: 1, maximum_save_slots: 24 };
        const start = (cfg: Record<string, unknown>, before: Record<string, unknown> | null) => {
            const fs = memoryFs({ [CFG]: JSON.stringify(cfg, null, 2), ...(before === null ? {} : { [GAME]: JSON.stringify(before, null, 2) }) });
            // The level as it was, played once.
            prepare(fs);
            fs.files.set(GAME, JSON.stringify(AUTHORS, null, 2));
            prepare(fs);
            return played(fs);
        };
        for (const before of [null, { lighting_curve: 'flat' }]) {
            expect(start(TRX_WROTE, before)).toMatchObject({ ...AUTHORS, maximum_save_slots: 24 });
            expect(start({ ...TRX_WROTE, music_volume: 0.3 }, before)).toMatchObject({ ...AUTHORS, music_volume: 0.3, maximum_save_slots: 24 });
        }
        const fresh = memoryFs({ [GAME]: JSON.stringify(AUTHORS, null, 2) });
        prepare(fresh);
        expect(played(fresh)).toMatchObject(AUTHORS);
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

    describe('no longer bring what the builder left on from testing (TRCustoms 3835)', () => {
        const mark = `${STORAGE}/cfg/starting_settings.version`;
        const kept = `${STORAGE}/cfg/starting_settings.taken.json5`;
        const screen = GAME.replace('starting_settings', 'device_settings');
        const text = (settings: object) => JSON.stringify(settings, null, 2);
        const FAST = { fps: 30, turbo_speed: 1, text_scale: 1.4 };
        const RIGHT = { fps: 30, turbo_speed: 0, text_scale: 1.4 };
        const levels = { 'the level as it was': { [GAME]: text(FAST) }, 'a new conversion': { [GAME]: text(RIGHT), [screen]: text({ turbo_speed: 1 }) } };

        for (const [name, level] of Object.entries(levels)) {
            it(`to a new player: ${name}`, () => {
                const fs = memoryFs({ ...level });
                prepare(fs);
                expect(played(fs)).toMatchObject(RIGHT);
            });

            // Whether the profile kept the text of what it took, or only its version as before 1.2.
            for (const withText of [true, false]) {
                it(`and take it back from a player who has it: ${name}, ${withText ? 'text kept' : 'only the version kept'}`, () => {
                    const start = (cfg: Record<string, unknown>) => {
                        const fs = memoryFs({ ...level, [mark]: settingsVersion(text(FAST)), ...(withText ? { [kept]: text(FAST) } : {}), [CFG]: text({ ...FAST, text_scale: 1, ...cfg }) });
                        prepare(fs);
                        return fs;
                    };
                    const fs = start({});
                    // The size of the text is the player's.
                    expect(played(fs)).toMatchObject({ ...RIGHT, text_scale: 1 });

                    // Who turns it on afterwards keeps it, and so does who had it at another speed.
                    change(fs, CFG, { turbo_speed: 1 });
                    prepare(fs);
                    expect(played(fs)).toMatchObject({ turbo_speed: 1 });
                    expect(played(start({ turbo_speed: -1 }))).toMatchObject({ turbo_speed: -1 });
                });
            }
        }

        it('and lay nothing anew where it was off', () => {
            const fs = memoryFs({ [GAME]: text(RIGHT), [mark]: settingsVersion(text(RIGHT)), [CFG]: text({ ...RIGHT, turbo_speed: 1 }) });
            prepare(fs);
            expect(played(fs)).toMatchObject({ turbo_speed: 1 });
        });
    });

    describe('in the counting of an older TRX, which the present one took for none (TRCustoms 3573)', () => {
        const EARLIER = { sound_volume: 3, music_volume: 3, texture_filter: 1 };
        const NOW = { sound_volume: 0.3, music_volume: 0.3, master_volume: 1, ambient_volume: 0.3, cutscene_volume: 0.3, fmv_volume: 0.3, texture_filter: 'bilinear' };
        const TRX_WROTE = { sound_volume: 1, music_volume: 1, master_volume: 0.8, ambient_volume: 1, cutscene_volume: 1, fmv_volume: 1, texture_filter: 'point' };
        const again = (changed: Record<string, unknown>) => {
            const fs = memoryFs({ [GAME]: JSON.stringify(EARLIER, null, 2) });
            prepare(fs);
            change(fs, CFG, { ...TRX_WROTE, ...changed });
            fs.files.set(GAME, JSON.stringify(NOW, null, 2));
            prepare(fs);
            return played(fs);
        };

        it('reach a player who left them alone', () => {
            expect(again({})).toMatchObject(NOW);
        });

        it('turn up nothing for one who turned any volume down', () => {
            for (const own of [{ sound_volume: 0.5 }, { music_volume: 0 }, { master_volume: 0.4 }, { fmv_volume: 0.1 }]) {
                expect(again(own)).toMatchObject({ ...TRX_WROTE, ...own, texture_filter: 'bilinear' });
            }
            const first = memoryFs({ [GAME]: JSON.stringify(NOW, null, 2), [CFG]: JSON.stringify({ ...TRX_WROTE, sound_volume: 0.2 }, null, 2) });
            prepare(first);
            expect(played(first)).toMatchObject({ ...TRX_WROTE, sound_volume: 0.2, texture_filter: 'bilinear' });
        });
    });

    it('leave a view distance the player set alone, both ends of it (TRCustoms 3826)', () => {
        const start = (fog: Record<string, number>, taken: Record<string, unknown> | null) => {
            const fs = memoryFs({
                [GAME]: JSON.stringify({ lighting_contrast: 'medium', fog_start: 20, fog_end: 100 }, null, 2),
                [CFG]: JSON.stringify({ lighting_contrast: 'medium', ...fog }, null, 2),
                ...(taken === null ? {} : { [`${STORAGE}/cfg/starting_settings.version`]: settingsVersion(JSON.stringify(taken, null, 2)) }),
            });
            prepare(fs);
            const { fog_start, fog_end } = played(fs);
            return [fog_start, fog_end];
        };
        // With a conversion from before, which knew the contrast alone, and without one.
        for (const taken of [{ lighting_contrast: 'medium' }, null]) {
            expect(start({ fog_start: 22, fog_end: 30 }, taken)).toEqual([20, 100]);
            expect(start({ fog_start: 22, fog_end: 60 }, taken)).toEqual([22, 60]);
            expect(start({ fog_start: 10, fog_end: 30 }, taken)).toEqual([10, 30]);
            expect(start({ fog_start: 5, fog_end: 12 }, taken)).toEqual([5, 12]);
        }
        // And the other way round: a later conversion that knows better still gets through.
        expect(start({ fog_start: 20, fog_end: 100 }, { lighting_contrast: 'medium', fog_start: 20, fog_end: 100 })).toEqual([20, 100]);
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
