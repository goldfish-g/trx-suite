import { describe, expect, it } from 'vitest';
import { RING_COATS } from './coats.ts';
import type { ObjectModel } from './extract.ts';
import { repaint } from './paint.ts';
import { RING_SOURCES } from './sources.ts';

/** A square plate of two triangles, its picture given texel by texel: 16 by 16. */
function plate(texel: (x: number, y: number) => [number, number, number, number]): ObjectModel {
    const pixels = Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => texel((i >> 2) % 16, i >> 6)[i % 4]!);
    return {
        positions: Float32Array.from([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
        normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: Float32Array.from([0, 1, 1, 1, 1, 0, 0, 0]),
        indices: Uint32Array.from([0, 1, 2, 0, 2, 3]),
        blendStart: 6,
        atlas: { width: 16, height: 16, pixels },
    };
}

/** The colour, "r,g,b,a", where the painted plate is at a point of it. */
function at({ positions, uvs, atlas }: ObjectModel, x: number, y: number): string {
    for (let i = 0; i < positions.length / 9; i++) {
        const [a, b, c] = [0, 1, 2].map((k) => [positions[i * 9 + k * 3]!, positions[i * 9 + k * 3 + 1]!, uvs[i * 6 + k * 2]!, uvs[i * 6 + k * 2 + 1]!]) as [number[], number[], number[]];
        const whole = (b[1]! - c[1]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[1]! - c[1]!);
        const first = ((b[1]! - c[1]!) * (x - c[0]!) + (c[0]! - b[0]!) * (y - c[1]!)) / whole;
        const second = ((c[1]! - a[1]!) * (x - c[0]!) + (a[0]! - c[0]!) * (y - c[1]!)) / whole;
        if (first < 0 || second < 0 || first + second > 1) continue;
        const [u, v] = [2, 3].map((k) => a[k]! * first + b[k]! * second + c[k]! * (1 - first - second)) as [number, number];
        const texel = (Math.floor(v * atlas.height) * atlas.width + Math.floor(u * atlas.width)) * 4;
        return atlas.pixels.slice(texel, texel + 4).join();
    }
    throw new Error('off the plate');
}

const PAINTS = [
    { like: '#c02020', paint: '#ff0000' },
    { like: '#2020c0', paint: '#0000ff' },
];

describe('painting an object anew', () => {
    // Red on the left, blue on the right, both with a dark line in every fourth row.
    const striped = plate((x, y) => (x < 8 ? [y % 4 === 0 ? 120 : 192, 32, 32, 255] : [32, 32, y % 4 === 0 ? 120 : 192, 255]));

    it('gives each part one even coat, with a clean line between them', () => {
        const painted = repaint(striped, { soft: 0.05, paints: PAINTS });
        for (const y of [-0.8, -0.3, 0.1, 0.45, 0.9]) {
            for (const x of [-0.9, -0.5, -0.1]) expect(at(painted, x, y)).toBe('255,0,0,255');
            for (const x of [0.1, 0.5, 0.9]) expect(at(painted, x, y)).toBe('0,0,255,255');
        }
    });

    it('softens the picture without paints, but keeps its colours apart', () => {
        const painted = repaint(striped, { soft: 0.2 });
        const [red, , blue] = at(painted, -0.4, 0).split(',').map(Number) as [number, number, number];
        expect(red).toBeGreaterThan(150);
        expect(blue).toBeLessThan(60);
        // Of the lines nothing is left.
        const down = [-0.5, -0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2].map((y) => Number(at(painted, -0.5, y).split(',')[0]));
        expect(Math.max(...down) - Math.min(...down)).toBeLessThan(12);
    });

    it('keeps the shape, and what is cut out of it', () => {
        const holed = plate((x, y) => [192, 32, 32, x >= 4 && x < 12 && y >= 4 && y < 12 ? 0 : 255]);
        const painted = repaint(holed, { soft: 0.05, whole: true, paints: PAINTS });
        expect([...new Set(Array.from({ length: 6 }, (_, i) => painted.positions.slice(i * 3, i * 3 + 3).join()))].sort()).toEqual(['-1,-1,0', '-1,1,0', '1,-1,0', '1,1,0']);
        expect(painted.blendStart).toBe(6);
        expect(at(painted, 0.1, 0)).toBe('255,0,0,0');
        expect(at(painted, 0.8, 0.1)).toBe('255,0,0,255');
    });

    it('can tell parts apart by how far they are from the middle, and by whole faces', () => {
        const rim = repaint(striped, { soft: 0.05, paints: [{ like: '#c02020', paint: '#00ff00', to: 0.4 }, { like: '#c02020', paint: '#ffffff', from: 0.4 }] });
        expect(at(rim, 0.1, 0)).toBe('0,255,0,255');
        expect(at(rim, 0.9, 0.8)).toBe('255,255,255,255');
        const plain = plate(() => [192, 32, 32, 255]);
        expect(at(repaint(plain, { soft: 0.05, paints: [...PAINTS, { like: '#c02020', paint: '#ffff00', face: true }] }), 0.5, 0.2)).toBe('255,255,0,255');
    });

    it('has a coat for every object of the ring', () => {
        expect(Object.keys(RING_COATS).sort()).toEqual(Object.keys(RING_SOURCES).sort());
    });
});
