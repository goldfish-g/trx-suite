// Lays a camera flight through points somebody chose while looking at a
// level: round walls and through doorways, wide of everything solid, slow in
// narrow rooms and round corners, faster in the open, and turning in good
// time to what there is to see. scripts/lay-flybys.mjs runs it.

import type { Level } from '../../shared/level/types.ts';
import { flippedRooms, roomVisibility, type RoomVisibility } from '../../src/flyby/build/geometry';
import { tr4Horizon } from '../../src/flyby/build/horizons';
import { buildWorld, DETAIL, SOLID, type World } from '../../src/flyby/route/world';
import type { StoredFlight, StoredTake } from '../../src/flyby/stored';

/** One flight as scripts/flights/<game>.json describes it. */
export interface Flight {
    name: string;
    /** What it shows, in a line. */
    subject: string;
    /**
     * The points it passes: "x up z", in squares, then where the camera looks
     * from there ("> x up z"; without it, ahead) and how fast it flies from
     * there on ("@0.7": of the flight's own speed). A key "cut" ends a take:
     * the flight goes on at the next one, for places no way leads between.
     */
    keys: string[];
    /** Squares a second where there is room. */
    speed?: number;
    /** How far to keep off everything solid where there is room, in squares. */
    margin?: number;
}

/** x, up, z in squares: up is up, and z runs as in the level's file. */
type Point = [number, number, number];

interface Key {
    place: Point;
    look: Point | null;
    pace: number;
}

const SQUARE = 1024;
const WALL = -127 * 256;
const SPEED = 1.7;
const MARGIN = 0.95;
/** Nothing turns faster, in degrees a second. */
const FASTEST_TURN = 34;
/** Changes of speed, in squares a second, each second; and round a bend, sideways. */
const SPEEDING_UP = 0.4;
const SIDEWAYS = 0.85;
const KEY_SECONDS = 0.5;

const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const between = (a: Point, b: Point, share: number): Point => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
const smoothstep = (share: number): number => {
    const x = clamp(share, 0, 1);
    return x * x * (3 - 2 * x);
};

/** The 26 ways to a neighbour. */
const DIRECTIONS: Point[] = [];
for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
            const length = Math.hypot(x, y, z);
            if (length > 0) DIRECTIONS.push([x / length, y / length, z / length]);
        }
    }
}

/** Where in a level a camera can be, and how much room it has there. */
export class Space {
    private readonly world: World;
    private readonly rooms: RoomVisibility[];

    constructor(level: Level, file: string) {
        this.world = buildWorld(level, level.engine === 4 ? tr4Horizon(file) !== null : undefined);
        const flipped = flippedRooms(level);
        this.rooms = roomVisibility(level).filter((room) => !flipped.has(room.index));
    }

    /** How far the nearest solid thing is, looking no further than `limit`. Closed doors and windows count too. */
    clearance([x, up, z]: Point, limit = 1.6): number {
        return this.world.clearance(x * SQUARE, -up * SQUARE, z * SQUARE, limit * SQUARE, SOLID | DETAIL) / SQUARE;
    }

    /** The same, and nothing outside every room. */
    free(point: Point): number {
        return this.inside(point) ? this.clearance(point) : 0;
    }

    private inside([x, up, z]: Point): boolean {
        const slack = 0.1 * SQUARE;
        return this.rooms.some((room) => {
            const i = Math.floor((x * SQUARE - room.x) / SQUARE);
            const j = Math.floor((z * SQUARE - room.z) / SQUARE);
            if (i < 1 || j < 1 || i >= room.sectorsX - 1 || j >= room.sectorsZ - 1) return false;
            const floor = room.floors[i * room.sectorsZ + j]!;
            const ceiling = room.ceilings[i * room.sectorsZ + j]!;
            if (floor === WALL || floor === ceiling) return false;
            return -up * SQUARE >= ceiling - slack && -up * SQUARE <= floor + slack;
        });
    }

