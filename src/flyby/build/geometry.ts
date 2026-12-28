// Turns a parsed level into flat vertex arrays the GPU draws: one chunk per
// room, holding the room itself and the static meshes and objects standing
// in it, posed as they first appear. Everything is baked into world space;
// what moves (live.ts) goes with every corner as a few small numbers, and the
// graphics card moves it.
//
// Coordinates change here from the files' (x east, y down, z north, 1024
// units to a square) to three.js's (y up), scaled so a square is one unit:
// (x, y, z) → (x, -y, -z) / 1024. That flip is a half turn about x, so it
// keeps the faces' winding.

import { Matrix4, Vector3 } from 'three';
import { poseMoveable as pose } from '../../../shared/level/pose.ts';
import type { Face, Level, Mesh, MoveableDef, ObjectTexture, Room, Shade } from '../../../shared/level/types.ts';
import { fireLamps, findEmitters, type LevelFires } from './emitters';
import type { Horizon } from './horizons';
import { cornerLight, lightSwing } from './light';
import { Movers, type Mover } from './moves';
import { shownObject } from './objects';
import { LAND_PIECE, LAND_SPEED, railwayOf } from './railway';
import { ROOM_LIGHT_FLICKER, ROOM_LIGHT_PULSE, ROOM_OPEN, ROOM_WATER } from '../../../shared/level/types.ts';
import { ATTRIBUTE_FIXED, causticWave, findLamps, lampsAt, MOST_LAMPS, MovingTextures, packFlags, roomWave, SLIDE_PERIODS, slidingWindow, STILL, textureCorners, UNLIT, type Lamp, type Wave } from './live';
import { roomTones } from './tones';

export const UNIT = 1 / 1024;

/** One room's worth of geometry. */
export interface SceneChunk {
    room: number;
    positions: Float32Array;
    /** Texture coordinates within a tile, 0–1. */
    uvs: Float32Array;
    /** Light multiplier per vertex, where 1 shows the texture as it is. */
    shades: Float32Array;
    /** The tile each vertex samples, then how its texture moves: where its run starts in LevelScene.corners, how many textures (<< 8) and which of them it shows first, and the flags of live.ts. */
    turns: Uint16Array;
    /** How each vertex moves with the water (live.ts). */
    waves: Int8Array;
    /** Which lamps light each vertex, and how much of their light falls on it (lampsAt in live.ts), or null in a level without any. */
    lights: Uint8Array | null;
    /** Which of LevelScene.movers each vertex goes with, counted from 1, or null where nothing moves by itself. */
    movers: Float32Array | null;
    indices: Uint32Array;
    /** Indices from here on blend additively. */
    additiveStart: number;
    /** Indices from here on lay a colour over what is behind them: its strength is in uvs, the colour in shades. */
    veilStart: number;
    water: boolean;
}

export interface LevelScene {
    engine: number;
    tiles: Uint8Array;
    tileCount: number;
    chunks: SceneChunk[];
    /** A skybox to draw around the camera, for TR2 to TR4. */
    sky: SceneChunk | null;
    /** TR4's sheet of clouds, behind the skybox, and how far it drifts in file units a frame. */
    clouds: { sheet: SceneChunk; drift: number } | null;
    /** The colour of the haze in the distance, for TR4's desert. */
    haze: Shade | null;
    /** What the camera needs to tell which rooms it can see. */
    visibility: RoomVisibility[];
    /** Where on the tiles the corners of the moving textures lie, in rows of 256: u, v, tile and nothing. */
    corners: Float32Array;
    /** What rocks, sways and turns by itself. */
    movers: Mover[];
    /** The land that runs past a train: its ground, which looks the same after every square, and what stands on it, over LAND_LENGTH; and how far it goes in file units a frame. */
    land: { ground: SceneChunk; sides: SceneChunk; speed: number } | null;
    /** How many texels a frame the textures slide that the level's script moves. */
    slide: number;
    lamps: Lamp[];
    /** What burns, smokes and sprays. */
    fires: LevelFires | null;
    /** The light each chunk throws on what stands in it (tones.ts). */
    tones: Float32Array;
}

