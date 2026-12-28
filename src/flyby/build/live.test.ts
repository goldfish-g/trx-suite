import { describe, expect, it } from 'vitest';
import type { Face, Item, Level, Mesh, ObjectTexture, Room, Sector } from '../../../shared/level/types.ts';
import { ROOM_LIGHT_FLICKER, ROOM_LIGHT_PULSE, ROOM_WATER } from '../../../shared/level/types.ts';
import { buildScene } from './geometry';
import { causticWave, findLamps, isAlive, lampsAt, MovingTextures, packFlags, roomWave, SLIDE_SCRIPT, SLIDE_WATERFALL, STILL, TABLE_WIDTH, textureCorners, UNLIT, type Turn } from './live';

function texture(tile: number, u = 0, v = 0, size = 64): ObjectTexture {
    return { attributes: 0, tile, uv: [{ u, v }, { u: u + size, v }, { u: u + size, v: v + size }, { u, v: v + size }] };
}

const floor: Sector = { floorData: 0, box: 0, roomBelow: 255, roomAbove: 255, floor: 0, ceiling: -4096 };

function room(changes: Partial<Room> = {}): Room {
    return {
        index: 0, x: 0, z: 0, yTop: -4096, yBottom: 0, vertices: [], quads: [], triangles: [], portals: [],
        sectorsX: 1, sectorsZ: 1, sectors: [floor], ambient: [1, 1, 1], statics: [], alternateRoom: -1, flags: 0,
        lightMode: 0, waterScheme: 0, ...changes,
    };
}

function level(changes: Partial<Level> = {}): Level {
    return {
        engine: 1, tiles: new Uint8Array(4), tileCount: 1, rooms: [], meshes: [], meshTree: new Int32Array(), frames: new Int16Array(),
        moveables: new Map(), statics: new Map(), objectTextures: [], animatedTextures: [], slidingRuns: 0, sprites: [], spriteRuns: new Map(), items: [],
        flybyCameras: [], floorData: new Uint16Array(), ...changes,
    } as Level;
}

/** What the vertex shader reads for a corner of a face, `step` changes on. */
function shown(table: Float32Array, turn: Turn, step: number, corner: number): number[] {
    const at = (turn.start + ((turn.place + step) % turn.count) * 4 + corner) * 4;
    return [...table.slice(at, at + 3)];
}

const near = (values: number[]) => values.map((value) => expect.closeTo(value, 5));

describe('textures that take each other’s place', () => {
    const textures = [texture(0), texture(1), texture(2, 64), texture(3, 0, 64)];
    const run = level({ objectTextures: textures, animatedTextures: [[1, 2, 3]] });

    it('shows every texture the next one of its run, and starts over', () => {
        const moving = new MovingTextures(run, false);
        const turn = moving.turn(2, 4)!;
        const table = moving.build();
        for (const [step, now] of [[0, 2], [1, 3], [2, 1], [3, 2]] as const) {
            const corners = textureCorners(textures[now]!, 4);
            for (let i = 0; i < 4; i++) expect(shown(table, turn, step, i)).toEqual(near([corners[i * 2]!, corners[i * 2 + 1]!, now]));
        }
    });

    it('leaves the others alone', () => {
        const moving = new MovingTextures(run, false);
        expect(moving.turn(0, 4)).toBeNull();
        expect(moving.turn(99, 4)).toBeNull();
    });

    it('keeps the corners of a triangle apart from those of a square', () => {
        const moving = new MovingTextures(run, false);
        const square = moving.turn(1, 4)!;
        const triangle = moving.turn(1, 3)!;
        expect(triangle.start).not.toBe(square.start);
        const corners = textureCorners(textures[1]!, 3);
        expect(shown(moving.build(), triangle, 0, 2)).toEqual(near([corners[4]!, corners[5]!, 1]));
    });

    it('moves nothing for a run of one, or one that names a texture the level lacks', () => {
        const moving = new MovingTextures(level({ objectTextures: textures, animatedTextures: [[0], [1, 7]] }), false);
        expect(moving.turn(0, 4)).toBeNull();
        expect(moving.turn(1, 4)).toBeNull();
    });

    it('makes a table of whole rows, also with nothing in it', () => {
        expect(new MovingTextures(level(), false).build().length).toBe(TABLE_WIDTH * 4);
    });
});

