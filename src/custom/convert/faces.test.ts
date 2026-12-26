// Faces the builder's editor left without a texture: TRX loads no level that
// has one, so the converter folds them up, in rooms and in meshes.
import { describe, expect, it } from 'vitest';
import { foldFaces } from '../../../converter/client/src/converter/faces.ts';
import { paintSolidFaces } from '../../../converter/client/src/converter/paintfaces.ts';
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

// Solid faces with empty spots: the original programs of Tomb Raider II and
// III drew them whole, TRX leaves holes. See-through ones have to keep theirs.
const PAGE = 256 * 256;
const SOLID = 0;
const SEE_THROUGH = 1;

type Box = [left: number, top: number, right: number, bottom: number];
interface Texture { type: number; page?: number; box: Box; triangle?: boolean }
interface Sample {
    game?: 1 | 2 | 3;
    textures: Texture[];
    /** The textures of the room's quads and of a mesh's; without them, every texture has a face. */
    room?: number[];
    mesh?: number[];
    sprites?: { page: number; box: Box }[];
    animated?: number[][];
    /** Texels without the mark that they show, as [page, x, y, colour]. */
    empty: [page: number, x: number, y: number, colour?: number][];
    pages?: number;
}

const WHITE = 0xffff;

function levelWith({ game = 2, textures, room, mesh = [], sprites = [], animated = [], empty, pages = 1 }: Sample): Uint8Array {
    const pages8 = new Uint8Array(pages * PAGE).fill(7);
    const pages16 = new Uint8Array(pages * PAGE * 2).fill(255);
    for (const [page, x, y, colour = 0] of empty) {
        const at = page * PAGE + y * 256 + x;
        pages8[at] = 0;
        pages16.set(s16(colour), at * 2);
    }
    const vertex = game === 1 ? 8 : 12;
    const quads = (room ?? textures.flatMap((t, i) => (t.triangle ? [] : [i]))).flatMap((t) => s16(0, 1, 2, 3, t));
    const triangles = room ? [] : textures.flatMap((t, i) => (t.triangle ? s16(0, 1, 2, i) : []));
    const roomData = [...s16(4), ...zeros(4 * vertex), ...s16(quads.length / 10), ...quads, ...s16(triangles.length / 8), ...triangles, ...s16(0)];
    const meshData = [...zeros(10), ...s16(4), ...zeros(24), ...s16(-4), ...zeros(8), ...s16(mesh.length), ...mesh.flatMap((t) => s16(0, 1, 2, 3, t)), ...s16(0, 0, 0)];
    const textureData = [...s32(textures.length), ...textures.flatMap(({ type, page = 0, box: [l, t, r, b], triangle }) => {
        const corners = [[l, t, 1, 1], [r, t, 255, 1], [r, b, 255, 255], [l, b, 1, 255]].map(([x, y, a, c]) => s16(x! * 256 + a!, y! * 256 + c!));
        if (triangle) corners.splice(2, 2, s16(l * 256 + 1, b * 256 + 255), s16(0, 0));
        return [...s16(type, page), ...corners.flat()];
    })];
    const spriteData = [...s32(sprites.length), ...sprites.flatMap(({ page, box: [l, t, r, b] }) => [...s16(page), l, t, ...s16((r - l) * 256 + 255, (b - t) * 256 + 255), ...zeros(8)])];
    const ranges = [animated.length, ...animated.flatMap((range) => [range.length - 1, ...range])];
    const beforeAnimated = [...spriteData, ...zeros(6 * 4)]; // sequences, cameras, sounds, boxes, overlaps; the zones of no boxes
    beforeAnimated.length -= 4;
    const animatedData = [...s32(ranges.length), ...s16(...ranges)];
    const rest = game === 3 ? [...beforeAnimated, ...animatedData, ...textureData] : [...textureData, ...beforeAnimated, ...animatedData];
    const head = [...s32({ 1: 0x20, 2: 45, 3: 0xff180038 }[game]), ...(game === 1 ? [] : zeros(1792)), ...s32(pages)];
    const body = [
        ...s32(0), ...s16(1), ...zeros(16), ...s32(roomData.length / 2), ...roomData, ...s16(0), ...s16(1, 1), ...zeros(8),
        ...(game === 1 ? zeros(10) : game === 2 ? zeros(14) : zeros(15)), // its lights and static meshes
        ...s32(0), ...s32(meshData.length / 2), ...meshData, ...s32(1, 0), // floor data, the mesh and a pointer to it
        ...zeros(8 * 4), // animations to static objects
        ...rest, ...s32(0), // items
    ];
    return Uint8Array.from([...head, ...pages8, ...(game === 1 ? [] : pages16), ...body]);
}

function paint(data: Uint8Array, upload: MappedFile[] = []) {
    const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }, { path: `games/${mod}/images/a.webp`, data: Uint8Array.of(1) }];
    const notes = paintSolidFaces(files, mod, upload);
    const out = files[0]!.data;
    const view = new DataView(out.buffer, out.byteOffset);
    const pages = view.getInt32(1796, true);
    return { data: out, notes, pages, texel: (page: number, x: number, y: number) => view.getUint16(1800 + pages * PAGE + (page * PAGE + y * 256 + x) * 2, true) };
}

/** The page a texture is on, in a level of game 2 whose textures end `behind` bytes before its end. */
const lastTexturePages = (data: Uint8Array, count: number): number[] => {
    // In a level of game 3 the textures are the last but the count of items.
    const view = new DataView(data.buffer, data.byteOffset);
    return Array.from({ length: count }, (_, i) => view.getUint16(data.length - 4 - (count - i) * 20 + 2, true));
};

