// Things that move by themselves in the levels the menu flies through: boats
// that rock on the water, washing and lanterns that sway, wheels and rotors
// that turn. In the games most of them stand still, or only move once Lara
// has set them off. Worked out once when the level is read: every corner that
// moves is given the number of a mover, and src/flyby/movers.ts says where
// each mover is at a moment.

import { Matrix4, Vector3 } from 'three';
import { ROOM_OPEN, type Mesh, type Room } from '../../../shared/level/types.ts';
import { UNIT } from '../../../shared/level/pose.ts';

type Place = readonly [x: number, up: number, z: number];

/** Something that rocks, sways or turns as one, in three.js space. */
export interface Mover {
    /** What it turns about. */
    at: Place;
    axis: Place;
    /** Turns a second about the axis, all the time. */
    turns: number;
    /** How far it swings about the axis, and across it, in radians. */
    swing: number;
    cross: number;
    /** How far it rises and falls, in squares. */
    lift: number;
    /** How long a swing takes, and where in it, or in its turn, this one starts, 0–1. */
    seconds: number;
    phase: number;
    /** What comes up over this height is out of sight: it stays there. Infinity for most. */
    under: number;
}

// ---------------------------------------------------------------- the ways to move

/** Rocks on the water, about its own length and a little across it. Degrees, squares and seconds. */
interface Rocks {
    way: 'rocks';
    swing: number;
    cross: number;
    lift: number;
    seconds: number;
}

/** Swings from a point of the mesh, or from the middle of its top. */
interface Hangs {
    way: 'hangs';
    swing: number;
    seconds: number;
    /** In squares: the point it hangs from, and how far to the side of it what hangs there reaches. The rest of the mesh holds it. */
    from?: Place;
    reach?: number;
}

/** Cloth on a line or a pole: each part of it swings in its own time, as the wind goes along it. */
interface Blows {
    way: 'blows';
    swing: number;
    seconds: number;
}

/** Turns about an axis through a point of the mesh. */
interface Turns {
    way: 'turns';
    turns: number;
    axis: Place;
    centre?: Place;
    /** The mesh is only the lower half of a wheel, which hides the rest: the other half comes round to take its place, lit alike all round. */
    half?: boolean;
}

/** What moves: placed meshes, objects or parts of them, and what lies in a box of the level itself. */
interface Rule {
    statics?: readonly number[];
    items?: readonly number[];
    parts?: readonly number[];
    /** Built of the level's own walls: all in these boxes, and the things named above, is one thing that moves about `centre`. */
    boxes?: readonly (readonly [from: Place, to: Place])[];
    centre?: Place;
    move: Rocks | Hangs | Blows | Turns;
}

const BOAT: Rocks = { way: 'rocks', swing: 2.2, cross: 1, lift: 0.015, seconds: 3.6 };
const WASHING: Blows = { way: 'blows', swing: 7, seconds: 3.1 };
const BANNER: Blows = { way: 'blows', swing: 6, seconds: 3.4 };
const LANTERN: Hangs = { way: 'hangs', swing: 2.5, seconds: 3.2 };

