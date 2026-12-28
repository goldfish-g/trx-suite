import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ROOM_WATER, type Item, type Level, type Room } from '../../../shared/level/types.ts';
import { checkView, chooseRoutes, fogFor, passesAlive, type FrameCheck, type PlannedRoute } from './plan';
import { loadRoute, storeRoute } from '../stored';
import { buildWorld, WATER } from './world';

const FLAMES: Record<number, number> = { 1: 178, 2: 252, 3: 296, 4: 463 };

/** A dim wall of one square, seen from both sides, `z` away from the zero point. */
function room(z: number, changes: Partial<Room> = {}, corners = [0, 1, 2, 3]): Room {
    const vertices = [[0, -1024], [1024, -1024], [1024, 0], [0, 0]].map(([x, y]) => ({ x: x!, y: y!, z, shade: [0.2, 0.2, 0.2] as const, attributes: 0 }));
    return {
        index: 0, x: 0, z: 0, yTop: -4096, yBottom: 0, vertices, quads: [{ vertices: corners, texture: 0, doubleSided: true, effects: 0 }], triangles: [], portals: [],
        sectorsX: 1, sectorsZ: 1, sectors: [{ floorData: 0, box: 0, roomBelow: 255, roomAbove: 255, floor: 0, ceiling: -4096 }], ambient: [1, 1, 1], statics: [],
        alternateRoom: -1, flags: 0, lightMode: 0, waterScheme: 0, ...changes,
    };
}

function level(engine: Level['engine'], rooms: Room[], items: Partial<Item>[] = [], changes: Partial<Level> = {}): Level {
    const uv = [{ u: 0, v: 0 }, { u: 64, v: 0 }, { u: 64, v: 64 }, { u: 0, v: 64 }];
    return {
        engine, tiles: new Uint8Array(256 * 256 * 4).fill(255), tileCount: 1, rooms, meshes: [], meshTree: new Int32Array(), frames: new Int16Array(), moveables: new Map(),
        statics: new Map(), objectTextures: [{ attributes: 0, tile: 0, uv }, { attributes: 0, tile: 0, uv }], animatedTextures: [], slidingRuns: 0,
        sprites: [{ tile: 0, left: 0, top: 0, right: 32, bottom: 32, reach: [0, 0, 1, 1] }], spriteRuns: new Map([[FLAMES[engine]!, { first: 0, count: 1 }]]), flybyCameras: [], floorData: new Uint16Array([0]),
        items: items.map((item) => ({ objectId: 0, room: 0, x: 512, y: 0, z: 1536, angle: 0, shade: null, dims: 0, flags: 0x3e00, code: 0, ...item })), ...changes,
    } as Level;
}

const brightness = (...args: Parameters<typeof level>) => buildWorld(level(...args)).brightness[0]!;

describe('the light of fires, for the planner', () => {
    it('is on the walls of TR3 near one, and is no brighter than the flyby draws it', () => {
        const dark = brightness(3, [room(2048)]);
        const lit = brightness(3, [room(2048)], [{ objectId: 330 }]);
        expect(dark).toBeCloseTo(0.4);
        expect(lit).toBeGreaterThan(dark + 0.1);
        expect(brightness(3, [room(2048)], Array.from({ length: 20 }, () => ({ objectId: 330 })))).toBeLessThanOrEqual(2);
        expect(brightness(3, [room(8192)], [{ objectId: 330 }])).toBe(dark);
    });

    it('is only on walls that face it in TR4', () => {
        const sides = [[0, 1, 2, 3], [3, 2, 1, 0]].map((corners) => brightness(4, [room(2048, {}, corners)], [{ objectId: 143 }]));
        expect(Math.min(...sides)).toBeCloseTo(0.4);
        expect(Math.max(...sides)).toBeGreaterThan(0.6);
    });

    it('is the same every time, and none in TR1 and TR2, whose fires throw none', () => {
        expect(brightness(4, [room(2048)], [{ objectId: 143, code: -1 }])).toBe(brightness(4, [room(2048)], [{ objectId: 143, code: -1 }]));
        expect(brightness(1, [room(2048)], [{ objectId: 179 }])).toBeCloseTo(0.4);
        expect(brightness(2, [room(2048)], [{ objectId: 253 }])).toBeCloseTo(0.4);
    });
});

describe('moving water, for the planner', () => {
    const water = (...args: Parameters<typeof level>) => (buildWorld(level(...args)).flags[0]! & WATER) !== 0;

    it('is what the flyby moves: textures that change, rooms under water, corners that ripple', () => {
        expect(water(1, [room(2048)])).toBe(false);
        expect(water(1, [room(2048)], [], { animatedTextures: [[0, 1]] })).toBe(true);
        expect(water(2, [room(2048, { flags: ROOM_WATER })])).toBe(true);
        const ripples = room(2048);
        ripples.vertices = ripples.vertices.map((v) => ({ ...v, attributes: 0x2000 }));
        expect(water(4, [ripples])).toBe(true);
        expect(water(4, [room(2048, { flags: ROOM_WATER })])).toBe(false);
    });
});

