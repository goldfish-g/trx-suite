import { describe, expect, it } from 'vitest';
import type { Face, Item, Level, Mesh, MoveableDef, ObjectTexture, Room } from '../../../shared/level/types.ts';
import { ROOM_LIGHT_PULSE, ROOM_WATER } from '../../../shared/level/types.ts';
import { buildScene, CLOUD_LENGTH } from './geometry';
import { tr4Horizon } from './horizons';
import { LAND_LENGTH, LAND_PIECES } from './railway';

const corners = [{ u: 0, v: 0 }, { u: 64, v: 0 }, { u: 64, v: 64 }, { u: 0, v: 64 }];
const texture = (tile: number): ObjectTexture => ({ attributes: 0, tile, uv: corners });

function room(changes: Partial<Room> = {}): Room {
    return {
        index: 0, x: 0, z: 0, yTop: -4096, yBottom: 0, vertices: [], quads: [], triangles: [], portals: [], sectorsX: 1, sectorsZ: 1,
        sectors: [{ floorData: 0, box: 0, roomBelow: 255, roomAbove: 255, floor: 0, ceiling: -4096 }], ambient: [1, 1, 1], statics: [],
        alternateRoom: -1, flags: 0, lightMode: 0, waterScheme: 0, ...changes,
    };
}

function level(changes: Partial<Level> = {}): Level {
    return {
        engine: 3, tiles: new Uint8Array(4), tileCount: 2, rooms: [room()], meshes: [], meshTree: new Int32Array(), frames: new Int16Array(),
        moveables: new Map(), statics: new Map(), objectTextures: [texture(0), texture(1)], animatedTextures: [], slidingRuns: 0, sprites: [], spriteRuns: new Map(), items: [],
        flybyCameras: [], floorData: new Uint16Array(), ...changes,
    } as Level;
}

const face = (vertices: number[], number = 0): Face => ({ vertices, texture: number, doubleSided: false, effects: 0 });
const mesh = (points: number[][], quads: Face[], triangles: Face[]): Mesh => ({
    vertices: points.map(([x, y, z]) => ({ x: x!, y: y!, z: z! })), normals: null, shades: null, quads, triangles, empty: false,
});
const onlyMesh = (id: number) => new Map<number, MoveableDef>([[id, { objectId: id, meshCount: 1, firstMesh: 0, meshTree: 0, frame: 0, animation: 0 }]]);

describe('the pyramid that marks what steers a level', () => {
    const pyramid = (reach: number) => mesh(
        [[-5, 12, reach], [116, 120, -reach], [-116, 120, -reach], [-116, -120, -reach], [116, -120, -reach]],
        [face([1, 2, 3, 4])],
        [face([0, 1, 2]), face([0, 2, 3]), face([0, 3, 4]), face([0, 4, 1])],
    );
    const drawn = (engine: 2 | 3 | 4, shape: Mesh) => buildScene(level({
        engine, meshes: [shape], moveables: onlyMesh(305), items: [{ objectId: 305, room: 0, x: 0, y: 0, z: 0, angle: 0, flags: 0 } as Item],
    })).chunks.length;

    it('is never drawn', () => {
        expect(drawn(3, pyramid(177))).toBe(0);
        expect(drawn(4, pyramid(177))).toBe(0);
    });

    it('is only that very shape, and only in the games that have it', () => {
        expect(drawn(3, pyramid(176))).toBe(1);
        expect(drawn(2, pyramid(177))).toBe(1);
    });
});

describe('the colour of water', () => {
    const vertices = [0, 1, 2, 3].map((i) => ({ x: (i % 2) * 1024, y: i < 2 ? -4096 : 0, z: 0, shade: [1, 1, 1] as const, attributes: 0 }));
    const light = (engine: 3 | 4) => [...buildScene(level({ engine, rooms: [room({ flags: ROOM_WATER, vertices, quads: [face([0, 1, 2, 3])] })] })).chunks[0]!.shades.slice(0, 3)];

    it('lies over the water rooms of the first three games, and not over TR4’s, whose light has it already', () => {
        expect(light(3)).toEqual([0.55, 0.85, 1].map((n) => expect.closeTo(n, 5)));
        expect(light(4)).toEqual([1, 1, 1]);
    });
});