/**
 * A room's outline and doorways, in file units, for drawing only the rooms
 * the camera can see through doorways from the room it is in.
 */
export interface RoomVisibility {
    index: number;
    water: boolean;
    /** Open to the wind, and so to rain and snow. */
    open: boolean;
    x: number;
    z: number;
    sectorsX: number;
    sectorsZ: number;
    yTop: number;
    yBottom: number;
    /** Floor and ceiling of each square, sectors[x * sectorsZ + z]; walls hold -32512. */
    floors: Int16Array;
    ceilings: Int16Array;
    portals: { toRoom: number; normal: [number, number, number]; corners: number[] }[];
}

/** The colour water gives a room in TR1 to TR3. TR4's rooms have it in their own light. */
export const WATER_TINT: Shade = [0.55, 0.85, 1.0];
const LIGHT_DIRECTION = new Vector3(0.35, 0.85, 0.4).normalize();
const SKYBOX_IDS: Record<number, number> = { 2: 254, 3: 355, 4: 459 };

/** A corner of a face: where it is in three.js space, its light, and how it moves. */
interface Corner {
    p: Vector3;
    shade: Shade;
    /** Where it faces. */
    normal?: Vector3;
    wave?: Wave;
    /** Water distorts it, seen from above. */
    wavers?: boolean;
    /** TR2: how its room's light moves, and how strongly. */
    mode?: number;
    strength?: number;
    /** What it goes with, counted from 1. */
    mover?: number;
}

/** What moves in the whole level. */
interface LevelLife {
    textures: MovingTextures;
    lamps: readonly Lamp[];
    movers: Movers;
}

class ChunkBuilder {
    positions: number[] = [];
    uvs: number[] = [];
    shades: number[] = [];
    turns: number[] = [];
    waves: number[] = [];
    lights: number[] = [];
    movers: number[] = [];
    opaque: number[] = [];
    additive: number[] = [];
    veils: number[] = [];

    readonly water: boolean;
    /** Water colours what is in it. */
    private readonly tinted: boolean;
    private readonly textures: readonly ObjectTexture[];
    private readonly life: LevelLife | null;
    private readonly engine: number;

    constructor(textures: readonly ObjectTexture[], water: boolean, life: LevelLife | null, engine = 0) {
        this.textures = textures;
        this.water = water;
        this.tinted = water && engine !== 4;
        this.life = life;
        this.engine = engine;
    }

    /**
     * Adds a face. `corner(i)` gives the i-th corner's world position (three.js
     * space) and shade. The files wind faces opposite to three.js, so corners
     * go in reverse.
     */
    face(face: Face, corner: (vertex: number) => Corner, blend: boolean): void {
        const texture = this.textures[face.texture];
        if (texture === undefined) return;
        const additive = blend || texture.attributes === 2;
        const count = face.vertices.length;
        const base = this.positions.length / 3;
        const corners = textureCorners(texture, count);
        const turn = this.life?.textures.turn(face.texture, count) ?? null;
        const tint = this.tinted ? WATER_TINT : null;
        for (let i = 0; i < count; i++) {
            const { p, shade, normal, wave = STILL, wavers = false, mode = 0, strength = 0, mover = 0 } = corner(face.vertices[i]!);
            this.positions.push(p.x, p.y, p.z);
            this.uvs.push(corners[i * 2]!, corners[i * 2 + 1]!);
            this.shades.push(
                shade[0] * (tint?.[0] ?? 1),
                shade[1] * (tint?.[1] ?? 1),
                shade[2] * (tint?.[2] ?? 1),
            );
            const lights = this.lightsOn(p, normal);
            if (this.lit) this.lights.push(...lights);
            this.turns.push(
                texture.tile,
                turn?.start ?? 0,
                turn === null ? 0 : (turn.count << 8) | turn.place,
                packFlags({ corner: i, wavers, water: this.tinted, slide: turn?.slide ?? 0, lit: lights !== UNLIT, mode, strength }),
            );
            this.waves.push(...wave);
            this.movers.push(mover);
        }
        this.triangles(additive ? this.additive : this.opaque, base, count, face.doubleSided);
    }

