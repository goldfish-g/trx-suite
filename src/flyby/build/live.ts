// What moves in a level while the camera flies through it, worked out once
// when the level is read: textures that take each other's place or slide,
// water that rises and shimmers, and lamps that flicker. The graphics card
// does the moving, from a few small numbers with every corner of a face
// (FlybyLayer.ts); src/flyby/clock.ts says how fast.
//
// The strengths are the original programs' own.

import type { Level, LevelEngine, ObjectTexture } from '../../../shared/level/types.ts';

// ---------------------------------------------------------------- textures

/** A texture's corners within its tile, 0–1, two numbers each, as the flyby samples them. */
export function textureCorners(texture: ObjectTexture, count: number): number[] {
    // Corners sit on texel edges; pulling them half a texel inwards keeps
    // smooth filtering from bleeding in the neighbouring texture.
    let centreU = 0;
    let centreV = 0;
    for (let i = 0; i < count; i++) {
        centreU += (texture.uv[i] ?? texture.uv[0]!).u / count;
        centreV += (texture.uv[i] ?? texture.uv[0]!).v / count;
    }
    const corners: number[] = [];
    for (let i = 0; i < count; i++) {
        const uv = texture.uv[i] ?? texture.uv[0]!;
        const u = uv.u + Math.sign(centreU - uv.u) * Math.min(0.5, Math.abs(centreU - uv.u));
        const v = uv.v + Math.sign(centreV - uv.v) * Math.min(0.5, Math.abs(centreV - uv.v));
        corners.push(u / 256, v / 256);
    }
    return corners;
}

/** How a face's texture moves. */
export interface Turn {
    /** Where the corners of its run's textures start in the table, in corners. */
    start: number;
    /** How many textures the run has, and which of them the face shows first. */
    count: number;
    place: number;
    /** 0 for a run that changes, SLIDE_SCRIPT or SLIDE_WATERFALL for one that slides down its strip. */
    slide: number;
}

export const SLIDE_SCRIPT = 1;
export const SLIDE_WATERFALL = 2;
/** How far each kind slides before it repeats, in texels; the strip is twice as long. */
export const SLIDE_PERIODS = [32, 64] as const;
/** TR4's waterfall objects: the fifth face of the first mesh, and the texture after its own, slide. */
const WATERFALLS = [423, 424, 425];
const WATERFALL_FACE = 4;

/** How many corners one row of the table holds. */
export const TABLE_WIDTH = 256;
/** The numbers that name a place in the table are 16 bits, and the place in a run 8. */
const MOST_CORNERS = 65536;
const LONGEST_RUN = 255;

/** The textures that move, and the table of where on the tiles each one's corners lie. */
export class MovingTextures {
    private readonly table: number[] = [];
    private readonly known = new Map<number, Turn | null>();
    private readonly textures: readonly ObjectTexture[];
    private readonly runs = new Map<number, { run: readonly number[]; place: number }>();
    private readonly sliding = new Map<number, number>();

    /** `slides` says whether the level's script lets the first runs slide. */
    constructor(level: Level, slides: boolean) {
        this.textures = level.objectTextures;
        level.animatedTextures.forEach((run, index) => {
            if (slides && index < level.slidingRuns) {
                for (const texture of run) this.sliding.set(texture, SLIDE_SCRIPT);
                return;
            }
            if (run.length < 2 || run.length > LONGEST_RUN || run.some((texture) => this.textures[texture] === undefined)) return;
            run.forEach((texture, place) => {
                if (!this.runs.has(texture)) this.runs.set(texture, { run, place });
            });
        });
        if (level.engine !== 4) return;
        for (const id of WATERFALLS) {
            const def = level.moveables.get(id);
            const face = def === undefined || def.meshCount < 1 ? undefined : level.meshes[def.firstMesh]?.quads[WATERFALL_FACE];
            if (face === undefined) continue;
            this.sliding.set(face.texture, SLIDE_WATERFALL);
            this.sliding.set(face.texture + 1, SLIDE_WATERFALL);
        }
    }