describe('things that stand in a room', () => {
    const block: Mesh = { ...mesh([[0, 0, 0], [512, 0, 0], [512, -512, 0], [0, -512, 0]], [face([0, 1, 2, 3])], []), shades: [4096, 4096, 6144, 6144] };
    const placed = { x: 0, y: 0, z: 0, rotation: 0, shade: [0.75, 0.75, 0.75] as const, dims: 2048, objectId: 7 };
    const statics = new Map([[7, { objectId: 7, mesh: 0 }]]) as unknown as Level['statics'];
    const drawn = (changes: Partial<Room>, engine: 1 | 2 | 3 | 4 = 2) => buildScene(level({ engine, meshes: [block], statics, rooms: [room({ statics: [placed], ...changes })] })).chunks[0]!;

    it('are lit by their corners’ own light and the one they are placed in', () => {
        const reds = [...drawn({}).shades].filter((_, i) => i % 3 === 0);
        expect(reds).toEqual([0.75, 0.75, 0.25, 0.25]);
        expect([...drawn({}, 4).shades].filter((_, i) => i % 3 === 0)).toEqual([0.375, 0.375, 0.1875, 0.1875]);
    });

    it('change with the light of a TR2 room by what the file says', () => {
        const light = (changes: Partial<Room>) => drawn(changes).turns[3]! >> 6;
        expect(light({})).toBe(0);
        expect(light({ lightMode: ROOM_LIGHT_PULSE })).toBe(1 | ((ROOM_LIGHT_PULSE - 1) << 1) | (20 << 2));
        expect(light({ lightMode: ROOM_LIGHT_PULSE, statics: [{ ...placed, dims: 0 }] })).toBe(0);
    });
});
describe('an object without a light of its own', () => {
    const block: Mesh = mesh([[0, 0, 0], [512, 0, 0], [512, -512, 0], [0, -512, 0]], [face([0, 1, 2, 3])], []);
    const corner = (x: number, light: number) => ({ x, y: 0, z: 0, shade: [light, light, light] as const, attributes: 0 });
    const hanging = { objectId: 119, room: 0, x: 0, y: -20000, z: 0, angle: 0, shade: null, dims: 0, flags: 0, code: 0 } as Item;
    const brightest = (changes: Partial<Room>, item = hanging) => {
        const vertices = [corner(0, 0.5), corner(1024, 0.5), corner(8192, 0.1)] as unknown as Room['vertices'];
        const scene = buildScene(level({ meshes: [block], moveables: onlyMesh(119), items: [item], rooms: [room({ vertices, ...changes })] }));
        return Math.max(...scene.chunks.flatMap((chunk) => [...chunk.shades]));
    };

    it('has the light of the corners near it', () => {
        const near = brightest({ ambient: [0, 0, 0] }, { ...hanging, y: 0 });
        expect(near).toBeGreaterThan(0);
    });

    it('is lit by the whole room when no corner is near, and by the room’s own light if that is brighter', () => {
        const far = brightest({ ambient: [0, 0, 0] });
        expect(far).toBeGreaterThan(0);
        expect(brightest({ ambient: [1, 1, 1] })).toBeGreaterThan(far);
    });
});

describe('a sky', () => {
    // A dome: a cap of one colour, a ring of clouds, and a fan of one colour under it. The last tile holds the colours.
    const dome = mesh(
        [[0, -3000, 0], [900, -1000, 0], [0, -1000, 900], [900, 0, 0], [0, 0, 900], [0, 2000, 0]],
        [face([1, 2, 4, 3])],
        [face([0, 1, 2], 1), face([5, 3, 4], 1)],
    );
    const light = (engine: 2 | 3, id: number) => {
        const { sky } = buildScene(level({ engine, meshes: [dome], moveables: onlyMesh(id) }));
        const at = (corner: number) => sky!.shades[corner * 3]!;
        return { ring: at(0), cap: at(4), fan: at(7) };
    };

    it('is lit evenly, and black under TR3’s clouds', () => {
        const even = expect.closeTo(215 / 255, 5);
        expect(light(3, 355)).toEqual({ ring: even, cap: even, fan: 0 });
        expect(light(2, 254)).toEqual({ ring: 1, cap: 1, fan: 1 });
    });

    it('has the camera in its middle, wherever its first frame moves it', () => {
        const top = (y: number) => Math.max(...buildScene(level({
            meshes: [dome], moveables: onlyMesh(355), frames: Int16Array.of(0, 0, 0, 0, 0, 0, 0, y, 0, 0, 0),
        })).sky!.positions.filter((_, i) => i % 3 === 1));
        expect(top(0)).toBeCloseTo(3000 / 1024, 5);
        expect(top(-619)).toBeCloseTo(3000 / 1024, 5);
    });
});