/** By the level's file, with the numbers the game gives its things there. */
const RULES: Record<string, readonly Rule[]> = {
    // Venice: gondolas, motor boats, washing, the edges of the awnings, lanterns.
    'boat.tr2': [
        { items: [14, 24], move: BOAT },
        { statics: [32, 33], move: WASHING },
        { statics: [49], move: BANNER },
        { statics: [30], move: { ...LANTERN, from: [0.25, 0.86, 0], reach: 0.2 } },
    ],
    'venice.tr2': [
        { items: [14], move: BOAT },
        { statics: [49], move: BANNER },
        { statics: [46], move: { ...BANNER, swing: 3 } },
    ],
    // The seaplane in its dock: hull and wings are the level's own.
    'rig.tr2': [
        {
            statics: [11, 12, 13, 14, 15, 16, 17, 18],
            items: [76],
            boxes: [
                [[30.9, 0.7, 78.9], [34.1, 3.4, 93.9]],
                [[23.9, 2, 81.9], [41.1, 3.4, 85.1]],
            ],
            centre: [32.5, 1.3, 84],
            move: { way: 'rocks', swing: 0.9, cross: 0.5, lift: 0.025, seconds: 5.2 },
        },
    ],
    // The rotors of the helicopters: two on one mast, or one and a small one at the tail.
    'platform.tr2': [
        { items: [228], parts: [1], move: { way: 'turns', turns: 2.3, axis: [0, 1, 0] } },
        { items: [228], parts: [2], move: { way: 'turns', turns: -2.3, axis: [0, 1, 0] } },
    ],
    'wall.tr2': [
        { items: [259], parts: [1], move: { way: 'turns', turns: 2.3, axis: [0, 1, 0] } },
        { items: [259], parts: [2], move: { way: 'turns', turns: 2.9, axis: [1, 0, 0] } },
    ],
    // Barkhang: banners, pennants on their poles, two kinds of lantern.
    'monastry.tr2': [
        { statics: [16, 36], move: BANNER },
        { statics: [37], move: { ...LANTERN, from: [-0.25, 0.85, 0], reach: 0.2 } },
        { statics: [38], move: LANTERN },
    ],
    // The red ship among the ice floes, all of it the level's own: hull, bow, houses, bridge, funnel, and the dinghy that hangs at the bow. The cliff beside it stands still.
    'antarc.tr2': [
        {
            boxes: [
                [[21.9, 0.5, 9.9], [29.1, 6.6, 46.1]],
                [[23.9, 6.6, 9.9], [26.1, 7.1, 13.1]],
                [[22.9, 6.6, 14.9], [28.1, 9.9, 31.1]],
                [[21.9, 6.6, 28.9], [29.1, 8.4, 31.1]],
                [[24.9, 9.9, 15.9], [26.1, 11.1, 18.1]],
                [[24.4, 4.9, 9.4], [26.6, 5.9, 9.6]],
            ],
            centre: [25.5, 1.3, 28],
            move: { way: 'rocks', swing: 0.55, cross: 0.12, lift: 0.03, seconds: 8.5 },
        },
    ],
    // The balloon.
    'slinc.tr2': [{ items: [116], move: { way: 'rocks', swing: 1.4, cross: 1, lift: 0.12, seconds: 7.5 } }],
    // A fan under the ceiling, and curtains at the window.
    'alexhub.tr4': [
        { items: [431], parts: [1], move: { way: 'turns', turns: 0.55, axis: [0, 1, 0] } },
        { statics: [19], move: BANNER },
    ],
    // The Lost Library: torn banners and lamps on chains.
    'library.tr4': [
        { items: [443], move: BANNER },
        { items: [445], move: { ...LANTERN, swing: 2, from: [0, 1.11, 0], reach: 9 } },
    ],
    // Washing over the streets of Cairo.
    'bikebit.tr4': [{ items: [437], move: WASHING }],
    // The locomotive's driving wheels, as fast as the ground runs past.
    'train.tr4': [{ statics: [34], move: { way: 'turns', turns: 0.84, axis: [1, 0, 0], centre: [0, 0, -0.5], half: true } }],
};

/** In rooms the wind does not reach, cloth and lanterns sway this much of it. */
const INDOORS = 0.45;

// ---------------------------------------------------------------- marking the corners

/** A mesh of a thing, where the thing's place and pose put it. */
export interface PlacedMesh {
    mesh: Mesh;
    matrix: Matrix4;
}

/** The movers of a thing's corners, mesh by mesh. */
interface Moves {
    corners: number[][];
    /** It is there a second time, with these: the other half of a wheel. */
    again: number[] | null;
    /** The own light of its corners, where it is not the file's. */
    shades: number[] | null;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** A number from 0 to 1 for a place, so that neighbours do not move as one. */
const phaseOf = (x: number, z: number): number => (((x * 0.618 + z * 0.377) % 1) + 1) % 1;
const cornerOf = ({ mesh, matrix }: PlacedMesh): Vector3[] => mesh.vertices.map((v) => new Vector3(v.x * UNIT, -v.y * UNIT, -v.z * UNIT).applyMatrix4(matrix));
/** From squares as the level's files count them, z the other way round, to three.js space. */
const toThree = ([x, up, z]: Place): Vector3 => new Vector3(x, up, -z);
const place = ({ x, y, z }: Vector3): Place => [x, y, z];

/** Which of a mesh's corners hang together by its faces. */
function pieces(mesh: Mesh): number[] {
    const parent = mesh.vertices.map((_, i) => i);
    const find = (i: number): number => {
        while (parent[i] !== i) i = parent[i]!;
        return i;
    };
    for (const { vertices } of [...mesh.quads, ...mesh.triangles]) {
        for (const vertex of vertices) if (parent[vertex] !== undefined) parent[find(vertex)] = find(vertices[0]!);
    }
    return parent.map((_, i) => find(i));
}

export class Movers {
    readonly list: Mover[] = [];
    private readonly rules: readonly Rule[];
    /** The movers of things that move as one, and of pieces of cloth by where they hang. */
    private readonly known = new Map<Rule | string, number>();

