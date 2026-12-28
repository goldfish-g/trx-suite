// The fires, smoke and mist of a level: where they are, and the pictures
// they are made of. How they move is in src/flyby/sparks.ts.

import type { Level, Shade, Sprite } from '../../../shared/level/types.ts';
import { ROOM_OPEN, ROOM_WATER } from '../../../shared/level/types.ts';
import { ALL_ON, walkedOn, type Lamp } from './live';

export type EmitterKind =
    /** TR1 and TR2: a flame of a few pictures, and the splashes at the foot of a waterfall. */
    | 'flame'
    | 'splash'
    /** TR3: a big fire, a small one on a torch, flames that shoot up from a grate, and to the side. */
    | 'big'
    | 'small'
    | 'grate'
    | 'side'
    /** TR4: a fire of its shared kind, one with a jet of flames, and small flames all over a square. */
    | 'fire'
    | 'jet'
    | 'spread'
    /** TR3 and TR4. */
    | 'white'
    | 'black'
    | 'steam'
    | 'mist';

export interface Emitter {
    kind: EmitterKind;
    room: number;
    /** In file units. */
    x: number;
    y: number;
    z: number;
    /** 65536 to a full turn. */
    angle: number;
    /** Its room is open to the wind. */
    open: boolean;
    /** TR4: how big a fire is, 0–2; for a jet, the number its builder gave it, without the sign. */
    size: number;
    /** How far it ever lights the level around it, in file units; 0 for one that never does, as all of TR1's and TR2's. */
    lights: number;
    /** TR1 and TR2: the light splashes are seen in. */
    shade: Shade;
}

/** One picture: its corners on the tile, 0–1, the tile, and how far it reaches from its place, in file units. */
export interface Picture {
    tile: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
    reach: readonly [number, number, number, number];
}

export interface LevelFires {
    emitters: Emitter[];
    /** What flames, or in TR3 and TR4 everything, is drawn with. */
    pictures: Picture[];
    /** TR1 and TR2: what splashes are drawn with. */
    splashes: Picture[];
    /** How long TR3's flames to the side rest between two bursts, in frames. */
    rest: number;
}

const KINDS: Record<number, Record<number, EmitterKind>> = {
    1: { 170: 'splash', 179: 'flame' },
    2: { 244: 'splash', 253: 'flame' },
    3: { 305: 'mist', 330: 'big', 331: 'small', 332: 'grate', 333: 'side', 334: 'white', 335: 'black', 336: 'steam' },
    4: { 143: 'fire', 144: 'fire', 145: 'spread', 380: 'white', 381: 'black', 382: 'steam', 385: 'mist' },
};
/** The objects whose sprites are the flames (or all sparks) and the splashes. */
const FLAMES: Record<number, number> = { 1: 178, 2: 252, 3: 296, 4: 463 };
const SPLASHES: Record<number, number> = { 1: 153, 2: 230 };

/** TR4's fires that hang on a wall, how far off it they burn, and the code of one that keeps its place. */
const WALL_FIRE = 144;
const OFF_THE_WALL = 256;
const KEEPS_ITS_PLACE = 123;
/** The code of a flame that wanders off along the floor. */
const WANDERS = 2;

/** How far the light of a fire reaches at most. TR3's wanders a little, and to the side it goes along with the flames. */
const LIGHTS: Partial<Record<EmitterKind, number>> = { big: 2048 + 480, small: 1536 + 480, grate: 1024 + 480, side: 1664 + 480 + 2048 };
const GROUND_LIGHT = 2560;
const WALL_LIGHT = 1600;
const JET_LIGHT = 3840;

const REST = 60;
/** The Madubu Gorge gives the kayak more time between two bursts. */
const LONG_REST = 120;

