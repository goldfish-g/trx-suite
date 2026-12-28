import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Face, Mesh, Room } from '../../../shared/level/types.ts';
import { ROOM_OPEN } from '../../../shared/level/types.ts';
import { Movers, type PlacedMesh } from './moves';

const face = (...vertices: number[]): Face => ({ vertices, texture: 0, doubleSided: false, effects: 0 });
/** A mesh of corners in squares, y up. */
const mesh = (points: number[][], quads: Face[] = [], shades: number[] | null = null): Mesh =>
    ({ vertices: points.map(([x, y, z]) => ({ x: x! * 1024, y: -y! * 1024, z: z! * 1024 })), normals: null, shades, quads, triangles: [], empty: false });
const at = (made: Mesh, x: number, y: number, z: number): PlacedMesh => ({ mesh: made, matrix: new Matrix4().makeTranslation(x, y, -z) });
const outside = { flags: ROOM_OPEN } as Room;
const inside = { flags: 0 } as Room;
const cube = mesh([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [face(0, 1, 2, 3)]);

describe('what moves by itself', () => {
    it('is nothing in a level nobody has looked through', () => {
        const movers = new Movers('unknown.tr2');
        expect(movers.ofThing('items', 14, outside, [at(cube, 0, 0, 0)])).toBeNull();
        expect(movers.ofPlace(new Vector3(32, 1, -84))).toBe(0);
        expect(movers.list).toEqual([]);
    });

    it('is a boat as one, and each boat for itself', () => {
        const movers = new Movers('BOAT.TR2');
        const boat = movers.ofThing('items', 14, outside, [at(cube, 40, 0, 30), at(cube, 40, 1, 30)])!;
        expect(boat.corners).toEqual([[1, 1, 1, 1], [1, 1, 1, 1]]);
        expect(movers.ofThing('items', 14, outside, [at(cube, 50, 0, 30)])!.corners).toEqual([[2, 2, 2, 2]]);
        expect(movers.list[0]!.phase).not.toBe(movers.list[1]!.phase);
        expect(movers.ofThing('items', 15, outside, [at(cube, 40, 0, 30)])).toBeNull();
    });

    it('is only the rotors of a helicopter', () => {
        const movers = new Movers('platform.tr2');
        expect(movers.ofThing('items', 228, inside, [cube, cube, cube].map((made) => at(made, 44, 9, 74)))!.corners).toEqual([[0, 0, 0, 0], [1, 1, 1, 1], [2, 2, 2, 2]]);
        expect(movers.list.map(({ turns }) => Math.sign(turns))).toEqual([1, -1]);
    });

    it('is a ship built of the level’s own walls, with what stands on it, and not the ice beside it', () => {
        const movers = new Movers('antarc.tr2');
        expect(movers.ofPlace(new Vector3(29, 6, -20))).toBe(1);
        expect(movers.ofPlace(new Vector3(24, 8, -30))).toBe(1);
        expect(movers.ofPlace(new Vector3(22, 9.5, -20))).toBe(0);
        expect(movers.ofThing('statics', 44, outside, [at(cube, 25, 6, 40)])!.corners).toEqual([[1, 1, 1, 1]]);
        expect(movers.ofThing('statics', 44, outside, [at(cube, 45, 6, 40)])).toBeNull();
        expect(movers.list.length).toBe(1);
    });

    it('is cloth from its line down, each part in its own time, and less of it indoors', () => {
        const cloth = mesh([[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]], [face(0, 1, 2, 3)]);
        const movers = new Movers('boat.tr2');
        const [corners] = movers.ofThing('statics', 32, outside, [at(cloth, 10, 0, 10)])!.corners;
        expect(corners!.slice(0, 2)).toEqual([0, 0]);
        expect(new Set(corners!.slice(2)).size).toBe(2);
        const [one, two] = corners!.slice(2).map((number) => movers.list[number - 1]!);
        expect(one!.phase).not.toBeCloseTo(two!.phase);
        for (const { at: [, up] } of movers.list) expect(up).toBeCloseTo(1);
        const closed = new Movers('boat.tr2');
        closed.ofThing('statics', 32, inside, [at(cloth, 10, 0, 10)]);
        expect(closed.list[0]!.swing).toBeLessThan(one!.swing / 2);
    });

    it('is the cloth of two neighbours as one where they meet', () => {
        const cloth = mesh([[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]], [face(0, 1, 2, 3)]);
        const movers = new Movers('boat.tr2');
        const [first] = movers.ofThing('statics', 49, outside, [at(cloth, 10, 0, 10)])!.corners;
        const [second] = movers.ofThing('statics', 49, outside, [at(cloth, 11, 0, 10)])!.corners;
        expect(first![2]).toBe(second![3]);
        expect(movers.list.length).toBe(3);
    });

    it('is the glass of a lantern, and not the arm that holds it', () => {
        const lantern = mesh([
            [-0.5, 0.9, 0], [0.3, 0.9, 0], [0.3, 0.8, 0], [-0.5, 0.8, 0],
            [0.15, 0.8, 0], [0.35, 0.8, 0], [0.35, 0.5, 0], [0.15, 0.5, 0],
        ], [face(0, 1, 2, 3), face(4, 5, 6, 7)]);
        expect(new Movers('boat.tr2').ofThing('statics', 30, outside, [at(lantern, 5, 0, 5)])!.corners).toEqual([[0, 0, 0, 0, 1, 1, 1, 1]]);
    });

    it('is a wheel of which only the lower half shows', () => {
        const half = mesh([[0, 0, 0.5], [0, 0, -1.5], [0, -1, -0.5]], [], [7000, 1000, 4000]);
        const movers = new Movers('train.tr4');
        const wheel = movers.ofThing('statics', 34, outside, [at(half, 10, 1, 52)])!;
        expect(wheel.corners).toEqual([[1, 1, 1]]);
        expect(wheel.again).toEqual([2, 2, 2]);
        // The same light all round: it does not turn with the wheel.
        expect(wheel.shades).toEqual([4000, 4000, 4000]);
        expect(movers.list.map(({ phase, under }) => [phase, under])).toEqual([[0, 1], [0.5, 1]]);
        expect(movers.list[0]!.at).toEqual([10, 1, -51.5].map((n) => expect.closeTo(n)));
    });
});