    /** The lamps that light a corner. In TR4 by the way it faces, and none on a placed thing, which has its own light. */
    private lightsOn(p: Vector3, normal: Vector3 | undefined): readonly number[] {
        if (!this.lit || (this.engine === 4 && normal === undefined)) return UNLIT;
        const facing = this.engine === 4 ? { x: normal!.x, y: -normal!.y, z: -normal!.z } : undefined;
        return lampsAt(this.life!.lamps, p.x / UNIT, -p.y / UNIT, -p.z / UNIT, facing);
    }

    /** Lays a colour over what is behind a face, at each of its corners as strongly as `strengths` says, 0–1. */
    veil(points: readonly Vector3[], strengths: readonly number[], colour: Shade): void {
        const base = this.positions.length / 3;
        points.forEach(({ x, y, z }, i) => {
            this.positions.push(x, y, z);
            this.uvs.push(strengths[i]!, 0);
            this.shades.push(...colour);
            this.turns.push(0, 0, 0, 0);
            this.waves.push(...STILL);
            this.movers.push(0);
            if (this.lit) this.lights.push(...UNLIT);
        });
        this.triangles(this.veils, base, points.length, false);
    }

    private triangles(target: number[], base: number, count: number, doubleSided: boolean): void {
        const reversed = Array.from({ length: count }, (_, i) => base + count - 1 - i);
        const triangles = count === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
        for (const i of triangles) target.push(reversed[i]!);
        if (doubleSided) {
            for (let i = triangles.length - 1; i >= 0; i--) target.push(reversed[triangles[i]!]!);
        }
    }

    build(room: number): SceneChunk {
        return {
            room,
            positions: new Float32Array(this.positions),
            uvs: new Float32Array(this.uvs),
            shades: new Float32Array(this.shades),
            turns: new Uint16Array(this.turns),
            waves: new Int8Array(this.waves),
            lights: this.lit ? new Uint8Array(this.lights) : null,
            movers: this.movers.some((mover) => mover !== 0) ? new Float32Array(this.movers) : null,
            indices: new Uint32Array([...this.opaque, ...this.additive, ...this.veils]),
            additiveStart: this.opaque.length,
            veilStart: this.opaque.length + this.additive.length,
            water: this.water,
        };
    }

    /** Whether anything in the level throws light. */
    get lit(): boolean {
        return this.life !== null && this.life.lamps.length > 0;
    }

    get empty(): boolean {
        return this.positions.length === 0;
    }
}

/** Where each corner of a room faces: the middle between the faces that meet there. */
function cornerNormals(room: Room, points: readonly Vector3[]): Vector3[] {
    const normals = points.map(() => new Vector3());
    for (const face of [...room.quads, ...room.triangles]) {
        const [a, b, c] = face.vertices.map((vertex) => points[vertex]);
        if (a === undefined || b === undefined || c === undefined) continue;
        // The files wind faces the other way round.
        const normal = c.clone().sub(a).cross(b.clone().sub(a)).normalize();
        for (const vertex of face.vertices) normals[vertex]?.add(normal);
    }
    return normals.map((normal) => normal.normalize());
}

/** What the files write for no room above or below. */
const NO_ROOM = 255;

function toThree(x: number, y: number, z: number, out = new Vector3()): Vector3 {
    return out.set(x * UNIT, -y * UNIT, -z * UNIT);
}

/** The light a thing is placed in, and in TR2 how it changes with its room's. */
interface Placed {
    shade: Shade | null;
    mode?: number;
    strength?: number;
}

/** What the file says of a placed thing's light, in a room whose light may change. */
function placedLight(thing: { shade: Shade | null; dims: number }, room: Room | undefined): Placed {
    const mode = room !== undefined && thing.dims !== 0 ? changingLight(room) : 0;
    return mode === 0 ? { shade: thing.shade } : { shade: thing.shade, mode, strength: lightSwing(thing.dims) };
}