describe('a view that shows something alive', () => {
    // The camera stands at the zero point, a little up, and looks along the files' z, which is three.js's −z.
    const view = (items: Partial<Item>[], { wall = 20480, visible = null as Set<number> | null, turn = 0, tilt = 0, changes = {} as Partial<Level> } = {}) => {
        const world = buildWorld(level(3, [room(wall)], items, changes));
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, turn, 0, 'YXZ'));
        return checkView(world, new THREE.Vector3(0.5, 0.4, 0), q, fogFor(false), false, visible);
    };
    const shows = (...args: Parameters<typeof view>) => view(...args).fire;
    const showsWater = (...args: Parameters<typeof view>) => view(...args).water > 0;

    it('has a fire in it, near enough and with nothing in front', () => {
        expect(shows([])).toBe(false);
        expect(shows([{ objectId: 330, z: 4096 }])).toBe(true);
        expect(shows([{ objectId: 330, z: 12288 }])).toBe(false);
        expect(shows([{ objectId: 330, z: 4096 }], { wall: 2048 })).toBe(false);
        expect(shows([{ objectId: 330, z: 4096 }], { turn: Math.PI })).toBe(false);
        expect(shows([{ objectId: 330, z: 4096 }], { visible: new Set([5]) })).toBe(false);
    });

    it('or water that moves, near enough and in the picture', () => {
        expect(showsWater([], { wall: 700, changes: { animatedTextures: [[0, 1]] } })).toBe(true);
        expect(showsWater([], { wall: 16384, changes: { animatedTextures: [[0, 1]] } })).toBe(false);
        // Under the edge of the picture.
        expect(showsWater([], { wall: 700, tilt: 1.2, changes: { animatedTextures: [[0, 1]] } })).toBe(false);
    });
});

describe('how dark a view may be', () => {
    // A grey wall twelve squares wide and high, five squares off, seen from its middle.
    const wall = (shade: number) => {
        const far = room(5120);
        far.vertices = [[-6144, -7168], [6144, -7168], [6144, 5120], [-6144, 5120]].map(([x, y]) => ({ x: x!, y: y!, z: 5120, shade: [shade, shade, shade] as const, attributes: 0 }));
        return far;
    };
    const fault = (shade: number, items: Partial<Item>[] = [], still = false) => {
        const world = buildWorld(level(1, [wall(shade)], items), undefined, still);
        return checkView(world, new THREE.Vector3(0.5, 1, 0), new THREE.Quaternion(), fogFor(false), false).fault;
    };
    const flame = [{ objectId: 179, z: 4608 }];

    it('is less where a flame is in the picture, but not black', () => {
        expect(fault(0.13)).not.toBe('dark');
        expect(fault(0.09)).toBe('dark');
        expect(fault(0.09, flame)).not.toBe('dark');
        expect(fault(0.05, flame)).toBe('dark');
    });

    it('is not for smoke and mist, nor for a level that stands still', () => {
        expect(fault(0.09, [{ objectId: 170, z: 4608 }])).toBe('dark');
        expect(fault(0.09, flame, true)).toBe('dark');
    });
});

describe('a flight that needs its fires for light', () => {
    it('is stored as one', () => {
        const route = { kind: 'generated' as const, points: [1, -2, -3], targets: null, fov: null, roll: null, speeds: null, holds: null, look: null, rooms: [4] };
        expect(loadRoute(storeRoute(route)).byFire).toBeUndefined();
        expect(loadRoute(storeRoute({ ...route, byFire: true })).byFire).toBe(true);
    });
});

describe('a flight', () => {
    const frames = (fire: number, water: number, share: number): FrameCheck[] => Array.from({ length: 60 }, (_, i) => ({ time: i / 2, score: 1, fault: null, fire: i < fire, water: i < water ? share : 0 }));

    it('passes a fire it shows for three seconds, or water it shows as much of as a tenth of the view for as long, a fire first', () => {
        expect(passesAlive(frames(5, 5, 0.1))).toBe(null);
        expect(passesAlive(frames(0, 6, 0.1))).toBe('water');
        expect(passesAlive(frames(0, 12, 0.05))).toBe('water');
        expect(passesAlive(frames(0, 2, 0.3))).toBe('water');
        expect(passesAlive(frames(6, 40, 0.5))).toBe('fire');
    });
});

describe('the choice of flights', () => {
    /** A flight through a part of the level of its own, or through the same one as another. */
    const flight = (place: number, changes: Partial<PlannedRoute> = {}): PlannedRoute => ({
        route: { kind: 'generated', points: [0, 1, 2, 3].flatMap((i) => [place * 100 + i * 4, 1, 0]), targets: null, fov: null, roll: null, speeds: null, holds: null, look: null, rooms: [place] },
        score: 0.7, duration: 30, alive: null, known: false, ...changes,
    });
    /** Which of these flights are chosen, by their place in the list. */
    const choice = (keep: number, ...flights: PlannedRoute[]) => chooseRoutes(flights, keep).map((c) => flights.indexOf(c));
    const known = { known: true };
    const water = { alive: 'water' } as const;
    const fire = { alive: 'fire' } as const;

    it('takes the one that passes something alive of two about as good, not of a clearly better and a worse one', () => {
        expect(choice(1, flight(1), flight(2, water))).toEqual([1]);
        expect(choice(1, flight(1, { score: 0.75 }), flight(2, fire))).toEqual([1]);
        expect(choice(1, flight(1, { score: 0.8 }), flight(2, fire))).toEqual([0]);
    });

    it('keeps the ones a level has, and takes no new one that passes nothing', () => {
        expect(choice(6, flight(1, known), flight(2, known), flight(1, { score: 0.8 }), flight(3, { score: 0.8 }))).toEqual([0, 1]);
    });

    it('adds one that passes something alive where there is room', () => {
        expect(choice(6, flight(1, known), flight(2, water), flight(3, fire))).toEqual([0, 2, 1]);
        expect(choice(6, flight(1, known), flight(2, { ...water, duration: 20 }))).toEqual([0, 1]);
    });

    it('never lets one take a place', () => {
        // Through the same part of the level.
        expect(choice(6, flight(1, known), flight(2, known), flight(2, { ...fire, score: 0.9 }))).toEqual([0, 1]);
        // The level is full.
        expect(choice(2, flight(1, known), flight(2, known), flight(3, { ...fire, score: 0.9 }))).toEqual([0, 1]);
    });
});