describe('textures that slide', () => {
    const textures = [texture(0), texture(1), texture(2)];
    const strips = level({ engine: 4, objectTextures: textures, animatedTextures: [[1], [0, 2]], slidingRuns: 1 });

    it('shows one period from the top of the strip when the script slides it', () => {
        const moving = new MovingTextures(strips, true);
        const turn = moving.turn(1, 4)!;
        expect(turn).toMatchObject({ count: 1, slide: SLIDE_SCRIPT });
        const table = moving.build();
        expect(shown(table, turn, 5, 0)[1]).toBeCloseTo(0.5 / 256, 5);
        expect(shown(table, turn, 5, 2)[1]).toBeCloseTo(31.5 / 256, 5);
        expect(moving.turn(0, 4)).toMatchObject({ count: 2, slide: 0 });
    });

    it('treats the same runs like any others when it does not', () => {
        expect(new MovingTextures(strips, false).turn(1, 4)).toBeNull();
    });

    it('slides the water of TR4’s waterfall objects', () => {
        const face = (index: number): Face => ({ vertices: [0, 1, 2, 3], texture: index, doubleSided: false, effects: 0 });
        const mesh = { vertices: [], normals: null, shades: null, quads: [0, 0, 0, 0, 1].map(face), triangles: [], empty: false } as Mesh;
        const moveables = new Map([[424, { firstMesh: 0, meshCount: 1 }]]) as unknown as Level['moveables'];
        const moving = new MovingTextures(level({ engine: 4, objectTextures: textures, meshes: [mesh], moveables }), false);
        expect(moving.turn(0, 4)).toBeNull();
        expect(moving.turn(1, 4)?.slide).toBe(SLIDE_WATERFALL);
        expect(moving.turn(2, 4)?.slide).toBe(SLIDE_WATERFALL);
    });
});

describe('water', () => {
    it('shimmers by 768 of 4096 in TR1 and TR2, each corner in its own time', () => {
        const [phase, swing, light, lift] = causticWave(1024, -512, 2048);
        expect([swing / 128, light, lift]).toEqual([-0.1875, 0, 0]);
        expect(causticWave(1024, -512, 2048)[0]).toBe(phase);
        const phases = new Set(Array.from({ length: 64 }, (_, i) => causticWave(i * 1024, 0, 0)[0]));
        expect(phases.size).toBeGreaterThan(40);
    });

    it('moves only the corners TR3 and TR4 mark', () => {
        expect(roomWave(3, 0x8010, 0, 0, 0, 0)).toBe(STILL);
        // Room water 0: 16 units up and down, and 63 of 256 light; the light falls as the corner sinks.
        expect(roomWave(3, 0x2000, 0, 0, 0, 0).slice(1)).toEqual([-4, 0, -16]);
        expect(roomWave(3, 0x4000, 0, 0, 0, 0).slice(1)).toEqual([32, 0, 0]);
        expect(roomWave(3, 0x6000, 0, 0, 0, 0).slice(1)).toEqual([28, 0, -16]);
    });

    it('darkens the kind of water whose light the files’ programs write as -3', () => {
        expect(roomWave(3, 0x4000, 1, 0, 0, 0).slice(1)).toEqual([16, -12, 0]);
    });

    it('lights TR4’s water twice as strongly, moving corners too', () => {
        expect(roomWave(4, 0x2000, 5, 0, 0, 0).slice(1)).toEqual([-31, 32, -16]);
        expect(roomWave(4, 0x4000, 20, 0, 0, 0).slice(1)).toEqual([-127, 127, 0]);
    });

    it('takes a kind of water past the last for still water', () => {
        expect(roomWave(3, 0x6000, 200, 0, 0, 0).slice(1).every((value) => Math.abs(value) === 0)).toBe(true);
    });

    it('swings neighbouring corners together', () => {
        expect(roomWave(3, 0x2000, 0, 1024, 0, 0)[0]).toBe(roomWave(3, 0x2000, 0, 1024 + 32, 0, 0)[0]);
    });
});