    /** Whether the straight way has this much room all along. */
    straight(a: Point, b: Point, margin: number): boolean {
        const steps = Math.max(1, Math.ceil(distance(a, b) / 0.15));
        for (let i = 0; i <= steps; i++) if (this.free(between(a, b, i / steps)) < margin) return false;
        return true;
    }

    /** The nearest place with this much room around it, or the roomiest nearby. */
    settle(point: Point, want: number): Point {
        let best = point;
        let most = this.free(point);
        if (most >= want) return point;
        for (let reach = 0.125; reach <= 1.5; reach += 0.125) {
            for (const way of DIRECTIONS) {
                const place: Point = [point[0] + way[0] * reach, point[1] + way[1] * reach, point[2] + way[2] * reach];
                const room = this.free(place);
                if (room <= most + 0.02) continue;
                most = room;
                best = place;
                if (room >= want) return place;
            }
        }
        return best;
    }
}

/** The search for a way steps over a lattice this fine, across and up. */
const ACROSS = 0.5;
const UP = 0.25;
type Cell = [number, number, number];
const cellOf = ([i, j, k]: Cell): number => ((i + 2048) * 4096 + (j + 2048)) * 4096 + (k + 2048);
const placeOf = ([i, j, k]: Cell): Point => [i * ACROSS, j * UP, k * ACROSS];

/** Cells still to visit, the most promising first. */
class Queue {
    private readonly costs: number[] = [];
    private readonly cells: number[] = [];

    get empty(): boolean {
        return this.costs.length === 0;
    }

    push(cost: number, cell: number): void {
        let i = this.costs.length;
        this.costs.push(cost);
        this.cells.push(cell);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.costs[parent]! <= cost) break;
            this.costs[i] = this.costs[parent]!;
            this.cells[i] = this.cells[parent]!;
            i = parent;
        }
        this.costs[i] = cost;
        this.cells[i] = cell;
    }

    pop(): number {
        const first = this.cells[0]!;
        const cost = this.costs.pop()!;
        const cell = this.cells.pop()!;
        const length = this.costs.length;
        if (length > 0) {
            let i = 0;
            for (;;) {
                let child = 2 * i + 1;
                if (child >= length) break;
                if (child + 1 < length && this.costs[child + 1]! < this.costs[child]!) child++;
                if (this.costs[child]! >= cost) break;
                this.costs[i] = this.costs[child]!;
                this.cells[i] = this.cells[child]!;
                i = child;
            }
            this.costs[i] = cost;
            this.cells[i] = cell;
        }
        return first;
    }
}

/** The shortest way between two points that keeps off walls where there is room (A*), or null. */
function findWay(space: Space, from: Point, to: Point): Point[] | null {
    const room = new Map<number, number>();
    const roomAt = (cell: Cell): number => {
        const id = cellOf(cell);
        let free = room.get(id);
        if (free === undefined) room.set(id, (free = space.free(placeOf(cell))));
        return free;
    };
    const nearest = (point: Point): Cell | null => {
        let best: Cell | null = null;
        let least = 9;
        for (let i = -2; i <= 2; i++) {
            for (let j = -3; j <= 3; j++) {
                for (let k = -2; k <= 2; k++) {
                    const cell: Cell = [Math.round(point[0] / ACROSS) + i, Math.round(point[1] / UP) + j, Math.round(point[2] / ACROSS) + k];
                    if (roomAt(cell) < 0.2) continue;
                    const away = distance(placeOf(cell), point);
                    if (away >= least || !space.straight(point, placeOf(cell), 0.12)) continue;
                    least = away;
                    best = cell;
                }
            }
        }
        return best;
    };
    const start = nearest(from);
    const goal = nearest(to);
    if (start === null || goal === null) return null;

    const goalId = cellOf(goal);
    const costs = new Map<number, number>([[cellOf(start), 0]]);
    const cameFrom = new Map<number, number>();
    const cells = new Map<number, Cell>([[cellOf(start), start]]);
    const done = new Set<number>();
    const queue = new Queue();
    const ahead = (cell: Cell): number => distance(placeOf(cell), placeOf(goal));
    queue.push(ahead(start), cellOf(start));
    while (!queue.empty && done.size < 400_000) {
        const id = queue.pop();
        if (done.has(id)) continue;
        done.add(id);
        if (id === goalId) break;
        const cell = cells.get(id)!;
        const cost = costs.get(id)!;
        for (let i = -1; i <= 1; i++) {
            for (let j = -1; j <= 1; j++) {
                for (let k = -1; k <= 1; k++) {
                    if (i === 0 && j === 0 && k === 0) continue;
                    const next: Cell = [cell[0] + i, cell[1] + j, cell[2] + k];
                    const nextId = cellOf(next);
                    if (done.has(nextId)) continue;
                    const free = roomAt(next);
                    if (free < 0.2 || space.free(placeOf([cell[0] + i / 2, cell[1] + j / 2, cell[2] + k / 2])) < 0.17) continue;
                    // Climbing counts for more, and so does brushing past a wall.
                    const step = Math.hypot(i * ACROSS, j * UP * 1.3, k * ACROSS);
                    const total = cost + step * (1 + 5 * Math.max(0, 1 - free / 1.1) ** 2);
                    if (total >= (costs.get(nextId) ?? Infinity)) continue;
                    costs.set(nextId, total);
                    cameFrom.set(nextId, id);
                    cells.set(nextId, next);
                    queue.push(total + ahead(next), nextId);
                }
            }
        }
    }
    if (!done.has(goalId)) return null;
    const way: Point[] = [to];
    for (let id: number | undefined = goalId; id !== undefined; id = cameFrom.get(id)) way.push(placeOf(cells.get(id)!));
    way.push(from);
    return way.reverse();
}

