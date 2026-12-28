// The light a room throws on something standing in it, for what the menu
// shows over the level: which colour comes from which side. It is measured
// on the room's own faces, as they are lit, seen from its middle.

import type { SceneChunk } from './geometry';

/** Right, left, up, down, back and ahead (three.js: x, -x, y, -y, z, -z), red green and blue for each. */
export const TONE_LENGTH = 18;
/** What a side counts that sees faces wherever it looks: the squared cosine over half of all directions. */
const WHOLE_SIDE = (2 * Math.PI) / 3;
/** Where on a triangle its texture is looked at: as parts of its corners. */
const LOOKS = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.7, 0.15, 0.15],
    [0.15, 0.7, 0.15],
    [0.15, 0.15, 0.7],
] as const;
const TILE = 256;

/** From the screen's values to amounts of light. */
const amount = (value: number) => value ** 2.2;

/** The colour, in amounts of light, that comes from each side of a point, and how much of that side is open. */
function seenFrom({ positions, uvs, shades, turns, indices, additiveStart }: SceneChunk, tiles: Uint8Array, [x, y, z]: readonly number[]): { sum: Float64Array; filled: Float64Array } {
    const sum = new Float64Array(TONE_LENGTH);
    const filled = new Float64Array(6);
    const at = (corner: number, axis: number) => positions[corner * 3 + axis]!;
    for (let i = 0; i < additiveStart; i += 3) {
        const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!] as const;
        const [a, b, c] = corners;
        const ux = at(b, 0) - at(a, 0), uy = at(b, 1) - at(a, 1), uz = at(b, 2) - at(a, 2);
        const vx = at(c, 0) - at(a, 0), vy = at(c, 1) - at(a, 1), vz = at(c, 2) - at(a, 2);
        // Twice the face's area, along its normal.
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const dx = (at(a, 0) + at(b, 0) + at(c, 0)) / 3 - x!, dy = (at(a, 1) + at(b, 1) + at(c, 1)) / 3 - y!, dz = (at(a, 2) + at(b, 2) + at(c, 2)) / 3 - z!;
        const far = Math.max(0.5, Math.hypot(dx, dy, dz));
        const size = Math.abs(nx * dx + ny * dy + nz * dz) / (2 * far ** 3);
        if (size === 0) continue;
        let red = 0, green = 0, blue = 0, looks = 0;
        for (const parts of LOOKS) {
            let u = 0, v = 0, r = 0, g = 0, bl = 0;
            corners.forEach((corner, k) => {
                const part = parts[k]!;
                u += part * uvs[corner * 2]!;
                v += part * uvs[corner * 2 + 1]!;
                r += part * shades[corner * 3]!;
                g += part * shades[corner * 3 + 1]!;
                bl += part * shades[corner * 3 + 2]!;
            });
            const texel = ((turns[a * 4]! * TILE + Math.min(TILE - 1, Math.floor(v * TILE))) * TILE + Math.min(TILE - 1, Math.floor(u * TILE))) * 4;
            if (!(tiles[texel + 3]! > 127)) continue;
            red += amount(Math.min(1, (tiles[texel]! / 255) * r));
            green += amount(Math.min(1, (tiles[texel + 1]! / 255) * g));
            blue += amount(Math.min(1, (tiles[texel + 2]! / 255) * bl));
            looks++;
        }
        [dx, -dx, dy, -dy, dz, -dz].forEach((along, side) => {
            if (along <= 0) return;
            const share = (size * (along / far) ** 2) / LOOKS.length;
            filled[side]! += share * looks;
            sum[side * 3]! += share * red;
            sum[side * 3 + 1]! += share * green;
            sum[side * 3 + 2]! += share * blue;
        });
    }
    return { sum, filled };
}

/** The tones of each chunk, TONE_LENGTH after TONE_LENGTH, in amounts of light: 1 is as light as the screen gets. */
export function roomTones(chunks: readonly SceneChunk[], sky: SceneChunk | null, tiles: Uint8Array): Float32Array {
    const tones = new Float32Array(chunks.length * TONE_LENGTH);
    const above = sky === null ? null : seenFrom(sky, tiles, [0, 0, 0]);
    chunks.forEach((chunk, n) => {
        const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
        chunk.positions.forEach((value, i) => {
            low[i % 3] = Math.min(low[i % 3]!, value);
            high[i % 3] = Math.max(high[i % 3]!, value);
        });
        const { sum, filled } = seenFrom(chunk, tiles, low.map((value, axis) => (value + high[axis]!) / 2));
        const all = filled.reduce((a, b) => a + b, 0);
        for (let i = 0; i < TONE_LENGTH; i++) {
            const side = Math.floor(i / 3);
            // Through what is open comes the sky, or what the room has on the whole.
            const mean = all === 0 ? 0 : (sum[i % 3]! + sum[(i % 3) + 3]! + sum[(i % 3) + 6]! + sum[(i % 3) + 9]! + sum[(i % 3) + 12]! + sum[(i % 3) + 15]!) / all;
            const beyond = above !== null && above.filled[side]! > 0 ? above.sum[i]! / above.filled[side]! : mean;
            const open = Math.max(0, WHOLE_SIDE - filled[side]!);
            tones[n * TONE_LENGTH + i] = (sum[i]! + open * beyond) / (filled[side]! + open);
        }
    });
    return tones;
}
