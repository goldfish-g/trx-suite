// The rain and snow of a level the menu flies through, drop by drop, by the
// rules of TR3's original program: at most 256 at once, 16 new ones a frame,
// up to four squares around the camera, and only where a room lies open to
// the wind. Drawn by WeatherMesh.ts.

import { WALL } from '../../shared/level/types.ts';
import type { RoomVisibility } from './build/geometry';

export type WeatherKind = 'rain' | 'snow';

/** The levels with weather, as TRX's game flows give it (weather_type). */
const LEVELS: Record<string, Record<string, WeatherKind>> = {
    tr2: { 'skidoo.tr2': 'snow' },
    tr3: {
        'antarc.tr2': 'snow',
        'chamber.tr2': 'snow',
        'jungle.tr2': 'rain',
        'office.tr2': 'rain',
        'quadchas.tr2': 'rain',
        'roofs.tr2': 'rain',
        'stpaul.tr2': 'rain',
    },
    'tr3-la': { 'scotland.tr2': 'rain' },
};

/** The weather of a level of an official game, by its file, or null. */
export function levelWeather(mod: string, fileName: string): WeatherKind | null {
    return LEVELS[mod]?.[fileName.toLowerCase()] ?? null;
}

const SQUARE = 1024;
/** What a place in the level is for weather. */
export const Place = {
    /** In no room: under a floor, over a ceiling, in a wall. */
    None: -1,
    /** In a room out of the wind. */
    Closed: 0,
    Open: 1,
    Water: 2,
} as const;
export type Place = (typeof Place)[keyof typeof Place];

/** Tells which places of a level lie under the open sky. */
export class OpenAir {
    /** For each column of squares, the rooms in it one after another: floor, ceiling and Place. */
    private readonly columns = new Map<number, number[]>();

    constructor(rooms: readonly RoomVisibility[]) {
        for (const room of rooms) {
            const place = room.water ? Place.Water : room.open ? Place.Open : Place.Closed;
            // A room's outer ring of squares is its neighbours' ground, or wall.
            for (let i = 1; i < room.sectorsX - 1; i++) {
                for (let j = 1; j < room.sectorsZ - 1; j++) {
                    const k = i * room.sectorsZ + j;
                    if (room.floors[k] === WALL) continue;
                    const key = OpenAir.key(room.x + i * SQUARE, room.z + j * SQUARE);
                    const column = this.columns.get(key) ?? [];
                    column.push(room.floors[k]!, room.ceilings[k]!, place);
                    this.columns.set(key, column);
                }
            }
        }
    }

    private static key(x: number, z: number): number {
        return Math.floor(x / SQUARE) * 65536 + Math.floor(z / SQUARE);
    }

    /** What lies at a point, in file units (y down). */
    at(x: number, y: number, z: number): Place {
        const column = this.columns.get(OpenAir.key(x, z));
        if (column === undefined) return Place.None;
        for (let i = 0; i < column.length; i += 3) {
            if (y <= column[i]! && y >= column[i + 1]!) return column[i + 2] as Place;
        }
        return Place.None;
    }
}

/** A breeze that changes a little with every frame: how far it carries things in one, in file units. */
export class Wind {
    x = 0;
    z = 0;
    private readonly random: () => number;
    private strength = 0;
    private turn = 2048;
    private aim = 2048;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    private below(n: number): number {
        return Math.floor(this.random() * n);
    }

    step(): void {
        this.strength += this.below(8) - 3;
        if (this.strength <= -2) this.strength++;
        else if (this.strength >= 9) this.strength--;
        this.aim = (this.aim + (this.below(64) - 32) * 2) & 0x1ffe;
        if (this.aim < 1024) this.aim += (1024 - this.aim) * 2;
        else if (this.aim > 3072) this.aim -= (this.aim - 3072) * 2;
        this.turn += (this.aim - this.turn) / 8;
        const angle = (this.turn / 8192) * Math.PI * 2;
        this.x = Math.trunc(this.strength * Math.sin(angle));
        this.z = Math.trunc(this.strength * Math.cos(angle));
    }
}

export const MOST_DROPS = 256;
const NEW_A_FRAME = 16;
const REACH = 4096;
const TOO_FAR = 6000;
/** How high above the camera they start at most. */
const HEIGHT = 2048;
/** The original draws a flake as half of a square of four units for each step of its speed: the circle in it. */
const FLAKE = 4 * (1 - Math.SQRT1_2);
/** Snow this close to the camera goes out. */
const TOO_NEAR = 128;

/** The numbers kept for each drop or flake. */
const N = { X: 0, Y: 1, Z: 2, VX: 3, VY: 4, VZ: 5, Life: 6, Stopped: 7, OldX: 8, OldY: 9, OldZ: 10, Size: 11 } as const;

/** One drop or flake as it is drawn: the place of its lower end or middle (file units), and how bright. */
export interface Drop {
    x: number;
    y: number;
    z: number;
    light: number;
    /** A flake's half width. */
    size: number;
    /** From a drop's lower end to its upper one. */
    dx: number;
    dy: number;
    dz: number;
}

export class Weather {
    readonly kind: WeatherKind;
    private readonly air: OpenAir;
    private readonly random: () => number;
    /** Life 0 marks a free place. */
    private readonly drops = new Float32Array(MOST_DROPS * N.Size);
    readonly wind: Wind;

    constructor(kind: WeatherKind, air: OpenAir, random: () => number = Math.random) {
        this.kind = kind;
        this.air = air;
        this.random = random;
        this.wind = new Wind(random);
    }

    /** Takes everything away, for a camera that starts somewhere else. */
    clear(): void {
        this.drops.fill(0);
    }