/** Adds a mesh put somewhere by `matrix`: its corners' own light goes with the one it is placed in; without either, `around` and a fixed light do. `movers` says what each corner goes with. */
function addMesh(builder: ChunkBuilder, mesh: Mesh, matrix: Matrix4, placed: Placed, around: Shade, engine: number, movers?: readonly number[]): void {
    if (mesh.empty) return;
    const normalMatrix = new Matrix4().extractRotation(matrix);
    const points = mesh.vertices.map((v) => toThree(v.x, v.y, v.z).applyMatrix4(matrix));
    const shades: Shade[] = mesh.vertices.map((_, i) => {
        const own = mesh.shades?.[i];
        if (own !== undefined) return cornerLight(own, placed.shade, engine);
        const n = mesh.normals?.[i];
        if (n === undefined) return around;
        const normal = toThree(n.x, n.y, n.z).applyMatrix4(normalMatrix).normalize();
        const light = 0.7 + 0.45 * Math.max(0, normal.dot(LIGHT_DIRECTION));
        return [around[0] * light, around[1] * light, around[2] * light];
    });
    const changes = mesh.shades !== null && placed.mode !== undefined ? { mode: placed.mode, strength: placed.strength } : {};
    // TR1 and TR2 let the light under water play over the things in it too.
    const caustics = engine <= 2 && builder.water;
    const corner = (vertex: number): Corner => {
        const p = points[vertex] ?? points[0]!;
        return { p, shade: shades[vertex] ?? around, mover: movers?.[vertex] ?? 0, ...changes, ...(caustics ? { wave: causticWave(p.x / UNIT, -p.y / UNIT, -p.z / UNIT) } : {}) };
    };
    for (const face of [...mesh.quads, ...mesh.triangles]) {
        builder.face(face, corner, engine === 4 && (face.effects & 1) !== 0);
    }
}

/** The world matrix of each mesh of an object, as its first frame poses it. */
function poseMoveable(level: Level, def: MoveableDef, placement: Matrix4): Matrix4[] {
    return pose(level, def, Float64Array.from(placement.elements)).map((m) => new Matrix4().fromArray(m));
}

function yawMatrix(x: number, y: number, z: number, angle: number): Matrix4 {
    const rotation = new Matrix4().makeRotationY(-(angle / 65536) * Math.PI * 2);
    return new Matrix4().setPosition(toThree(x, y, z)).multiply(rotation);
}

/** How TR2 changes a room's light (ROOM_LIGHT_FLICKER or ROOM_LIGHT_PULSE), or 0. */
function changingLight(room: Room): number {
    return room.lightMode === ROOM_LIGHT_FLICKER || room.lightMode === ROOM_LIGHT_PULSE ? room.lightMode : 0;
}

/** The height of a water room's surface, whose corners keep still so that the shore above meets them, or null under more water. */
function surfaceOf(level: Level, room: Room): number | null {
    const above = new Set(room.sectors.map((sector) => sector.roomAbove).filter((index) => index !== NO_ROOM));
    const flooded = above.size > 0 && [...above].every((index) => ((level.rooms[index]?.flags ?? 0) & ROOM_WATER) !== 0);
    return flooded ? null : room.yTop;
}