describe('TR4’s clouds', () => {
    const horizon = { tint: [0.5, 1, 1.5], drift: 16, glows: false, haze: null } as const;
    const dome = mesh([[0, 0, 0], [900, 0, 0], [0, 0, 900]], [], [face([0, 1, 2])]);

    it('are a sheet of their own that looks the same after one picture of them', () => {
        const { clouds, sky } = buildScene(level({ engine: 4, meshes: [dome], moveables: onlyMesh(459) }), horizon);
        expect(sky!.positions.length).toBe(9);
        expect(clouds!.drift).toBe(16);
        const xs = clouds!.sheet.positions.filter((_, i) => i % 3 === 0);
        const ys = clouds!.sheet.positions.filter((_, i) => i % 3 === 1);
        expect(new Set(ys)).toEqual(new Set([1.5]));
        // Every edge lies a whole number of pictures from every other.
        expect([...xs].every((x) => ((x / (CLOUD_LENGTH / 1024)) * 2) % 1 === 0)).toBe(true);
        expect([...clouds!.sheet.shades.slice(0, 3)]).toEqual([0.5, 1, 1.5]);
    });

    it('are only there where the level’s script has them', () => {
        expect(buildScene(level({ engine: 4, meshes: [dome], moveables: onlyMesh(459) }), null).clouds).toBeNull();
        expect(buildScene(level({ engine: 3, meshes: [dome], moveables: onlyMesh(355) })).clouds).toBeNull();
    });
});

describe('the edge of TR4’s skybox', () => {
    // A ring at its foot, and above it one the file marks.
    const points = [[-900, -1000, 0], [900, -1000, 0], [900, -500, 0], [-900, -500, 0], [900, 0, 0], [-900, 0, 0]];
    const box = mesh(points, [face([3, 2, 4, 5]), { ...face([0, 1, 2, 3]), effects: 1 }], []);
    const sky = (file: string) => buildScene(level({ engine: 4, meshes: [box], moveables: onlyMesh(459) }), tr4Horizon(file)).sky!;
    /** The corners of the faces that lay a colour over the others: how high, how strong, and the colour. */
    const veils = (file: string) => {
        const { indices, veilStart, positions, uvs, shades } = sky(file);
        return [...new Set(indices.slice(veilStart))].sort((a, b) => a - b).map((i) => [positions[i * 3 + 1]! * 1024 + 0, uvs[i * 2], [...shades.slice(i * 3, i * 3 + 3)]]);
    };

    it('fades the clouds into black', () => {
        const black = [0, 0, 0];
        expect(veils('bikebit.tr4')).toEqual([[1000, 0, black], [1000, 0, black], [500, 1, black], [500, 1, black]]);
        const { additiveStart, veilStart } = sky('bikebit.tr4');
        expect([additiveStart, veilStart]).toEqual([6, 6]);
    });

    it('glows over Alexandria', () => {
        expect(veils('alexhub.tr4')).toEqual([]);
        const { additiveStart, veilStart } = sky('alexhub.tr4');
        expect([additiveStart, veilStart]).toEqual([6, 12]);
    });

    it('stands in a haze in the desert', () => {
        const sand = [0xe2, 0x97, 0x76].map((part) => expect.closeTo(part / 255, 5));
        expect(buildScene(level({ engine: 4 }), tr4Horizon('jeepchas.tr4')).haze).toEqual(sand);
        expect(buildScene(level({ engine: 4 }), tr4Horizon('bikebit.tr4')).haze).toBeNull();
        expect(veils('jeepchas.tr4').slice(4, 11)).toEqual([
            [500, 0, sand], [500, 0, sand], [0, 1, sand], [0, 1, sand], // over the ring
            [0, 1, sand], [0, 1, sand], [-1024, 1, sand], // and all of it below
        ]);
    });
});

describe('the land that runs past a train', () => {
    const block = mesh([[0, 0, 0], [512, 0, 0], [512, -512, 0], [0, -512, 0]], [face([0, 1, 2, 3])], []);
    const statics = new Map([20, 22, 23, 36, 37, 38, 39].map((objectId) => [objectId, { objectId, mesh: 0 }])) as unknown as Level['statics'];
    const train = level({ engine: 4, meshes: [block], statics, animatedTextures: [[1, 0, 1, 0, 1, 0]], slidingRuns: 1 });

    it('is only there where the program lays it', () => {
        expect(buildScene(train, null, 11, 'karnak1.tr4').land).toBeNull();
        expect(buildScene(level({ engine: 4 }), null, 11, 'train.tr4').land).toBeNull();
    });

    it('is the ground around the camera and one round of dunes and posts, all at one speed', () => {
        const land = buildScene(train, null, 11, 'train.tr4').land!;
        expect(land.speed).toBe(352);
        const span = ({ positions }: { positions: Float32Array }, axis: number) => {
            const values = [...positions].filter((_, i) => i % 3 === axis);
            return [Math.min(...values), Math.max(...values)];
        };
        expect(span(land.ground, 0)).toEqual([-28, 28]);
        // From the foot of one row of dunes to that of the other, a little lower beside the track.
        expect(span(land.ground, 2)).toEqual([-57, -46]);
        expect(span(land.ground, 1)).toEqual([-0.25, expect.closeTo(0)]);
        expect(land.sides.positions.length / 12).toBe(2 * LAND_PIECES + 10);
        expect(span(land.sides, 0)[1]).toBeLessThan(LAND_LENGTH / 1024);
    });
});
