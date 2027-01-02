// The game's own settings start from the device the player picked the game
// up with. TRX shows the buttons of one device in its prompts, the one its
// Controls page last chose, and draws its touch controls while they are on.
// Before the game reads its settings, from cfg/TR<n>X.json5 in the profile's
// storage, the prompts take the device the player started with: a pad, the
// keyboard (or a mouse), or a finger, which alone brings the touch controls.

import type { InputDevice } from '../input/controller';
import { TRX_SETTINGS } from './trxsettings';
import type { EngineFs } from './types';

/** What the game's input settings say: its input.backend and input.enable_touch_controls. */
export interface StartInput {
    backend: 'keyboard' | 'controller' | 'touch';
    touchControls: boolean;
}

export function startInputFor(device: InputDevice): StartInput {
    switch (device) {
        case 'gamepad':
            return { backend: 'controller', touchControls: false };
        case 'touch':
            return { backend: 'touch', touchControls: true };
        default:
            return { backend: 'keyboard', touchControls: false };
    }
}

/** The languages a game's strings come in, from the names of its strings files: strings-de.json5 is German. */
export function languagesIn(names: readonly string[]): string[] {
    const codes = new Set<string>();
    for (const name of names) {
        const match = /^(?:base_)?strings(?:-([a-z0-9-]+))?\.json5$/i.exec(name);
        if (match) codes.add((match[1] ?? 'en').toLowerCase());
    }
    return [...codes];
}

const baseOf = (code: string) => code.toLowerCase().split('-')[0]!;

/**
 * The language TRX picks for a player's first game, as it does: the first of
 * their languages it has exactly, else one it has without a region, else one
 * of another region of it. Null when it has none of them.
 */
export function firstRunLanguage(preferred: readonly string[], available: readonly string[]): string | null {
    const passes: ((code: string, wanted: string) => boolean)[] = [
        (code, wanted) => code.toLowerCase() === wanted.toLowerCase(),
        (code, wanted) => !code.includes('-') && baseOf(code) === baseOf(wanted),
        (code, wanted) => baseOf(code) === baseOf(wanted),
    ];
    for (const accepts of passes) {
        for (const wanted of preferred) {
            if (wanted === '') continue;
            const code = available.find((candidate) => accepts(candidate, wanted));
            if (code !== undefined) return code;
        }
    }
    return null;
}

/**
 * Sets a top-level key in the file as the game writes it, two spaces in, and
 * leaves every other line as it was.
 */