    constructor(fileName: string) {
        this.rules = RULES[fileName.toLowerCase()] ?? [];
    }

    /** Adds a mover, and returns its number: 0 stands for none. */
    private add(key: Rule | string | null, make: () => Mover): number {
        const known = key === null ? undefined : this.known.get(key);
        if (known !== undefined) return known;
        const number = this.list.push(make());
        if (key !== null) this.known.set(key, number);
        return number;
    }

    private rocking(rule: Rule, { swing, cross, lift, seconds }: Rocks, at: Vector3, axis: Vector3): Mover {
        return { at: place(at), axis: place(axis), turns: 0, swing: radians(swing), cross: radians(cross), lift, seconds, phase: rule.boxes === undefined ? phaseOf(at.x, at.z) : 0, under: Infinity };
    }

    /** One thing built of the level itself and of things placed on it. */
    private whole(rule: Rule): number {
        return this.add(rule, () => this.rocking(rule, rule.move as Rocks, toThree(rule.centre!), new Vector3(0, 0, 1)));
    }

    /** The mover of a corner of the level's own faces. */
    ofPlace(p: Vector3): number {
        for (const rule of this.rules) {
            const inside = rule.boxes?.some(([from, to]) => p.x >= from[0] && p.x <= to[0] && p.y >= from[1] && p.y <= to[1] && -p.z >= from[2] && -p.z <= to[2]);
            if (inside) return this.whole(rule);
        }
        return 0;
    }

    /** The movers of a thing's corners, mesh by mesh, or null if it stays as it is. */
    ofThing(kind: 'statics' | 'items', id: number, room: Room | undefined, meshes: readonly (PlacedMesh | null)[]): Moves | null {
        const mine = this.rules.filter((rule) => rule[kind]?.includes(id));
        if (mine.length === 0) return this.standsOn(meshes);
        const wind = room !== undefined && (room.flags & ROOM_OPEN) !== 0 ? 1 : INDOORS;
        const corners = meshes.map((placed) => new Array<number>(placed?.mesh.vertices.length ?? 0).fill(0));
        let again: number[] | null = null;
        let shades: number[] | null = null;
        for (const rule of mine) {
            const { move, parts } = rule;
            const moving = meshes.map((placed, i) => (parts === undefined || parts.includes(i) ? placed : null));
            const first = moving.find((placed) => placed !== null);
            if (first === undefined || first === null) continue;
            const mark = (which: (points: Vector3[], mesh: Mesh) => (vertex: number) => number) => moving.forEach((placed, i) => {
                if (placed === null) return;
                const of = which(cornerOf(placed), placed.mesh);
                corners[i] = corners[i]!.map((_, vertex) => of(vertex));
            });
            if (rule.boxes !== undefined) {
                const number = this.whole(rule);
                mark(() => () => number);
            } else if (move.way === 'rocks') {
                const at = new Vector3().setFromMatrixPosition(first.matrix);
                const number = this.add(null, () => this.rocking(rule, move, at, new Vector3(0, 0, 1).transformDirection(first.matrix).setY(0).normalize()));
                mark(() => () => number);
            } else if (move.way === 'turns') {
                const centre = toThree(move.centre ?? [0, 0, 0]);
                const axis = toThree(move.axis);
                const at = centre.clone().applyMatrix4(first.matrix);
                const turning = (phase: number) => this.add(null, () => ({
                    at: place(at),
                    axis: place(axis.clone().transformDirection(first.matrix)),
                    turns: move.turns, swing: 0, cross: 0, lift: 0, seconds: 1, phase, under: move.half ? at.y : Infinity,
                }));
                const number = turning(0);
                mark(() => () => number);
                if (move.half) {
                    const other = turning(0.5);
                    again = first.mesh.vertices.map(() => other);
                    shades = evenLight(first.mesh, axis);
                }
            } else if (move.way === 'hangs') {
                const all = moving.flatMap((placed) => (placed === null ? [] : cornerOf(placed)));
                const from = move.from === undefined ? topOf(all) : toThree(move.from).applyMatrix4(first.matrix);
                const number = this.add(null, () => ({ at: place(from), axis: [1, 0, 0], turns: 0, swing: radians(move.swing) * wind, cross: radians(move.swing) * wind * 0.7, lift: 0, seconds: move.seconds, phase: phaseOf(from.x, from.z), under: Infinity }));
                const reach = move.reach ?? Infinity;
                mark((points, mesh) => {
                    const piece = pieces(mesh);
                    const holds = new Set(points.flatMap((p, i) => (Math.max(Math.abs(p.x - from.x), Math.abs(p.z - from.z)) > reach ? [piece[i]] : [])));
                    return (vertex) => (holds.has(piece[vertex]) ? 0 : number);
                });
            } else {
                const cloth = this.cloth(moving.flatMap((placed) => (placed === null ? [] : cornerOf(placed))), move, wind);
                let at = 0;
                mark((points) => {
                    const start = at;
                    at += points.length;
                    return (vertex) => cloth[start + vertex]!;
                });
            }
        }
        return { corners, again, shades };
    }

