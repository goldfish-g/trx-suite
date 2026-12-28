import { describe, expect, it } from 'vitest';
import type { Item, Level, Room, Sector, Sprite } from '../../../shared/level/types.ts';
import { ROOM_OPEN, ROOM_WATER } from '../../../shared/level/types.ts';
import { findEmitters, fireLamps } from './emitters';
import { buildScene } from './geometry';

const LIT = 0x3e00;
const floor: Sector = { floorData: 0, box: 0, roomBelow: 255, roomAbove: 255, floor: 0, ceiling: -4096 };

function room(changes: Partial<Room> = {}): Room {
    return {
        index: 0, x: 0, z: 0, yTop: -4096, yBottom: 0, vertices: [], quads: [], triangles: [], portals: [],
        sectorsX: 1, sectorsZ: 1, sectors: [floor], ambient: [1, 1, 1], statics: [], alternateRoom: -1, flags: 0,
        lightMode: 0, waterScheme: 0, ...changes,
    };
}

const sprites: Sprite[] = [0, 1, 2].map((tile) => ({ tile, left: 0, top: 64, right: 32, bottom: 128, reach: [-10, -80, 10, 5] }));
const RUNS: Record<number, number[]> = { 1: [178, 153], 2: [252, 230], 3: [296], 4: [463] };

function level(engine: Level['engine'], items: Partial<Item>[], changes: Partial<Level> = {}): Level {
    return {
        engine, tiles: new Uint8Array(4), tileCount: 1, rooms: [room()], meshes: [], meshTree: new Int32Array(), frames: new Int16Array(),
        moveables: new Map(), statics: new Map(), objectTextures: [], animatedTextures: [], slidingRuns: 0, sprites,
        spriteRuns: new Map(RUNS[engine]!.map((id) => [id, { first: 1, count: 2 }])), flybyCameras: [], floorData: new Uint16Array([0]),
        items: items.map((item) => ({ objectId: 0, room: 0, x: 512, y: -256, z: 2048, angle: 0, shade: null, dims: 0, flags: LIT, code: 0, ...item })),
        ...changes,
    } as Level;
}

const find = (engine: Level['engine'], items: Partial<Item>[], changes: Partial<Level> = {}) => findEmitters(level(engine, items, changes), new Set())?.emitters ?? [];

describe('fires, smoke and mist', () => {
    it('are other objects in every game', () => {
        expect(find(1, [{ objectId: 179 }, { objectId: 170 }, { objectId: 253 }]).map(({ kind }) => kind)).toEqual(['flame', 'splash']);
        expect(find(2, [{ objectId: 253 }, { objectId: 244 }, { objectId: 179 }]).map(({ kind }) => kind)).toEqual(['flame', 'splash']);
        expect(find(3, [330, 331, 332, 333, 334, 335, 336, 305].map((objectId) => ({ objectId }))).map(({ kind }) => kind)).toEqual(['big', 'small', 'grate', 'side', 'white', 'black', 'steam', 'mist']);
        expect(find(4, [143, 144, 145, 380, 381, 382, 385].map((objectId) => ({ objectId }))).map(({ kind }) => kind)).toEqual(['fire', 'fire', 'spread', 'white', 'black', 'steam', 'mist']);
    });

    it('burn from the start or when Lara walks in, not when a switch lights them', () => {
        const trigger = (type: number) => ({ floorData: new Uint16Array([0, 0x8004 | (type << 8), LIT, 0x8000]), rooms: [room({ sectors: [{ ...floor, floorData: 1 }] })] });
        expect(find(3, [{ objectId: 330, flags: 0 }])).toEqual([]);
        expect(find(3, [{ objectId: 330, flags: 0 }], trigger(0))).toHaveLength(1);
        expect(find(3, [{ objectId: 330, flags: 0 }], trigger(2))).toEqual([]);
    });

    it('do not burn in a room that only shows after the level flips, nor without pictures', () => {
        expect(buildScene(level(3, [{ objectId: 330 }, { objectId: 330, room: 1 }], { rooms: [room({ alternateRoom: 1 }), room({ index: 1 })] })).fires?.emitters).toHaveLength(1);
        expect(find(3, [{ objectId: 330 }], { spriteRuns: new Map() })).toEqual([]);
        expect(findEmitters(level(3, []), new Set())).toBeNull();
    });

    it('have the pictures of their game, half a texel inside their edges', () => {
        const fires = findEmitters(level(2, [{ objectId: 253 }]), new Set())!;
        expect(fires.pictures).toHaveLength(2);
        expect(fires.pictures[0]).toEqual({ tile: 1, left: 0.5 / 256, top: 64.5 / 256, right: 31.5 / 256, bottom: 127.5 / 256, reach: [-10, -80, 10, 5] });
    });

    it('know whether the wind reaches them', () => {
        const smoke = [{ objectId: 334 }];
        expect(find(3, smoke)[0]!.open).toBe(false);
        expect(find(3, smoke, { rooms: [room({ flags: ROOM_OPEN })] })[0]!.open).toBe(true);
    });

    it('rest longer between two bursts in the Madubu Gorge', () => {
        const side = level(3, [{ objectId: 333 }]);
        expect(findEmitters(side, new Set(), 'temple.tr2')!.rest).toBe(60);
        expect(findEmitters(side, new Set(), 'RAPIDS.TR2')!.rest).toBe(120);
    });
});

