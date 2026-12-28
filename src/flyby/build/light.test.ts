import { describe, expect, it } from 'vitest';
import { cornerLight, lightSwing } from './light';

const grey = (n: number) => [n, n, n];

describe('the light of a placed thing', () => {
    it('is a darkness more in TR1 and TR2', () => {
        expect(cornerLight(4096, grey(1) as never, 1)).toEqual(grey(1));
        expect(cornerLight(6144, grey(1) as never, 2)).toEqual(grey(0.5));
        expect(cornerLight(6144, grey(0.75) as never, 1)).toEqual(grey(0.25));
        expect(cornerLight(2048, grey(1.25) as never, 2)).toEqual(grey(1.75));
    });

    it('stays between black and twice the texture’s light there', () => {
        expect(cornerLight(6144, grey(0.25) as never, 1)).toEqual(grey(0));
        expect(cornerLight(1024, grey(1.5) as never, 2)).toEqual(grey(2));
    });

    it('tints the corners in TR3', () => {
        expect(cornerLight(0, [1, 0.5, 0], 3)).toEqual([1, 0.5, 0]);
        const [red, green, blue] = cornerLight(4096, [1, 0.5, 0], 3);
        expect(red).toBeCloseTo(0.5, 2);
        expect(green).toBeCloseTo(0.25, 2);
        expect(blue).toBe(0);
    });

    it('is full where TR3 has a corner without any light, as its program has it', () => {
        expect(cornerLight(0x1fff, grey(0.5) as never, 3)).toEqual(grey(0.5));
        expect(cornerLight(0x1fbf, grey(0.5) as never, 3)[0]).toBeLessThan(0.01);
    });

    it('tints the corners in TR4, where the brightest thing shows them as they are', () => {
        expect(cornerLight(4096, [2, 1, 0.5], 4)).toEqual([1, 0.5, 0.25]);
        expect(cornerLight(0, grey(1) as never, 4)).toEqual(grey(1));
    });

    it('leaves the corners’ own light to a thing without one', () => {
        for (const engine of [1, 2, 4]) expect(cornerLight(6144, null, engine)).toEqual(grey(0.5));
    });
});

describe('the light of a thing in a TR2 room whose light changes', () => {
    it('counts in the same steps as the room’s corners', () => {
        expect(lightSwing(0)).toBe(16);
        expect(lightSwing(1024)).toBe(18);
        expect(lightSwing(-1024)).toBe(14);
        expect(lightSwing(8191)).toBe(31);
        expect(lightSwing(-8191)).toBe(0);
    });
});