    /** What stands on something that rocks goes with it. */
    private standsOn(meshes: readonly (PlacedMesh | null)[]): Moves | null {
        if (!this.rules.some(({ boxes }) => boxes !== undefined)) return null;
        const first = meshes.find((placed) => placed !== null);
        const number = first === undefined || first === null ? 0 : this.ofPlace(new Vector3().setFromMatrixPosition(first.matrix));
        return number === 0 ? null : { corners: meshes.map((placed) => new Array<number>(placed?.mesh.vertices.length ?? 0).fill(number)), again: null, shades: null };
    }

    /** The movers of a cloth's corners: each hangs from the highest one above it, and swings out from the line it hangs on. */
    private cloth(points: readonly Vector3[], { swing, seconds }: Blows, wind: number): number[] {
        const across = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
        const farthest = (from: Vector3) => points.reduce((best, p) => (across(p, from) > across(best, from) ? p : best), from);
        const end = farthest(points[0]!);
        const line = farthest(end).clone().sub(end).setY(0).normalize();
        // The same way round for all, so that the wind goes through a row of them.
        if (line.x + line.z * 0.5 < 0) line.negate();
        const along = points.map((p) => p.x * line.x + p.z * line.z);
        return points.map((p, i) => {
            const top = points.reduce((most, q, j) => (Math.abs(along[j]! - along[i]!) < 0.3 ? Math.max(most, q.y) : most), p.y);
            if (top - p.y < 0.03) return 0;
            const at = Math.round(along[i]! * 20) / 20;
            const beside = -p.x * line.z + p.z * line.x;
            // Where two cloths meet they move as one.
            const key = [at, Math.round(top * 20), Math.round(beside * 4), Math.round(line.x * 10), Math.round(swing)].join();
            return this.add(key, () => ({
                at: [p.x, top, p.z],
                axis: place(line),
                turns: 0,
                swing: radians(swing) * wind,
                cross: 0,
                lift: 0,
                seconds,
                phase: (((-at * 0.33 + Math.round(beside * 4) * 0.13) % 1) + 1) % 1,
                under: Infinity,
            }));
        });
    }
}

/** The own light of a wheel's corners, the same all round: light that turned with it would look painted on. */
function evenLight({ vertices, shades }: Mesh, axis: Vector3): number[] | null {
    if (shades === null) return null;
    const along = vertices.map((v) => Math.round(v.x * axis.x - v.y * axis.y - v.z * axis.z));
    return along.map((at) => {
        const same = shades.filter((_, i) => along[i] === at);
        return same.reduce((sum, shade) => sum + shade, 0) / same.length;
    });
}

/** The middle of a thing, at its top. */
function topOf(points: readonly Vector3[]): Vector3 {
    const middle = (axis: 'x' | 'z') => (Math.min(...points.map((p) => p[axis])) + Math.max(...points.map((p) => p[axis]))) / 2;
    return new Vector3(middle('x'), Math.max(...points.map((p) => p.y)), middle('z'));
}