describe('lamps', () => {
    const lamp = (objectId: number, flags = 0): Item => ({ objectId, room: 0, x: 512, y: 0, z: 512, angle: 0, flags }) as Item;
    /** A floor that switches items on: `type` 0 for walking over it, 2 for a switch. */
    const trigger = (type: number, items: number[]) =>
        new Uint16Array([0, 0x8004 | (type << 8), 0x3e00, ...items.map((item, i) => item | (i === items.length - 1 ? 0x8000 : 0))]);
    const lit = (floorData: Uint16Array, items: Item[], engine: Level['engine'] = 3) =>
        findLamps(level({ engine, items, floorData, rooms: [room({ sectors: [{ ...floor, floorData: 1 }] })] })).map(({ kind }) => kind);

    it('shine from the start or when Lara walks in, not when a switch turns them on', () => {
        expect(lit(new Uint16Array(2), [lamp(319), lamp(321, 0x3e00)])).toEqual(['pulse']);
        expect(lit(trigger(0, [0, 1]), [lamp(319), lamp(322)])).toEqual(['electric', 'beacon']);
        expect(lit(trigger(2, [0]), [lamp(319)])).toEqual([]);
    });

    it('are TR3’s alone', () => {
        expect(lit(trigger(0, [0]), [lamp(319)], 4)).toEqual([]);
    });

    it('light what is near, the strongest first', () => {
        const lamps = [
            { kind: 'electric' as const, room: 0, x: 0, y: 0, z: 0, reach: 2048 },
            { kind: 'electric' as const, room: 0, x: 1024, y: 0, z: 0, reach: 2048 },
        ];
        expect(lampsAt(lamps, 100, 0, 0)).toEqual([1, 2, 0, 0, 255, 255, 0, 0]);
        expect(lampsAt(lamps, 900, 0, 0)).toEqual([2, 1, 0, 0, 255, 255, 0, 0]);
        expect(lampsAt(lamps, -1500, 0, 0)).toEqual([1, 0, 0, 0, 255, 0, 0, 0]);
        expect(lampsAt(lamps, 5000, 0, 0)).toBe(UNLIT);
    });

    it('light what faces them, also when a nearer one is behind it', () => {
        const at = (x: number, z: number) => ({ kind: 'fire' as const, room: 0, x, y: 0, z, reach: 3000 });
        const wall = { x: 0, y: 0, z: 1 };
        expect(lampsAt([at(0, -500), at(0, 1000)], 0, 0, 0, wall)).toEqual([2, 0, 0, 0, 255, 0, 0, 0]);
        expect(lampsAt([at(0, -500)], 0, 0, 0, wall)).toBe(UNLIT);
        // Half turned towards it, and beside it.
        expect(lampsAt([at(Math.sqrt(3) * 500, 500), at(500, 0)], 0, 0, 0, wall)).toEqual([1, 0, 0, 0, 128, 0, 0, 0]);
    });

    it('keep the four that give most', () => {
        const row = [2000, 500, 1500, 1000, 2500].map((x) => ({ kind: 'fire' as const, room: 0, x, y: 0, z: 0, reach: 3000 }));
        expect(lampsAt(row, 0, 0, 0)).toEqual([2, 4, 3, 1, 255, 255, 255, 255]);
    });
});

describe('the flags', () => {
    it('leave room for everything at once', () => {
        const all = { corner: 3, wavers: true, water: true, slide: 2, lit: true, mode: 0, strength: 0 };
        expect(packFlags(all)).toBe(3 | 4 | 8 | (2 << 4) | (1 << 7));
        expect(packFlags({ ...all, lit: false, mode: ROOM_LIGHT_PULSE, strength: 31 })).toBe(3 | 4 | 8 | (2 << 4) | (1 << 6) | (1 << 7) | (31 << 8));
        expect(packFlags({ ...all, mode: ROOM_LIGHT_FLICKER, strength: 5 }) >> 6).toBe(1 | (5 << 2));
    });

    it('tell whether anything lives', () => {
        const nothing = { corner: 3, wavers: false, water: true, slide: 0, lit: false, mode: 0, strength: 0 };
        const turns = (run: number, flags = nothing) => Uint16Array.of(5, 0, 0, packFlags({ ...nothing, corner: 1 }), 5, 8, run, packFlags(flags));
        const still = new Int8Array(8).fill(0);
        expect(isAlive(turns(0), still)).toBe(false);
        expect(isAlive(turns(0), Int8Array.of(0, 0, 0, 0, 99, 0, 0, 0))).toBe(false);
        expect(isAlive(turns(2 << 8), still)).toBe(true);
        expect(isAlive(turns(0, { ...nothing, wavers: true }), still)).toBe(true);
        expect(isAlive(turns(0, { ...nothing, lit: true }), still)).toBe(true);
        expect(isAlive(turns(0, { ...nothing, mode: ROOM_LIGHT_FLICKER }), still)).toBe(true);
        expect(isAlive(turns(0), Int8Array.of(0, 0, 0, 0, 0, -24, 0, 0))).toBe(true);
    });
});

describe('a room under water', () => {
    const vertices = [0, 1, 2, 3].map((i) => ({ x: (i % 2) * 1024, y: i < 2 ? -4096 : 0, z: 0, shade: [1, 1, 1] as const, attributes: i === 3 ? 0x8000 : 0 }));
    const quads: Face[] = [{ vertices: [0, 1, 2, 3], texture: 0, doubleSided: false, effects: 0 }];
    const wavers = (rooms: Room[]) => {
        const chunk = buildScene(level({ engine: 2, objectTextures: [texture(0)], rooms })).chunks[0]!;
        return [0, 1, 2, 3].map((i) => (chunk.turns[i * 4 + 3]! & 4) !== 0);
    };

    it('wavers, but not at its surface nor where the file says not to', () => {
        expect(wavers([room({ flags: ROOM_WATER, vertices, quads })])).toEqual([false, false, true, false]);
        expect(wavers([room({ vertices, quads })])).toEqual([false, false, false, false]);
    });

    it('has no surface of its own under more water', () => {
        const above = room({ index: 1, flags: ROOM_WATER });
        expect(wavers([room({ flags: ROOM_WATER, vertices, quads, sectors: [{ ...floor, roomAbove: 1 }] }), above])).toEqual([true, true, true, false]);
    });
});