function addRoom(level: Level, room: Room, builder: ChunkBuilder, movers: Movers): void {
    const points = room.vertices.map((v) => toThree(v.x, v.y, v.z));
    const early = level.engine <= 2;
    const surface = builder.water && level.engine <= 3 ? surfaceOf(level, room) : null;
    const mode = level.engine === 2 ? changingLight(room) : 0;
    const normals = level.engine === 4 && builder.lit ? cornerNormals(room, points) : null;
    const corners = room.vertices.map((v, i): Corner => ({
        p: points[i]!,
        ...(normals === null ? {} : { normal: normals[i]! }),
        shade: v.shade,
        wave: early ? (builder.water ? causticWave(v.x, v.y, v.z) : STILL) : roomWave(level.engine, v.attributes, room.waterScheme, v.x, v.y, v.z),
        wavers: builder.water && level.engine <= 3 && (v.attributes & ATTRIBUTE_FIXED) === 0 && v.y !== surface,
        ...(mode !== 0 ? { mode, strength: v.attributes & 31 } : {}),
        mover: movers.ofPlace(points[i]!),
    }));
    const corner = (vertex: number) => corners[vertex] ?? corners[0]!;
    for (const face of [...room.quads, ...room.triangles]) builder.face(face, corner, false);

    for (const placed of room.statics) {
        const def = level.statics.get(placed.objectId);
        const mesh = def === undefined ? undefined : level.meshes[def.mesh];
        if (mesh === undefined) continue;
        const matrix = yawMatrix(placed.x, placed.y, placed.z, placed.rotation);
        const moves = movers.ofThing('statics', placed.objectId, room, [{ mesh, matrix }]);
        const lit = moves?.shades ? { ...mesh, shades: moves.shades } : mesh;
        addMesh(builder, lit, matrix, placedLight(placed, room), placed.shade, level.engine, moves?.corners[0]);
        if (moves?.again) addMesh(builder, lit, matrix, placedLight(placed, room), placed.shade, level.engine, moves.again);
    }
}

/**
 * The one shape TR3 and TR4 give everything that only steers a level: a small
 * pyramid lying on its side. Mist and fires, camera targets, the points guards
 * walk between: more than forty kinds of object have it, nothing a player ever
 * sees does, and the games never draw it.
 */
const MARKER = [116, 120, 177] as const;

function isMarker(mesh: Mesh): boolean {
    if (mesh.vertices.length !== 5 || mesh.quads.length !== 1 || mesh.triangles.length !== 4) return false;
    const reach = (axis: 'x' | 'y' | 'z') => Math.max(...mesh.vertices.map((v) => Math.abs(v[axis])));
    return reach('x') === MARKER[0] && reach('y') === MARKER[1] && reach('z') === MARKER[2];
}

/**
 * How lit a spot is, from the room's own vertex lighting around it. The
 * original games light objects from room lights and ambient values whose
 * meaning differs per game; the baked vertex light is what the player sees
 * around the object, which is what matters for the background.
 */
function localShade(room: Room, x: number, y: number, z: number, reach = 3072): Shade {
    let weight = 0;
    const sum = [0, 0, 0];
    for (const vertex of room.vertices) {
        const distance = Math.hypot(vertex.x - x, vertex.y - y, vertex.z - z);
        if (distance > reach) continue;
        const w = 1 / (1 + distance / 512);
        sum[0]! += vertex.shade[0] * w;
        sum[1]! += vertex.shade[1] * w;
        sum[2]! += vertex.shade[2] * w;
        weight += w;
    }
    if (weight === 0) {
        // What hangs far from every wall, like the meteorite of TR3: the whole room lights it, or the light the file gives the room if that is brighter.
        const whole = reach === Infinity ? room.ambient : localShade(room, x, y, z, Infinity);
        return Math.max(...whole) > Math.max(...room.ambient) ? whole : room.ambient;
    }
    return [sum[0]! / weight, sum[1]! / weight, sum[2]! / weight];
}

function addItems(level: Level, builders: Map<number, ChunkBuilder>, movers: Movers): void {
    for (const item of level.items) {
        const def = shownObject(level, item);
        const builder = builders.get(item.room);
        if (def === null || builder === undefined) continue;
        const meshes = Array.from({ length: def.meshCount }, (_, i) => level.meshes[def.firstMesh + i]);
        if (meshes.every((mesh) => mesh === undefined || mesh.empty || (level.engine >= 3 && isMarker(mesh)))) continue;
        const room = level.rooms[item.room];
        const around = room === undefined ? [1, 1, 1] as const : localShade(room, item.x, item.y, item.z);
        const placed = placedLight(item, room);
        const matrices = poseMoveable(level, def, yawMatrix(item.x, item.y, item.z, item.angle));
        const moves = movers.ofThing('items', item.objectId, room, meshes.map((mesh, i) => (mesh === undefined ? null : { mesh, matrix: matrices[i]! })));
        meshes.forEach((mesh, i) => {
            if (mesh !== undefined) addMesh(builder, mesh, matrices[i]!, placed, around, level.engine, moves?.corners[i]);
        });
    }
}