describe('TR4’s codes', () => {
    it('make a fire on a wall big or small, and move it off the wall', () => {
        const [plain, small, still] = find(4, [{ objectId: 144, angle: 0x4000 }, { objectId: 144, code: 1, angle: 0x8000 }, { objectId: 144, code: 123, angle: 0x4000 }]);
        expect(plain).toMatchObject({ x: 768, y: -320, z: 2048, size: 1, lights: 1600 });
        expect(small).toMatchObject({ x: 512, y: -320, z: 1792, size: 0, lights: 0 });
        expect(still).toMatchObject({ x: 512, y: -320, z: 2048, size: 1, lights: 0 });
    });

    it('make a fire on the ground a jet', () => {
        const [fire, jet, pushed] = find(4, [{ objectId: 143, code: 5 }, { objectId: 143, code: -51 }, { objectId: 143, code: -7 }]);
        expect(fire).toMatchObject({ kind: 'fire', size: 2, lights: 2560, z: 2048 });
        expect(jet).toMatchObject({ kind: 'jet', size: 51, z: 2048 });
        expect(pushed).toMatchObject({ kind: 'jet', size: 7, z: 2560 });
    });

    it('leave out what is no fire, what wanders off, and steam under water', () => {
        expect(find(4, [{ objectId: 145, code: 1 }, { objectId: 144, code: 2 }, { objectId: 144, code: -3 }])).toEqual([]);
        const flooded = { rooms: [room({ flags: ROOM_WATER })] };
        expect(find(4, [{ objectId: 382 }], flooded)).toEqual([]);
        expect(find(3, [{ objectId: 336 }], flooded)).toHaveLength(1);
    });
});

describe('the light of fires', () => {
    it('is TR3’s and TR4’s alone', () => {
        const lamps = (engine: Level['engine'], ids: number[]) => fireLamps(findEmitters(level(engine, ids.map((objectId) => ({ objectId }))), new Set())!).map(({ emitter }) => emitter);
        expect(lamps(1, [179, 170])).toEqual([]);
        expect(lamps(2, [253, 244])).toEqual([]);
        expect(lamps(3, [334, 330, 305, 331])).toEqual([1, 3]);
        expect(lamps(4, [382, 144, 145, 143])).toEqual([1, 3]);
    });

    it('falls on what faces it in TR4, and on everything near in TR3', () => {
        // A floor under the fire and a ceiling over it that faces away.
        const vertices = [0, 1].flatMap((up) => [[0, 0], [1024, 0], [1024, 1024], [0, 1024]].map(([x, z]) => ({ x: x!, y: up === 1 ? -512 : 0, z: z!, shade: [0.5, 0.5, 0.5] as const, attributes: 0 })));
        const face = (first: number) => ({ vertices: [0, 1, 2, 3].map((i) => first + i), texture: 0, doubleSided: false, effects: 0 });
        const texture = { attributes: 0, tile: 3, uv: [{ u: 0, v: 0 }, { u: 64, v: 0 }, { u: 64, v: 64 }, { u: 0, v: 64 }] };
        const shares = (engine: Level['engine'], objectId: number, flip: boolean) => {
            const quads = [face(0)].map((quad) => (flip ? { ...quad, vertices: [...quad.vertices].reverse() } : quad));
            const chunk = buildScene(level(engine, [{ objectId, x: 512, y: -256, z: 512 }], { rooms: [room({ vertices, quads })], objectTextures: [texture] })).chunks[0]!;
            return [0, 1, 2, 3].map((i) => ({ tile: chunk.turns[i * 4]! & 255, share: chunk.turns[i * 4]! >> 8, lamp: chunk.turns[i * 4 + 3]! >> 7 }));
        };
        const sides = [shares(4, 143, false), shares(4, 143, true)];
        // One way round the floor faces the fire, at the same slant from every corner; the other way it gets nothing.
        const facing = sides.find((side) => side[0]!.share > 0)!;
        const away = sides.find((side) => side !== facing)!;
        for (const corner of facing) expect(corner).toEqual({ tile: 3, share: Math.round((200 * 256) / Math.hypot(256, 512, 512)), lamp: 1 });
        for (const corner of away) expect(corner).toEqual({ tile: 3, share: 0, lamp: 0 });
        for (const corner of shares(3, 330, false)) expect(corner).toEqual({ tile: 3, share: 100, lamp: 1 });
    });
});