    /** How a face with this texture and this many corners moves, or null when it stays as it is. */
    turn(texture: number, corners: number): Turn | null {
        const key = texture * 8 + corners;
        let turn = this.known.get(key);
        if (turn === undefined) {
            turn = this.work(texture, corners);
            this.known.set(key, turn);
        }
        return turn;
    }

    private work(index: number, corners: number): Turn | null {
        const slide = this.sliding.get(index);
        if (slide !== undefined) {
            const texture = this.textures[index];
            const start = texture === undefined ? null : this.add([slidingWindow(texture, SLIDE_PERIODS[slide - 1]!)], corners);
            return start === null ? null : { start, count: 1, place: 0, slide };
        }
        const found = this.runs.get(index);
        if (found === undefined) return null;
        // The run's first texture holds its place in the table for the others.
        if (found.place > 0) {
            const first = this.turn(found.run[0]!, corners);
            return first === null ? null : { ...first, place: found.place };
        }
        const start = this.add(found.run.map((texture) => this.textures[texture]!), corners);
        return start === null ? null : { start, count: found.run.length, place: 0, slide: 0 };
    }

    /** Adds textures to the table, four corners each, and returns where they start. */
    private add(textures: ObjectTexture[], count: number): number | null {
        const start = this.table.length / 4;
        if (start + textures.length * 4 > MOST_CORNERS) return null;
        for (const texture of textures) {
            const corners = textureCorners(texture, count);
            for (let i = 0; i < 4; i++) this.table.push(corners[i * 2] ?? 0, corners[i * 2 + 1] ?? 0, texture.tile, 0);
        }
        return start;
    }

    /** The table in whole rows, for the graphics card: u, v and tile of every corner. */
    build(): Float32Array {
        const rows = Math.max(1, Math.ceil(this.table.length / 4 / TABLE_WIDTH));
        const out = new Float32Array(rows * TABLE_WIDTH * 4);
        out.set(this.table);
        return out;
    }
}

/** The part of a sliding texture's strip a face shows at first: one period from the top, however much of it the level's own corners span. */
function slidingWindow(texture: ObjectTexture, period: number): ObjectTexture {
    const vs = texture.uv.map((uv) => uv.v);
    const top = Math.min(...vs);
    const middle = (top + Math.max(...vs)) / 2;
    return { ...texture, uv: texture.uv.map(({ u, v }) => ({ u, v: v > middle ? top + period : top })) };
}

// ---------------------------------------------------------------- water

/**
 * How a corner moves with the water, in small whole numbers: where in the
 * swing it starts (256 to a turn), how much brighter the swing makes it and
 * how much brighter it always is (128 for the texture's own brightness), and
 * how high the swing lifts it (in file units).
 */
export type Wave = readonly [phase: number, swing: number, light: number, lift: number];

export const STILL: Wave = [0, 0, 0, 0];

/** The corner rises and falls with the water. */
const ATTRIBUTE_MOVES = 0x2000;
/** The corner shimmers. */
const ATTRIBUTE_GLOWS = 0x4000;
/** TR2 and TR3: the corner stays where it is when water distorts its room. */
export const ATTRIBUTE_FIXED = 0x8000;

/** TR1 and TR2: light on the bottom of the water, a swing of 768 where 4096 is the texture's own brightness. */
const CAUSTICS = -24;

/** The 22 kinds of water a TR3 or TR4 room can have: how high it lifts in file units, how much it shimmers in eighths of a 31st, how much light it always adds in 31sts. */
const WATERS: readonly { lift: number; shimmer: number; light: number }[] = [
    { lift: 16, shimmer: 63, light: 0 },
    { lift: 0, shimmer: 32, light: -3 },
    { lift: 0, shimmer: 64, light: 0 },
    { lift: 0, shimmer: 96, light: 4 },
    { lift: 0, shimmer: 127, light: 8 },
    ...[16, 53, 90, 127].flatMap((lift) => [31, 63, 95, 127].map((shimmer, i) => ({ lift, shimmer: -shimmer, light: 4 * (i + 1) }))),
    { lift: 0, shimmer: 0, light: 0 },
];