function picture(sprite: Sprite): Picture {
    // Half a texel inwards, as for all textures of the flyby.
    return {
        tile: sprite.tile,
        left: (sprite.left + 0.5) / 256,
        top: (sprite.top + 0.5) / 256,
        right: (sprite.right - 0.5) / 256,
        bottom: (sprite.bottom - 0.5) / 256,
        reach: sprite.reach,
    };
}

function picturesOf(level: Level, objectId: number | undefined): Picture[] {
    const run = objectId === undefined ? undefined : level.spriteRuns.get(objectId);
    return run === undefined ? [] : level.sprites.slice(run.first, run.first + run.count).map(picture);
}

/**
 * The fires, smoke and mist that burn for somebody walking through the
 * level: from the start, or by the walk itself. Ones on a switch stay out.
 */
export function findEmitters(level: Level, flipped: ReadonlySet<number>, fileName = ''): LevelFires | null {
    const kinds = KINDS[level.engine]!;
    if (!level.items.some((item) => kinds[item.objectId] !== undefined)) return null;
    const pictures = picturesOf(level, FLAMES[level.engine]);
    const splashes = picturesOf(level, SPLASHES[level.engine]);
    const walked = walkedOn(level);
    const emitters: Emitter[] = [];
    level.items.forEach((item, index) => {
        const kind = kinds[item.objectId];
        const room = level.rooms[item.room];
        if (kind === undefined || room === undefined || flipped.has(item.room)) return;
        if (((item.flags | (walked.get(index) ?? 0)) & ALL_ON) !== ALL_ON) return;
        if ((kind === 'splash' ? splashes : pictures).length === 0) return;
        // Under water steam is bubbles.
        if (kind === 'steam' && level.engine === 4 && (room.flags & ROOM_WATER) !== 0) return;
        const emitter: Emitter = {
            kind,
            room: item.room,
            x: item.x,
            y: item.y,
            z: item.z,
            angle: item.angle,
            open: (room.flags & ROOM_OPEN) !== 0,
            size: 0,
            lights: level.engine === 3 ? LIGHTS[kind] ?? 0 : 0,
            shade: [1, 1, 1],
        };
        if (level.engine === 4 && !readCode(emitter, item.objectId === WALL_FIRE, item.code)) return;
        emitters.push(emitter);
    });
    if (emitters.length === 0) return null;
    return { emitters, pictures, splashes, rest: /^rapids\./i.test(fileName) ? LONG_REST : REST };
}

/** Fits one of TR4's fires to the number its builder gave it; false for one that is no fire, or does not stay. */
function readCode(emitter: Emitter, onWall: boolean, code: number): boolean {
    // With a code, flames over a square are lightning.
    if (emitter.kind === 'spread') return code === 0;
    if (emitter.kind !== 'fire') return true;
    const sin = Math.sin((emitter.angle / 32768) * Math.PI);
    const cos = Math.cos((emitter.angle / 32768) * Math.PI);
    const push = (distance: number) => {
        emitter.x += Math.round(distance * sin);
        emitter.z += Math.round(distance * cos);
    };
    if (onWall) {
        if (code < 0 || code === WANDERS) return false;
        emitter.y -= 64;
        if (code !== KEEPS_ITS_PLACE) push(OFF_THE_WALL);
        emitter.size = code === KEEPS_ITS_PLACE ? 1 : Math.max(0, 1 - code);
        emitter.lights = code === 0 ? WALL_LIGHT : 0;
    } else {
        emitter.lights = GROUND_LIGHT;
        emitter.size = 2;
        if (code < 0) {
            emitter.kind = 'jet';
            emitter.lights = JET_LIGHT;
            emitter.size = -code;
            if ((emitter.size & 7) === 7) push(512);
        }
    }
    return true;
}

/** The fires that throw light, as lamps of the level. */
export function fireLamps(fires: LevelFires): Lamp[] {
    return fires.emitters.flatMap(({ room, x, y, z, lights }, emitter) => (lights > 0 ? [{ kind: 'fire' as const, room, x, y, z, reach: lights, emitter }] : []));
}