/** The same line with its points evenly spaced, about `step` apart. */
function resample(points: Point[], step: number): Point[] {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + distance(points[i]!, points[i - 1]!));
    const total = lengths.at(-1)!;
    const count = Math.max(2, Math.round(total / step));
    const out: Point[] = [];
    let j = 0;
    for (let i = 0; i <= count; i++) {
        const at = (total * i) / count;
        while (j < points.length - 2 && lengths[j + 1]! < at) j++;
        out.push(between(points[j]!, points[j + 1]!, (at - lengths[j]!) / Math.max(lengths[j + 1]! - lengths[j]!, 1e-9)));
    }
    return out;
}

/** Evens out a row of values; past its ends the row goes on as it came, so they stay where they are. */
function soften(values: number[], sigma: number): number[] {
    const reach = Math.ceil(sigma * 3);
    const last = values.length - 1;
    const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2));
    const valueAt = (i: number): number => {
        if (i < 0) return 2 * values[0]! - values[Math.min(-i, last)]!;
        if (i > last) return 2 * values[last]! - values[Math.max(2 * last - i, 0)]!;
        return values[i]!;
    };
    return values.map((_, i) => {
        let sum = 0;
        let weight = 0;
        for (let j = -reach; j <= reach; j++) {
            sum += valueAt(i + j) * weights[j + reach]!;
            weight += weights[j + reach]!;
        }
        return sum / weight;
    });
}

function readKeys(flight: Flight): Key[] {
    const point = (text: string, key: string): Point => {
        const values = text.trim().split(/\s+/).map(Number);
        if (values.length !== 3 || values.some(Number.isNaN)) throw new Error(`${flight.name}: "${key}" is not a point.`);
        return values as Point;
    };
    let pace = 1;
    return flight.keys.map((key) => {
        const given = /@([\d.]+)/.exec(key);
        if (given !== null) pace = Number(given[1]);
        const [place, look] = key.replace(/@[\d.]+/, '').split('>');
        return { place: point(place!, key), look: look === undefined ? null : point(look, key), pace };
    });
}