/** A number from 0 to 255 that looks random but is the same for the same place. */
function scatter(a: number, b: number, c: number): number {
    let h = Math.imul(Math.round(a), 0x9e3779b1) ^ Math.imul(Math.round(b), 0x85ebca6b) ^ Math.imul(Math.round(c), 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return (h ^ (h >>> 13)) & 0xff;
}

function byte(value: number): number {
    return Math.max(-127, Math.min(127, Math.round(value)));
}

/** The shimmering light under water in TR1 and TR2, on everything in a water room, at a place in file units. */
export function causticWave(x: number, y: number, z: number): Wave {
    return [scatter(x, y, z), CAUSTICS, 0, 0];
}

/** How a corner of a TR3 or TR4 room moves, by its attributes and the room's kind of water. */
export function roomWave(engine: LevelEngine, attributes: number, scheme: number, x: number, y: number, z: number): Wave {
    const moves = (attributes & ATTRIBUTE_MOVES) !== 0;
    const glows = (attributes & ATTRIBUTE_GLOWS) !== 0;
    if (!moves && !glows) return STILL;
    const water = WATERS[Math.min(scheme, WATERS.length - 1)]!;
    // Corners near one another swing together, in 16 bands.
    const band = Math.floor((Math.floor(x / 64) + Math.floor(y / 64) + Math.floor(z / 128)) / 4) & 15;
    const phase = scatter(band, scheme, 7) & 0xfc;
    // TR4's light counts 128 as the texture's own brightness, TR3's 255.
    const scale = engine === 4 ? 8 : 4;
    let swing = 0;
    let light = 0;
    if (glows || engine === 4) {
        swing = (water.shimmer / 8) * scale;
        light = water.light * scale;
    }
    if (moves && engine === 3) swing -= water.lift / 4;
    return [phase, byte(swing), byte(light), moves ? -water.lift : 0];
}

// ---------------------------------------------------------------- light

/** TR3's lamps, and any fire (emitters.ts). */
export type LampKind = 'electric' | 'pulse' | 'beacon' | 'fire';

export interface Lamp {
    kind: LampKind;
    room: number;
    /** In file units. */
    x: number;
    y: number;
    z: number;
    /** How far its light ever reaches, in file units. */
    reach: number;
    /** Which of the level's emitters a fire is. */
    emitter?: number;
}

/** TR3's lamps whose light changes. */
const LAMPS: Record<number, Exclude<LampKind, 'fire'>> = { 319: 'electric', 321: 'pulse', 322: 'beacon' };
/** How many lamps and fires of a level can shine; no level of the games has more that a walk switches on. */
export const MOST_LAMPS = 64;
const LAMP_REACH: Record<Exclude<LampKind, 'fire'>, number> = { electric: 2048, pulse: 3968, beacon: 2048 };
/** The five switches of a trigger, which all have to be on. */
export const ALL_ON = 0x3e00;

/** Which items Lara switches on just by walking over a floor, with the switches each walk turns on. */
export function walkedOn(level: Level): Map<number, number> {
    const on = new Map<number, number>();
    const data = level.floorData;
    for (const room of level.rooms) {
        for (const sector of room.sectors) {
            let at = sector.floorData;
            if (at <= 0) continue;
            for (let entries = 0; entries < 32 && at < data.length; entries++) {
                const entry = data[at++]!;
                const kind = entry & 0x1f;
                if (kind === 4) {
                    const byWalking = ((entry >> 8) & 0x7f) <= 1; // on touching the floor's column, or its ground
                    const switches = (data[at++] ?? 0) & ALL_ON;
                    while (at < data.length) {
                        const action = data[at++]!;
                        const type = (action >> 10) & 0x1f;
                        let last = action;
                        if (type === 0 && byWalking) on.set(action & 0x3ff, (on.get(action & 0x3ff) ?? 0) | switches);
                        else if (type === 1) last = data[at++] ?? 0x8000; // a camera: one more word
                        if (last & 0x8000) break;
                    }
                } else if (kind === 1 || kind === 2 || kind === 3 || (kind >= 7 && kind <= 18)) {
                    at++;
                }
                if (entry & 0x8000) break;
            }
        }
    }
    return on;
}

/** The lamps that shine for somebody walking through the level: lit from the start, or by the walk itself. Ones on a switch or an alarm stay off. */
export function findLamps(level: Level): Lamp[] {
    if (level.engine !== 3 || !level.items.some((item) => LAMPS[item.objectId] !== undefined)) return [];
    const walked = walkedOn(level);
    const lamps: Lamp[] = [];
    level.items.forEach((item, index) => {
        const kind = LAMPS[item.objectId];
        if (kind === undefined || lamps.length === MOST_LAMPS) return;
        if (((item.flags | (walked.get(index) ?? 0)) & ALL_ON) !== ALL_ON) return;
        lamps.push({ kind, room: item.room, x: item.x, y: item.y, z: item.z, reach: LAMP_REACH[kind] });
    });
    return lamps;
}

/** As bright as light that comes and goes can make a corner, where 1 shows its texture as it is. */
export function brightestLight(engine: number): number {
    return engine === 3 ? 1 : 2;
}

/** How many lamps light a corner at most. Up to eight reach one, but what the others give is not to be seen. */
const LAMPS_A_CORNER = 4;
/** What lampsAt gives where no lamp reaches. */
export const UNLIT: readonly number[] = new Array<number>(LAMPS_A_CORNER * 2).fill(0);

/**
 * The lamps that light a place, the strongest first: which ones, counted from
 * 1, and then how much of each one's light falls there, 255 for all of it.
 * With a direction, the place faces there, and light from behind misses it.
 */
export function lampsAt(lamps: readonly Lamp[], x: number, y: number, z: number, facing?: { x: number; y: number; z: number }): readonly number[] {
    const found: { lamp: number; share: number; light: number }[] = [];
    for (let i = 0; i < lamps.length; i++) {
        const lamp = lamps[i]!;
        const [dx, dy, dz] = [lamp.x - x, lamp.y - y, lamp.z - z];
        // Squared, as this is asked for every corner of a level.
        const squared = dx * dx + dy * dy + dz * dz;
        if (squared >= lamp.reach * lamp.reach) continue;
        const distance = Math.sqrt(squared);
        const share = facing === undefined ? 1 : (dx * facing.x + dy * facing.y + dz * facing.z) / Math.max(distance, 1);
        if (Math.round(share * 255) > 0) found.push({ lamp: i + 1, share, light: share * (1 - distance / lamp.reach) });
    }
    if (found.length === 0) return UNLIT;
    const strongest = found.sort((a, b) => b.light - a.light).slice(0, LAMPS_A_CORNER);
    const lit = [...UNLIT];
    strongest.forEach(({ lamp, share }, i) => {
        lit[i] = lamp;
        lit[LAMPS_A_CORNER + i] = Math.round(share * 255);
    });
    return lit;
}

// ---------------------------------------------------------------- one number for the rest

export interface LiveFlags {
    /** Which corner of its texture this is, 0–3. */
    corner: number;
    /** Water distorts it, seen from above. */
    wavers: boolean;
    /** It has the water's tint. */
    water: boolean;
    slide: number;
    /** Lamps light it (lampsAt). */
    lit: boolean;
    /** TR2: how its room's light moves (ROOM_LIGHT_FLICKER or ROOM_LIGHT_PULSE, else 0), and how strongly, 0–31. */
    mode: number;
    strength: number;
}

/** Packs what a corner needs besides into 13 bits; the vertex shader in FlybyLayer.ts unpacks them. */
export function packFlags(flags: LiveFlags): number {
    const light = flags.mode !== 0 ? 1 | ((flags.mode - 1) << 1) | (flags.strength << 2) : flags.lit ? 2 : 0;
    return flags.corner | (flags.wavers ? 4 : 0) | (flags.water ? 8 : 0) | (flags.slide << 4) | (light << 6);
}

/** Whether anything among these corners (as SceneChunk has them) can move or change its light. */
export function isAlive(turns: Uint16Array, waves: Int8Array): boolean {
    // Which corner it is and that it is under water move nothing by themselves.
    for (let i = 0; i < turns.length; i += 4) if (turns[i + 2] !== 0 || (turns[i + 3]! & ~11) !== 0) return true;
    // Where in the swing a corner is matters only to one that swings.
    return waves.some((n, i) => (i & 3) !== 0 && n !== 0);
}
