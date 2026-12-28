import { describe, expect, it } from 'vitest';
import { toned } from './light';

/** The same light from every side. */
const even = (r: number, g: number, b: number) => Array.from({ length: 6 }, () => [r, g, b]).flat();
const light = (rgb: readonly number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;

describe('the light on the menu items', () => {
    it('keeps them easy to see in the darkest level, and never blinds in the lightest', () => {
        for (const value of [0, 1e-5, 0.001, 0.02, 0.2, 1]) {
            const { tones } = toned(even(value, value, value));
            expect(tones.every(Number.isFinite)).toBe(true);
            if (value === 0) continue;
            const got = light(tones);
            expect(got).toBeLessThanOrEqual(0.47);
            if (value >= 0.001) expect(got).toBeGreaterThan(0.16);
        }
    });

    it('is lighter in a lighter level', () => {
        expect(light(toned(even(0.3, 0.3, 0.3)).tones)).toBeGreaterThan(light(toned(even(0.02, 0.02, 0.02)).tones));
    });

    it('takes on the colour of the level, a little paler', () => {
        const { tones, colour } = toned(even(0.3, 0.15, 0.05));
        expect(tones[0]! / tones[2]!).toBeGreaterThan(1.5);
        expect(tones[0]! / tones[2]!).toBeLessThan(6);
        expect(colour[0]).toBeGreaterThan(colour[2]);
    });

    it('comes from where the level is light, and leaves no side black', () => {
        const above = even(0, 0, 0);
        above.splice(6, 3, 0.8, 0.8, 0.8);
        const { tones } = toned(above);
        const sides = [0, 1, 2, 3, 4, 5].map((side) => light(tones.slice(side * 3, side * 3 + 3)));
        expect(Math.max(...sides)).toBe(sides[2]);
        expect(Math.min(...sides)).toBeGreaterThan(0.03);
    });
});