/** How far above the camera TR4's clouds hang, and how long and wide one picture of them is, in file units. */
const CLOUD_HEIGHT = 1536;
export const CLOUD_LENGTH = 11264;
const CLOUD_WIDTH = 9728;
/** How many pictures of them lie side by side from the camera to where they meet the horizon. */
const CLOUD_REPEATS = 8;

/**
 * TR4's clouds: a flat sheet of the level's sky texture over the camera,
 * tinted as the level's script says. It drifts along its length, so that
 * after one picture it looks as it did.
 */
function buildClouds(level: Level, horizon: Horizon): { sheet: SceneChunk; drift: number } {
    const builder = new ChunkBuilder([cloudTexture(level)], false, null);
    const face: Face = { vertices: [0, 1, 2, 3], texture: 0, doubleSided: true, effects: 0 };
    for (let i = -CLOUD_REPEATS; i < CLOUD_REPEATS; i++) {
        for (let j = -CLOUD_REPEATS; j < CLOUD_REPEATS; j++) {
            const x = (i + 0.5) * CLOUD_LENGTH;
            const z = (j + 0.5) * CLOUD_WIDTH;
            const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) =>
                toThree(x + (a! * CLOUD_LENGTH) / 2, -CLOUD_HEIGHT, z + (b! * CLOUD_WIDTH) / 2));
            builder.face(face, (vertex) => ({ p: corners[vertex]!, shade: horizon.tint }), false);
        }
    }
    return { sheet: builder.build(-1), drift: horizon.drift };
}

/** How far to either side of the camera the ground reaches: into the haze. */
const LAND_REACH = 28 * 1024;
/** The land shows its textures as they are, whatever light its pieces have in the file. */
const LAND_LIGHT: Shade = [1, 1, 1];

/** The land that runs past a train (railway.ts), with its track along x, or null for a level without. */
function buildLand(level: Level, fileName: string, slide: number): LevelScene['land'] {
    const railway = railwayOf(fileName);
    const textures = level.animatedTextures[0] ?? [];
    if (railway === null || textures.length === 0) return null;
    const { z, strips, dunes, posts, down } = railway;
    // The strips' textures are twice as long as what a square of ground shows of them.
    const ground = new ChunkBuilder(textures.map((texture) => slidingWindow(level.objectTextures[texture]!, SLIDE_PERIODS[0])), false, null);
    for (const { texture, side, width, from, to } of strips) {
        const face: Face = { vertices: [0, 1, 2, 3], texture, doubleSided: false, effects: 0 };
        for (let x = -LAND_REACH; x < LAND_REACH; x += 1024) {
            const corners = [toThree(x, from, z + side), toThree(x, to, z + side + width), toThree(x + 1024, to, z + side + width), toThree(x + 1024, from, z + side)];
            ground.face(face, (vertex) => ({ p: corners[vertex]!, shade: LAND_LIGHT }), false);
        }
    }
    const sides = new ChunkBuilder(level.objectTextures, false, null, level.engine);
    const stand = (id: number, x: number, side: number, turned: boolean): void => {
        const mesh = level.meshes[level.statics.get(id)?.mesh ?? -1];
        if (mesh !== undefined) addMesh(sides, { ...mesh, normals: null, shades: null }, yawMatrix(x, down, z + side, turned ? 32768 : 0), { shade: null }, LAND_LIGHT, level.engine);
    };
    for (const [side, order] of dunes) order.forEach((id, piece) => stand(id, piece * LAND_PIECE, side, side > 0));
    for (const [piece, id, side] of posts) stand(id, piece * LAND_PIECE, side, false);
    return { ground: ground.build(-1), sides: sides.build(-1), speed: slide * LAND_SPEED };
}

const BLACK: Shade = [0, 0, 0];

/** How bright the games show a sky: evenly, whichever way its faces turn. TR3's own table makes its 128 of 255 into 215. */
function skyLight(engine: number): Shade {
    const light = engine === 3 ? 215 / 255 : 1;
    return [light, light, light];
}

