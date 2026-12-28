// How the flights the app ships are stored: compact, in the level's own units.

import type { RouteData } from './prepare';

/** One take: where the camera is and which way it looks, at even times. */
export interface StoredTake {
    /** Places in the level's own units, x y z after one another. */
    e: number[];
    /** For each, how far the camera is turned (0: towards +z, on towards +x) and how far up it looks, in thousandths of a radian. */
    d: number[];
    /** Seconds from one to the next. */
    k: number;
}

/** A flight: one take, or several with a cut from each to the next. */
export type StoredFlight = StoredTake | StoredTake[];

export interface StoredLevel {
    /** The size of the file the flights were laid through. */
    size: number;
    routes: StoredFlight[];
}

/** src/flyby/planned/<game>.json */
export interface StoredGame {
    version: 1;
    /** By the level's file name, in lower case. */
    levels: Record<string, StoredLevel>;
}

/** How far before the camera the point it looks at is put, in squares. */
const LOOK_AHEAD = 4;
/** What the games count a leg of a camera path in, and how often a second they add to it. */
const LEG = 65536;
const FRAMES = 30;

export function loadFlight(flight: StoredFlight): RouteData {
    if (!Array.isArray(flight)) return loadTake(flight);
    const [first, ...others] = flight.map(loadTake);
    return { ...first!, cutsTo: others };
}

function loadTake({ e, d, k }: StoredTake): RouteData {
    const points: number[] = [];
    const targets: number[] = [];
    for (let i = 0; i * 3 + 2 < e.length; i++) {
        const x = e[i * 3]! / 1024;
        const y = -e[i * 3 + 1]! / 1024;
        const z = -e[i * 3 + 2]! / 1024;
        const turn = d[i * 2]! / 1000;
        const up = d[i * 2 + 1]! / 1000;
        points.push(x, y, z);
        targets.push(
            x + LOOK_AHEAD * Math.sin(turn) * Math.cos(up),
            y + LOOK_AHEAD * Math.sin(up),
            z - LOOK_AHEAD * Math.cos(turn) * Math.cos(up),
        );
    }
    const speeds = Array.from({ length: points.length / 3 }, () => LEG / (FRAMES * k));
    return { kind: 'scripted', points, targets, fov: null, roll: null, speeds, holds: null, rooms: [] };
}
