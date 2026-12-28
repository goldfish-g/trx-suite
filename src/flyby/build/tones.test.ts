import { describe, expect, it } from 'vitest';
import type { SceneChunk } from './geometry';
import { roomTones, TONE_LENGTH } from './tones';

type Side = 0 | 1 | 2 | 3 | 4 | 5;

/** A cube around a point with a plain colour on each side it has: right, left, up, down, back, ahead. */
function box(colours: Partial<Record<Side, [number, number, number]>>, [cx, cy, cz] = [0, 0, 0], half = 2): SceneChunk {
    const positions: number[] = [], shades: number[] = [], indices: number[] = [];
    for (const [key, colour] of Object.entries(colours)) {
        const side = Number(key), axis = side >> 1, sign = side % 2 === 0 ? 1 : -1;
        const first = positions.length / 3;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
            const p = [0, 0, 0];
            p[axis] = sign * half;
            p[(axis + 1) % 3] = a * half;
            p[(axis + 2) % 3] = b * half;
            positions.push(p[0]! + cx!, p[1]! + cy!, p[2]! + cz!);
            shades.push(...colour);
        }
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    const count = positions.length / 3;
    return {
        room: 0,
        positions: new Float32Array(positions),
        uvs: new Float32Array(count * 2).fill(0.5),
        shades: new Float32Array(shades),
        turns: new Uint16Array(count * 4),
        waves: new Int8Array(count * 4),
        lights: null,
        movers: null,
        indices: new Uint32Array(indices),
        additiveStart: indices.length,
        veilStart: indices.length,
        water: false,
    };
}
const white = new Uint8Array(256 * 256 * 4).fill(255);
const side = (tones: Float32Array, which: Side, chunk = 0) => [...tones.slice(chunk * TONE_LENGTH + which * 3, chunk * TONE_LENGTH + which * 3 + 3)];

describe('the light a room throws on what stands in it', () => {
    const grey: [number, number, number] = [0.5, 0.5, 0.5];

    it('has the colour of each wall on its side', () => {
        const tones = roomTones([box({ 0: [1, 0, 0], 1: [0, 1, 0], 2: grey, 3: grey, 4: grey, 5: [0, 0, 1] }, [10, 3, -7])], null, white);
        const [right, left, ahead] = [side(tones, 0), side(tones, 1), side(tones, 5)];
        expect(right[0]).toBeGreaterThan(2 * right[1]!);
        expect(left[1]).toBeGreaterThan(2 * left[0]!);
        expect(ahead[2]).toBeGreaterThan(2 * ahead[0]!);
    });

    it('counts light, not what the screen makes of it', () => {
        const tones = roomTones([box({ 0: grey, 1: grey, 2: grey, 3: grey, 4: grey, 5: grey })], null, white);
        for (const value of tones) expect(value).toBeCloseTo(0.5 ** 2.2, 2);
    });

    it('lets the sky in where the room is open', () => {
        const room = box({ 0: grey, 1: grey, 3: grey, 4: grey, 5: grey });
        const blue: [number, number, number] = [0, 0, 1];
        const sky = box({ 0: blue, 1: blue, 2: blue, 3: blue, 4: blue, 5: blue });
        const open = side(roomTones([room], sky, white), 2);
        const closed = side(roomTones([room], null, white), 2);
        expect(open[2]).toBeGreaterThan(open[0]! + 0.3);
        expect(closed[2]).toBeCloseTo(closed[0]!, 5);
    });

    it('takes a room without faces, and reads the tile a face shows', () => {
        const tiles = new Uint8Array(2 * 256 * 256 * 4).fill(255);
        tiles.fill(0, 256 * 256 * 4);
        for (let i = 256 * 256 * 4 + 3; i < tiles.length; i += 4) tiles[i] = 255;
        const all = box({ 0: grey, 1: grey, 2: grey, 3: grey, 4: grey, 5: grey });
        for (let i = 0; i < all.turns.length; i += 4) all.turns[i] = 1;
        const tones = roomTones([box({}), all], null, tiles);
        expect([...tones].every((value) => value === 0)).toBe(true);
    });
});