    private below(n: number): number {
        return Math.floor(this.random() * n);
    }

    /** One frame on, around a camera at this place (file units); one that looks up has it start a square higher. */
    step(x: number, y: number, z: number, up: boolean): void {
        this.wind.step();
        let started = 0;
        for (let i = 0; i < MOST_DROPS; i++) {
            const at = i * N.Size;
            if (this.drops[at + N.Life]! <= 0) {
                if (started === NEW_A_FRAME) continue;
                started++;
                if (!this.start(at, x, up ? y - SQUARE : y, z)) continue;
            }
            const d = this.drops;
            d[at + N.OldX] = d[at + N.X]!;
            d[at + N.OldY] = d[at + N.Y]!;
            d[at + N.OldZ] = d[at + N.Z]!;
            if (this.kind === 'rain') this.fall(at, x, z);
            else this.drift(at, x, y, z);
        }
    }

    /** Starts one in this place, unless the spot it would start at has a roof. */
    private start(at: number, cx: number, cy: number, cz: number): boolean {
        const distance = this.random() * REACH;
        const angle = this.random() * Math.PI * 2;
        const x = cx + distance * Math.sin(angle);
        const y = cy - this.random() * HEIGHT;
        const z = cz + distance * Math.cos(angle);
        if (this.air.at(x, y, z) !== Place.Open) return false;
        const speed = this.kind === 'rain' ? 16 + this.below(8) : (8 + this.below(24)) * 8;
        // The original keeps a life in one byte, so a flake's wraps around.
        const life = this.kind === 'rain' ? 88 - speed * 2 : (96 - speed * 2) & 0xff;
        this.drops.set([x, y, z, this.below(8) - 4, speed, this.below(8) - 4, life, 0], at);
        return true;
    }

    private fall(at: number, cx: number, cz: number): void {
        const d = this.drops;
        // What once fell through an opening goes on falling below it.
        const place = this.air.at(d[at + N.X]!, d[at + N.Y]!, d[at + N.Z]!);
        if (place === Place.None || place === Place.Water || this.far(at, cx, cz)) {
            d[at + N.Life] = 0;
            return;
        }
        d[at + N.X]! += d[at + N.VX]! + 4 * this.wind.x;
        d[at + N.Y]! += d[at + N.VY]! * 8;
        d[at + N.Z]! += d[at + N.VZ]! + 4 * this.wind.z;
        for (const v of [N.VX, N.VZ]) {
            const change = this.below(4);
            if (change !== 3) d[at + v] = Math.max(-4, Math.min(4, d[at + v]! + change - 1));
        }
        d[at + N.Life]! -= 2;
    }

    private drift(at: number, cx: number, cy: number, cz: number): void {
        const d = this.drops;
        if (d[at + N.Stopped] === 0) {
            const x = d[at + N.X]! + d[at + N.VX]!;
            const y = d[at + N.Y]! + (d[at + N.VY]! & 0xf8) / 4;
            const z = d[at + N.Z]! + d[at + N.VZ]!;
            const place = this.air.at(x, y, z);
            if (place === Place.Closed) {
                d[at + N.Life] = 0;
                return;
            }
            if (place === Place.Open) {
                d[at + N.X] = x;
                d[at + N.Y] = y;
                d[at + N.Z] = z;
            } else {
                // It lies where it landed, and goes out.
                d[at + N.Stopped] = 1;
                d[at + N.Life] = Math.min(d[at + N.Life]!, 16);
            }
        }
        const near = Math.hypot(d[at + N.X]! - cx, d[at + N.Y]! - cy, d[at + N.Z]! - cz) < TOO_NEAR;
        if (near || this.far(at, cx, cz)) d[at + N.Life] = Math.min(d[at + N.Life]!, 16);
        d[at + N.VX]! += Math.sign(this.wind.x * 2 - d[at + N.VX]!);
        d[at + N.VZ]! += Math.sign(this.wind.z * 2 - d[at + N.VZ]!);
        d[at + N.Life]! -= 2;
        if ((d[at + N.VY]! & 7) !== 7) d[at + N.VY]!++;
    }

    private far(at: number, cx: number, cz: number): boolean {
        return Math.abs(this.drops[at + N.X]! - cx) > TOO_FAR || Math.abs(this.drops[at + N.Z]! - cz) > TOO_FAR;
    }

    /** Hands over everything that falls, `part` of the way from the last frame to this one. */
    each(part: number, take: (drop: Drop) => void): number {
        const d = this.drops;
        const drop: Drop = { x: 0, y: 0, z: 0, light: 1, size: 0, dx: 0, dy: 0, dz: 0 };
        let count = 0;
        for (let i = 0; i < MOST_DROPS; i++) {
            const at = i * N.Size;
            const life = d[at + N.Life]!;
            if (life <= 0) continue;
            drop.x = d[at + N.OldX]! + (d[at + N.X]! - d[at + N.OldX]!) * part;
            drop.y = d[at + N.OldY]! + (d[at + N.Y]! - d[at + N.OldY]!) * part;
            drop.z = d[at + N.OldZ]! + (d[at + N.Z]! - d[at + N.OldZ]!) * part;
            if (this.kind === 'rain') {
                drop.dx = -4 * this.wind.x;
                drop.dy = -8 * d[at + N.VY]!;
                drop.dz = -4 * this.wind.z;
            } else {
                // A flake comes up over its first seven frames, and goes out over its last nine.
                const young = d[at + N.VY]! & 7;
                drop.size = Math.floor(d[at + N.VY]! / 8) * FLAKE;
                drop.light = ((young < 7 ? young : Math.min(life, 15)) * 8) / 255;
            }
            take(drop);
            count++;
        }
        return count;
    }
}
