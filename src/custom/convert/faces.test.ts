// Faces the builder's editor left without a texture: TRX loads no level that
// has one, so the converter folds them up, in rooms and in meshes.
import { describe, expect, it } from 'vitest';
import { foldFaces } from '../../../converter/client/src/converter/faces.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const mod = 'custom-faces';
const NONE = 65535;

const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

/** A level with one room of a quad and a triangle, one mesh of a quad, and two textures. */
function level(game: 1 | 2 | 3, roomQuad: number, roomTriangle: number, meshQuad: number): Uint8Array {
    const room = [...s16(4), ...zeros(4 * (game === 1 ? 8 : 12)), ...s16(1), ...s16(3, 2, 1, 0, roomQuad), ...s16(1), ...s16(2, 1, 0, roomTriangle), ...s16(0)];
    const mesh = [...zeros(10), ...s16(4), ...zeros(24), ...s16(-4), ...zeros(8), ...s16(1), ...s16(0, 1, 2, 3, meshQuad), ...s16(0, 0, 0)];
    const textures = [...s32(2), ...zeros(40)];
    return Uint8Array.from([
        ...s32({ 1: 0x20, 2: 45, 3: 0xff180038 }[game]), ...(game === 1 ? [] : zeros(1792)), ...s32(0, 0), // palettes, pages
        ...s16(1), ...zeros(16), ...s32(room.length / 2), ...room, ...s16(0), ...s16(1, 1), ...zeros(8), // the room's faces, portals and sector
        ...(game === 1 ? zeros(10) : game === 2 ? zeros(14) : zeros(15)), // its lights and static meshes
        ...s32(0), ...s32(mesh.length / 2), ...mesh, ...s32(2, 0, 0), // floor data, the mesh and two pointers to it
        ...zeros(8 * 4), // animations to static objects
        ...(game === 3 ? zeros(7 * 4) : []), // sprites to animated textures
        ...textures,
    ]);
}

function fold(data: Uint8Array) {
    const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }, { path: `games/${mod}/images/a.webp`, data: Uint8Array.of(1) }];
    const notes = foldFaces(files, mod);
    return { data: files[0]!.data, notes };
}

describe('faces without a texture', () => {
    it('are folded up, in rooms and in meshes of all three games', () => {
        for (const game of [1, 2, 3] as const) {
            const data = level(game, NONE, 2, 1);
            const before = data.slice();
            const folded = fold(data);
            const expected = level(game, 0, 0, 1);
            const view = new DataView(expected.buffer);
            const quad = 4 + (game === 1 ? 0 : 1792) + 8 + 2 + 16 + 4 + 2 + 4 * (game === 1 ? 8 : 12) + 2;
            for (const i of [1, 2, 3]) view.setUint16(quad + i * 2, 3, true);
            for (const i of [1, 2]) view.setUint16(quad + 12 + i * 2, 2, true);
            expect(folded.data).toEqual(expected);
            expect(data).toEqual(before);
            expect(folded.notes).toEqual(['Left out 2 faces of a.tr2 that name a texture the level does not have.']);
        }
        expect(fold(level(1, 0, 1, NONE)).notes).toEqual(['Left out 1 face of a.tr2 that names a texture the level does not have.']);
    });

    it('are told from ones with two sides, and a file it cannot read stays', () => {
        for (const data of [level(2, 0x8000 | 1, 0, 1), level(1, NONE, 0, 0).slice(0, 80), Uint8Array.of(1, 2, 3)]) {
            const folded = fold(data);
            expect(folded.data).toBe(data);
            expect(folded.notes).toEqual([]);
        }
    });
});