function setTopLevel(text: string, key: string, value: string): string {
    const line = new RegExp(`^  "${key}"\\s*:.*?(,?)[ \\t]*$`, 'm');
    if (line.test(text)) return text.replace(line, (_whole, comma: string) => `  "${key}": ${value}${comma}`);
    if (/^\{\s*\}\s*$/.test(text)) return `{\n  "${key}": ${value}\n}`;
    return text.replace(/^\{[ \t]*\r?\n?/, (opening) => `{\n  "${key}": ${value},${opening.endsWith('\n') ? '\n' : ''}`);
}

/**
 * The settings file with the input the player starts with, or null to leave
 * it as it is: a file that does not parse is the game's to deal with. With no
 * file yet, the game would pick the player's language itself on its first
 * run; a file written for it takes that first run away, so it carries the
 * language the game would have picked.
 */
export function withStartInput(text: string | null, input: StartInput, language: string | null): string | null {
    if (text === null) {
        const settings = { ...(language === null ? {} : { language }), backend: input.backend, enable_touch_controls: input.touchControls };
        return JSON.stringify(settings, null, 2);
    }
    let settings: unknown;
    try {
        settings = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return null;
    const current = settings as Record<string, unknown>;
    if (current.backend === input.backend && current.enable_touch_controls === input.touchControls) return null;
    const edited = setTopLevel(setTopLevel(text, 'backend', JSON.stringify(input.backend)), 'enable_touch_controls', String(input.touchControls));
    try {
        const check = JSON.parse(edited) as Record<string, unknown>;
        if (check.backend === input.backend && check.enable_touch_controls === input.touchControls) return edited;
    } catch {
        // Written whole below instead.
    }
    return JSON.stringify({ ...current, backend: input.backend, enable_touch_controls: input.touchControls }, null, 2);
}

// A converted custom level can come with settings of its own, the ones its
// builder played it with (the converter keeps them as
// games/<mod>/starting_settings.json5): how it draws, its bars and menus, its
// sound. Playing the builder's archive, the engine would find them on its
// first run. Here they go over the player's settings once for each version
// of them, so a profile made before the level brought them gets them too.
// Whatever the player has changed stays, then and when a new conversion of
// the level brings other ones: only a setting still at the value it started
// with, the level's or TRX's own, takes the new one.

/** A short, stable name for a version of a game's starting settings. */
export function settingsVersion(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

type Settings = Record<string, unknown>;

/**
 * What TRX itself starts with in the settings a level made for an original
 * program can bring. The converter learned them one after the other, so they
 * reach levels already played, whose settings file has every setting in it.
 */
const TRX_STARTS_WITH: Readonly<Record<string, readonly unknown[]>> = {
    enable_ps1_rain: [false],
    enable_rain_splashes: [true],
    fog_end: [30],
    fog_start: [22],
    fov: [80],
    gamma: [2.5],
    lighting_contrast: ['medium'],
    lighting_curve: ['saturate'],
    loading_screens: ['disabled'],
    water_color: ['#72FFFF', '#80E0FF'],
};

/**
 * Settings that have to fit the player's screen. Conversions before 1.2 handed
 * on the builder's, which fixed the picture at 16:9 on a phone, say (TRCustoms
 * 3987). A level still installed from one of them does not pass them on any
 * more, and who has them from it loses them again, unless they changed them.
 */
const OF_THE_SCREEN: readonly string[] = ['aspect_mode', 'enable_vsync'];

/**
 * What builders switch on to test their level, and may forget in its settings:
 * the second version of TRCustoms 3835 came with the speed cheat on, and ran
 * at double speed. The converter switches it off (its settings.ts has the same
 * list); here it is for the levels installed before it did.
 */
const FOR_TESTING: readonly string[] = ['turbo_speed'];

/** Settings that say one thing together: where one of them is the player's, all of them are. */
const TOGETHER: readonly (readonly string[])[] = [
    ['fog_start', 'fog_end'],
    // A level turns up the volume over all others where it turns down the others, so a player who turned any down keeps them all.
    ['master_volume', 'sound_volume', 'music_volume', 'ambient_volume', 'cutscene_volume', 'fmv_volume'],
];

/** What an earlier conversion had in a setting's place, before the converter knew the level's own program. */
const STOOD_BEFORE: Readonly<Record<string, unknown>> = { lighting_contrast: 'low' };

function parseSettings(text: string): Settings | null {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Settings) : null;
    } catch {
        return null;
    }
}

/** Whether two values are the same setting: the game writes numbers and colours its own way. */
function sameSetting(a: unknown, b: unknown): boolean {
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-4;
    if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether TRX could not read what an earlier conversion passed on the way an
 * older TRX wrote it, a volume from 0 to 10 or a number for a word, and wrote
 * what it usually starts with instead. That is not a choice of the player's.
 */
function wentUnread(key: string, laid: unknown, usual: unknown): boolean {
    if (usual === undefined) return false;
    return typeof laid !== typeof usual || (typeof laid === 'number' && laid > 1 && key.endsWith('_volume'));
}

/**
 * The starting settings a profile took when only their version was kept: the
 * present ones without some of those the converter learned since, or with what
 * stood there before. Null when they were others.
 */
function takenBefore(starting: Settings, version: string): Settings | null {
    const earlier = Object.fromEntries(Object.entries(starting).map(([key, value]) => [key, STOOD_BEFORE[key] ?? value]));
    const learned = Object.keys(starting).filter((key) => key in TRX_STARTS_WITH);
    for (const from of [starting, earlier]) {
        for (let without = 0; without < 1 << learned.length; without++) {
            const left = Object.fromEntries(Object.entries(from).filter(([key]) => !(without & (1 << learned.indexOf(key)))));
            if (settingsVersion(JSON.stringify(left, null, 2)) === version) return left;
        }
    }
    return null;
}

/** The starting settings a profile took last: their version, and their text where it was kept. */
export interface TakenSettings {
    version: string;
    text: string | null;
    /** What the builder had set for their own screen and for testing, as the level tells it, for where the text was not kept. */
    screen?: string | null;
}

/** The starting settings without those for the builder's screen, and with what was on for testing as TRX has it. */
function forPlayers(starting: string, usual: Settings): string {
    const settings = parseSettings(starting);
    if (settings === null) return starting;
    const tested = FOR_TESTING.filter((key) => key in settings && key in usual && !sameSetting(settings[key], usual[key]));
    if (tested.length === 0 && !OF_THE_SCREEN.some((key) => key in settings)) return starting;
    const kept = Object.entries(settings).filter(([key]) => !OF_THE_SCREEN.includes(key));
    return JSON.stringify(Object.fromEntries(kept.map(([key, value]) => [key, tested.includes(key) ? usual[key] : value])), null, 2);
}

/**
 * The settings file with a game's starting settings laid over it, or null
 * to leave it as it is: a file or starting settings that do not parse. With
 * no file yet, it starts with the language the game would have picked. What
 * the player has set themselves stays: what is neither from the level nor
 * what TRX usually starts with.
 */
export function withStartingSettings(text: string | null, starting: string, language: string | null, taken: TakenSettings | null = null, usual: Settings = {}): string | null {
    const laid = parseSettings(starting);
    const current = text === null ? (language === null ? {} : { language }) : parseSettings(text);
    if (laid === null || current === null) return null;
    let before: Settings | null = null;
    if (taken !== null) {
        before = taken.text !== null && settingsVersion(taken.text) === taken.version ? parseSettings(taken.text) : takenBefore(laid, taken.version);
    }
    // What the player has from the builder's screen makes way for TRX's own.
    const builders = before ?? (taken?.screen ? parseSettings(taken.screen) : null) ?? {};
    for (const key of OF_THE_SCREEN) {
        if (!(key in laid) && key in builders && key in current && sameSetting(builders[key], current[key])) delete current[key];
    }
    const isPlayers = (key: string): boolean => {
        if (!(key in current)) return false;
        // Never fewer places to save in than there were: what is in them would be gone from the list.
        if (key === 'maximum_save_slots' && Number(current[key]) > Number(laid[key])) return true;
        if (before !== null && key in before) {
            if (sameSetting(before[key], current[key])) return false;
            return !(wentUnread(key, before[key], usual[key]) && sameSetting(usual[key], current[key]));
        }
        const own = TRX_STARTS_WITH[key];
        if (own !== undefined) return !own.some((start) => sameSetting(start, current[key]));
        // Left on by the builder, as the level tells: the player has it from an earlier conversion.
        if (before === null && FOR_TESTING.includes(key) && key in builders && sameSetting(builders[key], current[key])) return false;
        // After earlier ones that are not known, it may be the player's.
        if (taken !== null && before === null) return true;
        return key in usual && !sameSetting(usual[key], current[key]);
    };
    const kept = new Set(Object.keys(laid).filter(isPlayers));
    for (const group of TOGETHER) if (group.some((key) => kept.has(key))) for (const key of group) kept.add(key);
    return JSON.stringify({ ...current, ...Object.fromEntries(Object.entries(laid).filter(([key]) => !kept.has(key))) }, null, 2);
}

export interface StartSettings {
    /** The profile's storage for the mod, holding cfg/. */
    storagePath: string;
    /** The game's engine number, which names its settings file. */
    engine: number;
    /** The directories whose strings files say which languages the game has. */
    stringsDirs: readonly string[];
    /** Where the game keeps the settings it came with, if it has any. */
    startingSettingsPath?: string;
    /** Where it keeps what its builder had set for their own screen and for testing, if that is not what TRX starts with. */
    deviceSettingsPath?: string;
    device: InputDevice;
    /** The player's languages, most wanted first, as the browser lists them. */
    languages: readonly string[];
}

/**
 * Puts the settings the game came with, once, and the player's starting
 * device in the game's settings, before the game reads them.
 */
export function prepareStartSettings(fs: EngineFs, options: StartSettings): void {
    const path = `${options.storagePath}/cfg/TR${options.engine}X.json5`;
    const decoder = new TextDecoder();
    const exists = fs.analyzePath(path).exists;
    let text = exists ? decoder.decode(fs.readFile(path)) : null;
    let language: string | null = null;
    if (text === null) {
        const names = options.stringsDirs.flatMap((dir) => (fs.analyzePath(dir).exists ? fs.readdir(dir) : []));
        language = firstRunLanguage(options.languages, languagesIn(names));
    }

    // Which version of the game's starting settings this profile last took.
    const markPath = `${options.storagePath}/cfg/starting_settings.version`;
    const takenPath = `${options.storagePath}/cfg/starting_settings.taken.json5`;
    let mark: string | null = null;
    const read = (file: string | undefined) => (file !== undefined && fs.analyzePath(file).exists ? decoder.decode(fs.readFile(file)) : null);
    const brought = read(options.startingSettingsPath);
    const starting = brought === null ? null : forPlayers(brought, TRX_SETTINGS[options.engine] ?? {});
    let changed = false;
    if (brought !== null && starting !== null) {
        const version = settingsVersion(starting);
        const taken = read(markPath)?.trim() ?? null;
        if (taken !== version) {
            // A profile that kept only the version may still have the level it is of.
            const kept = taken === settingsVersion(brought) ? brought : read(takenPath);
            const laid = withStartingSettings(text, starting, language, taken === null ? null : { version: taken, text: kept, screen: read(options.deviceSettingsPath) ?? brought }, TRX_SETTINGS[options.engine]);
            if (laid !== null) {
                text = laid;
                mark = version;
                changed = true;
            }
        }
    }

    const next = withStartInput(text, startInputFor(options.device), language);
    if (next === null && !changed) return;
    fs.mkdirTree(`${options.storagePath}/cfg`);
    fs.writeFile(path, new TextEncoder().encode(next ?? text!));
    if (mark !== null) {
        fs.writeFile(takenPath, new TextEncoder().encode(starting!));
        fs.writeFile(markPath, new TextEncoder().encode(mark));
    }
}