/** How many quads a TR4 skybox begins with that the desert's haze lies over: the ring at its foot. */
const HAZY_QUADS = 16;
/** From nothing along the upper edge of a skybox's quad to all of it along the lower. */
const DOWNWARDS = [0, 0, 1, 1];

/**
 * Adds the sky's dome. In TR3 its lowest part, a fan of one colour under the
 * ring of clouds, is black whatever colour the file gives it: the game paints
 * it over when the level starts.
 *
 * In TR4 marked quads show no texture: they fade the clouds into the black
 * of the ring below them, except where the level's script makes them glow.
 */
function addDome(builder: ChunkBuilder, level: Level, horizon: Horizon | null, mesh: Mesh, matrix: Matrix4): void {
    if (mesh.empty) return;
    const points = mesh.vertices.map((v) => toThree(v.x, v.y, v.z).applyMatrix4(matrix));
    const light = skyLight(level.engine);
    // One-coloured faces show a swatch on the last tile, where the reader puts the palette.
    const flat = (face: Face) => level.objectTextures[face.texture]?.tile === level.tileCount - 1;
    const lowest = (face: Face) => Math.max(...face.vertices.map((vertex) => mesh.vertices[vertex]?.y ?? 0));
    const clouds = mesh.quads.filter((face) => !flat(face));
    const under = level.engine === 3 && clouds.length > 0 ? Math.max(...clouds.map(lowest)) : Infinity;
    const at = (vertex: number) => points[vertex] ?? points[0]!;
    for (const face of [...mesh.quads, ...mesh.triangles]) {
        const marked = horizon !== null && face.vertices.length === 4 && (face.effects & 1) !== 0;
        if (marked && !horizon.glows) {
            builder.veil(face.vertices.map(at), DOWNWARDS, BLACK);
            continue;
        }
        const shade = flat(face) && lowest(face) > under ? BLACK : light;
        builder.face(face, (vertex) => ({ p: at(vertex), shade }), marked);
    }
    if (horizon?.haze) {
        const below = toThree(0, 1024, 0);
        for (const face of mesh.quads.slice(0, HAZY_QUADS)) {
            const corners = face.vertices.map(at);
            builder.veil(corners, DOWNWARDS, horizon.haze);
            // Nothing shows through under the ring either: the game begins every picture with the haze's colour.
            builder.veil([corners[3]!, corners[2]!, below], [1, 1, 1], horizon.haze);
        }
    }
}

function buildSky(level: Level, horizon: Horizon | null): SceneChunk | null {
    // TR4 shows a sky only where its script says so.
    if (level.engine === 4 && horizon === null) return null;
    const id = SKYBOX_IDS[level.engine];
    const def = id === undefined ? undefined : level.moveables.get(id);
    if (def === undefined) return null;
    const builder = new ChunkBuilder(level.objectTextures, false, null);
    const mesh = level.meshes[def.firstMesh];
    // The camera is its middle: the games turn it as its first frame says, but leave out how far that frame moves it.
    if (mesh !== undefined) addDome(builder, level, horizon, mesh, poseMoveable(level, def, new Matrix4())[0]!.setPosition(0, 0, 0));
    return builder.empty ? null : builder.build(-1);
}

/** TR4's sky texture: the whole of the file's last tile. */
function cloudTexture(level: Level): ObjectTexture {
    return {
        attributes: 0,
        tile: level.tileCount - 1,
        uv: [
            { u: 0, v: 0 },
            { u: 256, v: 0 },
            { u: 256, v: 256 },
            { u: 0, v: 256 },
        ],
    };
}

/** Rooms that only show after the level flips; the background never flips. */
export function flippedRooms(level: Level): Set<number> {
    const flipped = new Set<number>();
    for (const room of level.rooms) {
        if (room.alternateRoom >= 0 && room.alternateRoom < level.rooms.length) flipped.add(room.alternateRoom);
    }
    return flipped;
}

