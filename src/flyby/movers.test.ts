import { describe, expect, it } from 'vitest';
import type { Mover } from './build/moves';
import { fillMovers, MOVER_TEXELS, moverTable } from './movers';

const still: Mover = { at: [3, 1, -5], axis: [0, 0, 1], turns: 0, swing: 0, cross: 0, lift: 0, seconds: 4, phase: 0.3, under: Infinity };

/** Where the shader puts a corner that goes with the second of two movers. */
function put(mover: Mover, time: number, [x, y, z]: readonly number[]): number[] {
    const table = moverTable([still, mover]);
    fillMovers([still, mover], time, table);
    const start = MOVER_TEXELS * 4;
    const row = (n: number) => table.slice(start + n * 4, start + n * 4 + 4);
    const [a, b, c] = [0, 1, 2].map((n) => row(n)[0]! * x! + row(n)[1]! * y! + row(n)[2]! * z! + row(n)[3]!) as [number, number, number];
    return [a, Math.min(b, row(3)[0]!), c];
}

const near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 4));

describe('things that move by themselves', () => {
    it('stay where they are without a way to move', () => {
        for (const time of [0, 1.7, 100]) expect(put(still, time, [4, 2, -6])).toEqual(near([4, 2, -6]));
    });

    it('turn about their axis, round after round', () => {
        const wheel: Mover = { ...still, axis: [1, 0, 0], turns: 0.5, phase: 0 };
        expect(put(wheel, 0.5, [3, 2, -5])).toEqual(near([3, 1, -4]));
        expect(put(wheel, 1, [3, 2, -5])).toEqual(near([3, 0, -5]));
        expect(put(wheel, 7200.5, [3, 2, -5])).toEqual(near([3, 1, -4]));
        expect(put({ ...wheel, phase: 0.5 }, 0, [3, 2, -5])).toEqual(near([3, 0, -5]));
    });

    it('swing no farther than they are told, and calmly', () => {
        const boat: Mover = { ...still, swing: 0.04, cross: 0.02, lift: 0.015 };
        let last = put(boat, 0, [4, 1, -5]);
        for (let time = 1 / 60; time < 60; time += 1 / 60) {
            const now = put(boat, time, [4, 1, -5]);
            expect(Math.hypot(now[0]! - 4, now[1]! - 1, now[2]! + 5)).toBeLessThan(0.06);
            expect(Math.hypot(now[0]! - last[0]!, now[1]! - last[1]!, now[2]! - last[2]!)).toBeLessThan(0.0025);
            last = now;
        }
    });

    it('come no higher than what hides them', () => {
        const wheel: Mover = { ...still, axis: [1, 0, 0], turns: 1, phase: 0, under: 1 };
        expect(put(wheel, 0, [3, 2, -5])).toEqual(near([3, 1, -5]));
        expect(put(wheel, 0.5, [3, 2, -5])).toEqual(near([3, 0, -5]));
    });
});
