// Where the things that rock, sway and turn by themselves are at a moment
// (build/moves.ts says which): a turn and a shift for each, in a small table
// the graphics card reads for every corner that goes with one.

import type { Mover } from './build/moves';

/** Texels a mover has in the table: the three rows of its matrix, and how high it shows. */
export const MOVER_TEXELS = 4;
/** Higher than any level. */
const ANYWHERE = 1e6;
const NUMBERS = MOVER_TEXELS * 4;
const TURN = Math.PI * 2;

/** From -1 to 1 and back in about one of its time, never twice quite the same way. */
function sway(at: number): number {
    return 0.75 * Math.sin(TURN * at) + 0.25 * Math.sin(TURN * at * 1.618 + 1);
}

/** Writes the matrix of a mover, three rows of four, and what it stays under at `offset`. */
export function moveMatrix({ at, axis, turns, swing, cross, lift, seconds, phase, under }: Mover, time: number, out: Float32Array, offset: number): void {
    const swung = time / seconds + phase;
    const about = turns === 0 ? swing * sway(swung) : TURN * ((turns * time + phase) % 1);
    const over = cross * sway(swung * 0.79 + 0.4);
    // One turn about a line between the axis and the level one across it.
    let x = axis[0] * about - axis[2] * over;
    let y = axis[1] * about;
    let z = axis[2] * about + axis[0] * over;
    const angle = Math.hypot(x, y, z);
    if (angle > 0) {
        x /= angle;
        y /= angle;
        z /= angle;
    }
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;
    const [px, py, pz] = at;
    const rows = [
        [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
        [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
        [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
    ] as const;
    rows.forEach(([a, b, d], row) => {
        const shift = at[row]! - (a * px + b * py + d * pz) + (row === 1 ? lift * sway(swung * 1.23 + 0.7) : 0);
        out.set([a, b, d, shift], offset + row * 4);
    });
    out[offset + 12] = Math.min(under, ANYWHERE);
}

/** The table of all of a level's movers. */
export function moverTable(movers: readonly Mover[]): Float32Array<ArrayBuffer> {
    return new Float32Array(Math.max(1, movers.length) * NUMBERS);
}

export function fillMovers(movers: readonly Mover[], time: number, table: Float32Array): void {
    movers.forEach((mover, i) => moveMatrix(mover, time, table, i * NUMBERS));
}