/** The line through the keys, and which of its points each key is. */
function drawLine(space: Space, flight: Flight, keys: Key[]): { points: Point[]; marks: number[] } {
    keys.forEach((key, i) => {
        key.place = space.settle(key.place, 0.3);
        if (space.free(key.place) < 0.2) throw new Error(`${flight.name}: no room around "${flight.keys[i]}".`);
    });
    let line: Point[] = [keys[0]!.place];
    const marks = [0];
    for (let i = 1; i < keys.length; i++) {
        const from = keys[i - 1]!.place;
        const to = keys[i]!.place;
        const leg = space.straight(from, to, 0.45) ? [from, to] : findWay(space, from, to);
        if (leg === null) throw new Error(`${flight.name}: no way from "${flight.keys[i - 1]}" to "${flight.keys[i]}".`);
        line = line.concat(resample(leg, 0.25).slice(1));
        marks.push(line.length - 1);
    }

    // An elastic band: it bends little, keeps off walls and stays near its keys.
    const want = flight.margin ?? MARGIN;
    const first = line;
    const last = line.length - 1;
    for (let round = 0; round < 420; round++) {
        const next = line.map((point) => [...point] as Point);
        for (let i = 1; i < last; i++) {
            for (let a = 0; a < 3; a++) {
                const middle = (line[i - 1]![a]! + line[i + 1]![a]!) / 2;
                const bend = i > 1 && i < last - 1 ? (-line[i - 2]![a]! + 4 * line[i - 1]![a]! + 4 * line[i + 1]![a]! - line[i + 2]![a]!) / 6 : middle;
                next[i]![a] = line[i]![a]! + 0.55 * (bend - line[i]![a]!) + 0.12 * (middle - line[i]![a]!);
            }
        }
        for (let m = 1; m < marks.length - 1; m++) {
            const off = keys[m]!.place.map((value, a) => value - next[marks[m]!]![a]!);
            for (let j = -5; j <= 5; j++) {
                const i = marks[m]! + j;
                if (i <= 0 || i >= last) continue;
                const pull = 0.22 * Math.exp(-0.5 * (j / 2.2) ** 2);
                for (let a = 0; a < 3; a++) next[i]![a]! += pull * off[a]!;
            }
        }
        if (round % 4 === 3) {
            for (let i = 1; i < last; i++) {
                const point = next[i]!;
                const room = space.free(point);
                if (room === 0) {
                    // Outside: halfway back to the way that was found.
                    for (let a = 0; a < 3; a++) point[a] = 0.5 * line[i]![a]! + 0.5 * first[i]![a]!;
                } else if (room < want) {
                    const away = awayFromWalls(space, point);
                    const push = Math.min(0.35 * (want - room), 0.12) * (room < 0.4 ? 1.6 : 1);
                    if (away !== null) for (let a = 0; a < 3; a++) point[a]! += away[a]! * push;
                }
            }
        }
        line = next;
    }
    return { points: line, marks };
}

function awayFromWalls(space: Space, [x, up, z]: Point): Point | null {
    const step = 0.06;
    const slope: Point = [
        space.clearance([x + step, up, z]) - space.clearance([x - step, up, z]),
        space.clearance([x, up + step, z]) - space.clearance([x, up - step, z]),
        space.clearance([x, up, z + step]) - space.clearance([x, up, z - step]),
    ];
    const length = Math.hypot(...slope);
    return length < 1e-4 ? null : [slope[0] / length, slope[1] / length, slope[2] / length];
}

/** How sharply the line bends at each point, in radians a square. */
function bends(path: Point[]): number[] {
    const reach = 6;
    return path.map((b, i) => {
        const a = path[Math.max(0, i - reach)]!;
        const c = path[Math.min(path.length - 1, i + reach)]!;
        const before = distance(a, b);
        const after = distance(b, c);
        if (before < 1e-6 || after < 1e-6) return 0;
        const along = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) + (b[2] - a[2]) * (c[2] - b[2]);
        return Math.acos(clamp(along / before / after, -1, 1)) / ((before + after) / 2);
    });
}

/** Which way and how far up something lies, in radians. */
const angles = (way: Point): [number, number] => [Math.atan2(way[0], way[2]), Math.atan2(way[1], Math.hypot(way[0], way[2]))];

const TICK = 0.1;