/** `slide` is how many texels a frame the level's script moves the textures that slide (TR4). */
export function buildScene(level: Level, horizon: Horizon | null = null, slide = 0, fileName = ''): LevelScene {
    const flipped = flippedRooms(level);
    const fires = findEmitters(level, flipped, fileName);
    for (const emitter of fires?.emitters ?? []) {
        if (emitter.kind !== 'splash') continue;
        const room = level.rooms[emitter.room]!;
        emitter.shade = localShade(room, emitter.x, emitter.y, emitter.z);
        if ((room.flags & ROOM_WATER) !== 0) emitter.shade = [emitter.shade[0] * WATER_TINT[0], emitter.shade[1] * WATER_TINT[1], emitter.shade[2] * WATER_TINT[2]];
    }
    const lamps = [...findLamps(level), ...(fires === null ? [] : fireLamps(fires))].slice(0, MOST_LAMPS);
    const life = { textures: new MovingTextures(level, slide !== 0), lamps, movers: new Movers(fileName) };
    const builders = new Map<number, ChunkBuilder>();
    for (const room of level.rooms) {
        if (flipped.has(room.index)) continue;
        const water = (room.flags & ROOM_WATER) !== 0;
        const builder = new ChunkBuilder(level.objectTextures, water, life, level.engine);
        addRoom(level, room, builder, life.movers);
        builders.set(room.index, builder);
    }
    addItems(level, builders, life.movers);
    const sky = buildSky(level, horizon);
    const chunks: SceneChunk[] = [];
    for (const [index, builder] of builders) {
        if (!builder.empty) chunks.push(builder.build(index));
    }
    return {
        engine: level.engine,
        tiles: level.tiles,
        tileCount: level.tileCount,
        chunks,
        sky,
        clouds: sky === null || horizon === null ? null : buildClouds(level, horizon),
        haze: horizon?.haze ?? null,
        visibility: roomVisibility(level),
        corners: life.textures.build(),
        movers: life.movers.list,
        land: buildLand(level, fileName, slide),
        slide,
        lamps,
        fires,
        tones: roomTones(chunks, sky, level.tiles),
    };
}

/** The rooms' outlines and doorways, for drawing only the rooms the camera can see (visibility.ts). */
export function roomVisibility(level: Level): RoomVisibility[] {
    const flipped = flippedRooms(level);
    // Flipped rooms share their space with the rooms they replace; the
    // camera must never think it is in one.
    return level.rooms.filter((room) => !flipped.has(room.index)).map((room) => ({
        index: room.index,
        water: (room.flags & ROOM_WATER) !== 0,
        open: (room.flags & ROOM_OPEN) !== 0,
        x: room.x,
        z: room.z,
        sectorsX: room.sectorsX,
        sectorsZ: room.sectorsZ,
        yTop: room.yTop,
        yBottom: room.yBottom,
        floors: Int16Array.from(room.sectors, (sector) => sector.floor),
        ceilings: Int16Array.from(room.sectors, (sector) => sector.ceiling),
        portals: room.portals.map((portal) => ({
            toRoom: portal.toRoom,
            normal: [portal.normal.x, portal.normal.y, portal.normal.z],
            corners: portal.corners.flatMap((c) => [c.x, c.y, c.z]),
        })),
    }));
}

/** The buffers of a scene, to hand to another thread without copying. */
export function sceneTransferables(scene: LevelScene): ArrayBuffer[] {
    const buffers: ArrayBuffer[] = [scene.tiles.buffer as ArrayBuffer, scene.corners.buffer as ArrayBuffer, scene.tones.buffer as ArrayBuffer];
    for (const chunk of [...scene.chunks, scene.sky, scene.clouds?.sheet, scene.land?.ground, scene.land?.sides]) {
        if (!chunk) continue;
        buffers.push(
            chunk.positions.buffer as ArrayBuffer,
            chunk.uvs.buffer as ArrayBuffer,
            chunk.shades.buffer as ArrayBuffer,
            chunk.turns.buffer as ArrayBuffer,
            chunk.waves.buffer as ArrayBuffer,
            ...(chunk.movers === null ? [] : [chunk.movers.buffer as ArrayBuffer]),
            chunk.indices.buffer as ArrayBuffer,
        );
    }
    return [...new Set(buffers)];
}