describe('a solid texture with empty spots', () => {
    it('is painted whole, in the colour the spots hold', () => {
        for (const game of [2, 3] as const) {
            const data = levelWith({ game, textures: [{ type: SOLID, box: [10, 10, 20, 20] }], empty: [[0, 10, 10], [0, 15, 12, 0x1234], [0, 100, 100]] });
            const before = data.slice();
            const out = paint(data);
            expect(out.texel(0, 10, 10)).toBe(0x8000);
            expect(out.texel(0, 15, 12)).toBe(0x9234);
            expect(out.texel(0, 100, 100), 'no face shows it').toBe(0);
            expect(out.texel(0, 11, 11)).toBe(WHITE);
            expect(out.data.length).toBe(data.length);
            expect(data).toEqual(before);
            expect(out.notes).toEqual(['Painted the empty spots of 1 solid texture of a.tr2, as the original program does.']);
        }
    });

    it('is found on meshes, and among textures that take turns', () => {
        const textures: Texture[] = [{ type: SOLID, box: [0, 0, 9, 9] }, { type: SOLID, box: [20, 0, 29, 9] }, { type: SOLID, box: [40, 0, 49, 9] }, { type: SOLID, box: [60, 0, 69, 9] }];
        const out = paint(levelWith({ textures, room: [1], mesh: [0], animated: [[1, 2]], empty: [[0, 5, 5], [0, 25, 5], [0, 45, 5], [0, 65, 5]] }));
        expect([5, 25, 45, 65].map((x) => out.texel(0, x, 5))).toEqual([0x8000, 0x8000, 0x8000, 0]);
        expect(out.notes[0]).toContain('3 solid textures');
    });

    it('moves to a copy of its page where a see-through texture needs the spots', () => {
        const box: Box = [10, 10, 20, 20];
        for (const other of [{ textures: [{ type: SEE_THROUGH, page: 1, box }] }, { textures: [], sprites: [{ page: 1, box }] }]) {
            const out = paint(levelWith({ game: 3, pages: 2, ...other, textures: [{ type: SOLID, page: 1, box }, ...other.textures], empty: [[1, 15, 15, 0x0042], [0, 1, 1]] }));
            expect(out.pages).toBe(3);
            expect(out.texel(1, 15, 15), 'the see-through one keeps its spot').toBe(0x0042);
            expect(out.texel(2, 15, 15)).toBe(0x8042);
            expect(out.texel(2, 30, 30)).toBe(WHITE);
            expect(out.texel(0, 1, 1)).toBe(0);
            expect(lastTexturePages(out.data, 1 + other.textures.length)).toEqual([2, 1].slice(0, 1 + other.textures.length));
            expect(out.data.length).toBe(levelWith({ game: 3, pages: 3, ...other, textures: [{ type: SOLID, box }, ...other.textures], empty: [] }).length);
            // The copy has the page's picture for old screens too.
            expect(out.data[1800 + 2 * PAGE + 15 * 256 + 15]).toBe(0);
            expect(out.data[1800 + 2 * PAGE + 15 * 256 + 16]).toBe(7);
        }
    });

    it('shares its square with the triangle beside it', () => {
        const triangle: Texture = { type: SOLID, box: [0, 0, 31, 31], triangle: true };
        const out = paint(levelWith({ textures: [triangle], empty: [[0, 4, 4], [0, 28, 28]] }));
        expect(out.texel(0, 4, 4)).toBe(0x8000);
        expect(out.texel(0, 28, 28), 'the other half').toBe(0);
        expect(paint(levelWith({ textures: [triangle], empty: [[0, 28, 28]] })).notes).toEqual([]);
    });
});

describe('a level stays as it is', () => {
    const box: Box = [10, 10, 20, 20];
    const holed: Sample = { textures: [{ type: SOLID, box }], empty: [[0, 15, 15]] };

    it('where only see-through textures have empty spots', () => {
        const data = levelWith({ textures: [{ type: SEE_THROUGH, box }, { type: 2, box: [30, 10, 40, 20] }, { type: SOLID, box: [50, 10, 60, 20] }], empty: [[0, 15, 15], [0, 35, 15]] });
        const out = paint(data);
        expect(out.data).toBe(data);
        expect(out.notes).toEqual([]);
    });

    it('in a game made with TRX or the engines before it, whose builder saw the holes', () => {
        const data = levelWith(holed);
        for (const path of ['Game/games/tr2/gameflow.json5', 'cfg/TR2X_gameflow.json5', 'cfg/Tomb1Main_gameflow.json']) {
            expect(paint(data, [{ path, data: Uint8Array.of(1) }]).data).toBe(data);
        }
        expect(paint(data, [{ path: 'data/tombpc.dat', data: Uint8Array.of(1) }]).data).not.toBe(data);
    });

    it('in the first Tomb Raider, whose version for graphics cards left them out too', () => {
        const data = levelWith({ ...holed, game: 1 });
        expect(paint(data).data).toBe(data);
    });

    it('when it is painted already, or cannot be read', () => {
        const once = paint(levelWith(holed)).data;
        expect(paint(once).data).toBe(once);
        for (const data of [levelWith(holed).slice(0, 150000), Uint8Array.of(1, 2, 3)]) expect(paintSolidFaces([{ path: `games/${mod}/levels/a.tr2`, data }], mod, [])).toEqual([]);
    });
});