/** Where the camera looks at each tick: ahead, or at what the keys name, one going over into the other. */
function lookAround(places: Point[], keys: Key[], keyTimes: number[]): { yaw: number[]; pitch: number[] } {
    const last = places.length - 1;
    const placeAt = (tick: number): Point => {
        if (tick <= last) return places[Math.round(tick)]!;
        const end = places[last]!;
        const before = places[Math.max(0, last - 5)]!;
        return between(end, before, -(tick - last) / 5);
    };
    const ahead = (tick: number): [number, number] => {
        const here = places[tick]!;
        const way: Point = [0, 0, 0];
        for (const seconds of [1, 1.8, 2.6, 3.4]) {
            const there = placeAt(tick + seconds / TICK);
            const length = Math.max(0.05, distance(there, here));
            for (let a = 0; a < 3; a++) way[a]! += (there[a]! - here[a]!) / length;
        }
        const [yaw, pitch] = angles(way);
        return [yaw, clamp(pitch * 0.6 - 0.06, -0.45, 0.25)];
    };
    const yaw: number[] = [];
    const pitch: number[] = [];
    let k = 0;
    let previous = 0;
    /** Which way round it turns between two keys: once begun, it goes on that way. */
    let side = 0;
    places.forEach((here, tick) => {
        const time = tick * TICK;
        while (k < keyTimes.length - 2 && keyTimes[k + 1]! < time) {
            k++;
            side = 0;
        }
        const from = (key: Key): [number, number] => (key.look === null ? ahead(tick) : angles([key.look[0] - here[0], key.look[1] - here[1], key.look[2] - here[2]]));
        const a = from(keys[k]!);
        const b = from(keys[k + 1]!);
        const share = smoothstep((time - keyTimes[k]!) / Math.max(keyTimes[k + 1]! - keyTimes[k]!, 1e-6));
        let turn = b[0] - a[0];
        turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
        if (side !== 0 && Math.abs(turn) > 2 && Math.sign(turn) !== side) turn += side * 2 * Math.PI;
        if (Math.abs(turn) > 0.5) side = Math.sign(turn);
        let now = a[0] + turn * share;
        now -= 2 * Math.PI * Math.round((now - previous) / (2 * Math.PI));
        previous = now;
        yaw.push(now);
        pitch.push(clamp(a[1] + (b[1] - a[1]) * share, -0.85, 0.62));
    });
    return { yaw: soften(yaw, 0.85 / TICK), pitch: soften(pitch, 0.85 / TICK) };
}

/** How fast the camera turns at each tick, in degrees a second. */
function turning(yaw: number[], pitch: number[]): number[] {
    return yaw.map((_, i) => {
        const a = Math.max(0, i - 2);
        const b = Math.min(yaw.length - 1, i + 2);
        return (Math.hypot((yaw[b]! - yaw[a]!) * Math.cos(pitch[i]!), pitch[b]! - pitch[a]!) / ((b - a) * TICK)) * 57.3;
    });
}

export function layFlight(space: Space, flight: Flight): StoredFlight {
    const takes: string[][] = [[]];
    for (const key of flight.keys) {
        if (key === 'cut') takes.push([]);
        else takes.at(-1)!.push(key);
    }
    const laid = takes.map((keys) => layTake(space, { ...flight, keys }));
    return laid.length === 1 ? laid[0]! : laid;
}

function layTake(space: Space, flight: Flight): StoredTake {
    const keys = readKeys(flight);
    const { points, marks } = drawLine(space, flight, keys);
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + distance(points[i]!, points[i - 1]!));
    const total = along.at(-1)!;
    const keyAlong = marks.map((mark) => along[mark]!);

    const even = resample(points, 0.1);
    const step = total / (even.length - 1);
    const [xs, ups, zs] = [0, 1, 2].map((a) => soften(even.map((point) => point[a]!), 4)) as [number[], number[], number[]];
    const path = even.map((_, i): Point => [xs[i]!, ups[i]!, zs[i]!]);
    const last = path.length - 1;

    const room = soften(path.map((point) => space.clearance(point, 3)), 5);
    const bend = bends(path);
    const paces = path.map((_, i) => {
        const at = i * step;
        let k = 0;
        while (k < keyAlong.length - 2 && keyAlong[k + 1]! < at) k++;
        const share = smoothstep((at - keyAlong[k]!) / Math.max(keyAlong[k + 1]! - keyAlong[k]!, 1e-6));
        return keys[k]!.pace + (keys[k + 1]!.pace - keys[k]!.pace) * share;
    });

    // Where the camera would have to turn too fast it flies slower, until it does not.
    let slower = path.map(() => 1);
    let places: Point[] = [];
    let yaw: number[] = [];
    let pitch: number[] = [];
    let duration = 0;
    for (let round = 0; ; round++) {
        let speeds = path.map((_, i) => {
            const at = i * step;
            const ends = Math.min(1, 0.55 + at / 5, 0.5 + (total - at) / 6);
            const wanted = (flight.speed ?? SPEED) * paces[i]!;
            const roomy = (0.75 + 1.25 * room[i]!) * Math.max(1, paces[i]!);
            const corner = bend[i]! > 0 ? Math.sqrt(SIDEWAYS / bend[i]!) : 99;
            return Math.max(0.25, Math.min(wanted, roomy, corner) * slower[i]! * ends);
        });
        for (let i = 1; i <= last; i++) speeds[i] = Math.min(speeds[i]!, Math.sqrt(speeds[i - 1]! ** 2 + 2 * SPEEDING_UP * step));
        for (let i = last - 1; i >= 0; i--) speeds[i] = Math.min(speeds[i]!, Math.sqrt(speeds[i + 1]! ** 2 + 2 * SPEEDING_UP * step));
        speeds = soften(speeds, 8).map((speed) => Math.max(speed, 0.2));
        const times = [0];
        for (let i = 1; i <= last; i++) times.push(times[i - 1]! + (2 * step) / (speeds[i]! + speeds[i - 1]!));
        duration = times[last]!;

        places = [];
        const pathAt: number[] = [];
        const ticks = Math.round(duration / TICK) + 1;
        let j = 0;
        for (let tick = 0; tick < ticks; tick++) {
            const time = Math.min(tick * TICK, duration);
            while (j < last - 1 && times[j + 1]! < time) j++;
            const share = clamp((time - times[j]!) / Math.max(times[j + 1]! - times[j]!, 1e-9), 0, 1);
            places.push(between(path[j]!, path[j + 1]!, share));
            pathAt.push(j + share);
        }
        ({ yaw, pitch } = lookAround(places, keys, keyAlong.map((at) => times[Math.min(last, Math.round(at / step))]!)));

        const rates = turning(yaw, pitch);
        if (round === 5 || Math.max(...rates) < FASTEST_TURN * 1.03) break;
        const brakes = path.map(() => 1);
        rates.forEach((rate, tick) => {
            const at = Math.round(pathAt[tick]!);
            brakes[at] = Math.min(brakes[at]!, FASTEST_TURN / Math.max(rate, FASTEST_TURN));
        });
        const wide = soften(brakes.map((_, i) => Math.min(...brakes.slice(Math.max(0, i - 14), i + 15))), 8);
        slower = slower.map((value, i) => Math.max(0.3, value * wide[i]!));
    }

    const count = Math.max(4, Math.round(duration / KEY_SECONDS) + 1);
    const seconds = duration / (count - 1);
    const e: number[] = [];
    const d: number[] = [];
    for (let i = 0; i < count; i++) {
        const at = Math.min(places.length - 1, (i * seconds) / TICK);
        const a = Math.floor(at);
        const b = Math.min(a + 1, places.length - 1);
        const [x, up, z] = between(places[a]!, places[b]!, at - a);
        e.push(Math.round(x * SQUARE), -Math.round(up * SQUARE), Math.round(z * SQUARE));
        d.push(Math.round((yaw[a]! + (yaw[b]! - yaw[a]!) * (at - a)) * 1000), Math.round((pitch[a]! + (pitch[b]! - pitch[a]!) * (at - a)) * 1000));
    }
    return { e, d, k: Math.round(seconds * 1000) / 1000 };
}
