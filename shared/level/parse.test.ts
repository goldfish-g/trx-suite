// Reads every level file under $TRX_LEVELS_DIR (the games are not part of
// the repository). Without it, only the synthetic checks run.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { levelEngine, parseLevel, readAnimatedTextures, shadeOfThing, tilesFrom8Bit } from './parse.ts';
import { LevelFormatError } from './reader.ts';

const LEVELS_DIR = process.env.TRX_LEVELS_DIR;

function findLevels(directory: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) out.push(...findLevels(path));
        else if (/\.(phd|tub|tr2|tr4)$/i.test(name)) out.push(path);
    }
    return out.sort();
}

describe('levelEngine', () => {
    it('tells the engines apart by their version', () => {
        const bytes = (value: number) => new Uint8Array(new Uint32Array([value]).buffer);
        expect(levelEngine(bytes(0x20))).toBe(1);
        expect(levelEngine(bytes(0x2d))).toBe(2);
        expect(levelEngine(bytes(0xff180038))).toBe(3);
        expect(levelEngine(bytes(0xff080038))).toBe(3);
        expect(levelEngine(bytes(0x00345254))).toBe(4);
        expect(levelEngine(bytes(0x12345678))).toBeUndefined();
    });

    it('refuses a truncated level', async () => {
        const bytes = new Uint8Array(64);
        bytes[0] = 0x2d;
        await expect(parseLevel(bytes, 'broken.tr2')).rejects.toThrow();
        await expect(parseLevel(new Uint8Array([1, 2, 3, 4]), 'x.tr2')).rejects.toThrow(LevelFormatError);
    });
});

/** A Tomb Raider I level with nothing in it but its palette, where each layout has it. */
function levelWithPalette(layout: 'phd' | 'tub', ...colours: number[]): Uint8Array {
    const palette = new Uint8Array(768);
    palette.set(colours);
    // From the tiles to the sprite sequences: all counts, and none is over zero.
    const before = new Uint8Array(4 + 4 + 2 + 14 * 4);
    // From the cameras to the items.
    const between = new Uint8Array(4 + 4 + 4 + 4 + 4 + 4);
    // Never dark all over, so neither layout can pass for the other.
    const lightMap = new Uint8Array(8192).fill(200);
    const parts = layout === 'phd' ? [before, between, lightMap, palette] : [before, palette, between, lightMap];
    const bytes = new Uint8Array(4 + 768 + 8192 + before.length + between.length + 4);
    bytes[0] = 0x20;
    let at = 4;
    for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
    }
    return bytes;
}

describe('the palette of a TR1 level', () => {
    it.each(['phd', 'tub'] as const)('may have any colour for see-through in a .%s, as the levels of many builders do', async (layout) => {
        const level = await parseLevel(levelWithPalette(layout, 255, 0, 255, 63, 10, 20), `level1.${layout}`);
        expect(level.items).toEqual([]);
        // The colours after it are the ones the faces have.
        const swatches = level.tiles.subarray(-256 * 256 * 4);
        expect(swatches.some((value) => value === 252)).toBe(true);
    });

    it.each(['phd', 'tub'] as const)('has no other colour brighter than its engine knows in a .%s', async (layout) => {
        await expect(parseLevel(levelWithPalette(layout, 0, 0, 0, 64, 0, 0), `level1.${layout}`)).rejects.toThrow(LevelFormatError);
    });
});

describe('the textures of TR1', () => {
    it('keep nothing of the colour a palette has for see-through', () => {
        // Croft Manor has pink there, which came through at the edge of every railing and candle.
        const palette = new Uint8Array(768);
        palette.set([63, 0, 63, 10, 20, 30]);
        const texels = new Uint8Array(256 * 256).fill(1);
        texels[0] = 0;
        expect([...tilesFrom8Bit(texels, 1, palette).subarray(0, 8)]).toEqual([0, 0, 0, 0, 40, 80, 120, 255]);
    });
});

describe('readAnimatedTextures', () => {
    it('reads each run of textures', () => {
        expect(readAnimatedTextures(new Uint16Array([2, 1, 10, 11, 3, 7, 8, 9, 6]))).toEqual([[10, 11], [7, 8, 9, 6]]);
        expect(readAnimatedTextures(new Uint16Array([0]))).toEqual([]);
        expect(readAnimatedTextures(new Uint16Array())).toEqual([]);
    });

    it('moves nothing when the table is damaged', () => {
        expect(readAnimatedTextures(new Uint16Array([2, 1, 10, 11, 5, 7]))).toEqual([]);
    });
});

describe('the light a thing is placed in', () => {
    it('is a darkness in TR1 and TR2', () => {
        expect(shadeOfThing(4096, 1)).toEqual([1, 1, 1]);
        expect(shadeOfThing(6144, 2)).toEqual([0.5, 0.5, 0.5]);
    });

    it('is a colour with red in the lowest bits in TR3 and TR4', () => {
        expect(shadeOfThing(0x001f, 3)).toEqual([1, 0, 0]);
        expect(shadeOfThing(0x7c00, 3)).toEqual([0, 0, 1]);
        expect(shadeOfThing(16 | (8 << 5), 4)).toEqual([1, 0.5, 0]);
    });
});

describe.skipIf(LEVELS_DIR === undefined)('real levels', () => {
    // TR3 keeps its victory picture in vict.tr2, which is not a level.
    const files = LEVELS_DIR === undefined ? [] : findLevels(LEVELS_DIR).filter((path) => !/(^|\/)vict\.tr2$/i.test(path));

    it('finds some', () => {
        expect(files.length).toBeGreaterThan(0);
    });

    it.each(files)('reads %s', async (path) => {
        const bytes = new Uint8Array(readFileSync(path));
        const level = await parseLevel(bytes, path);
        expect(level.rooms.length).toBeGreaterThan(0);
        expect(level.tiles.length).toBe(level.tileCount * 256 * 256 * 4);
        for (const run of level.animatedTextures) {
            for (const texture of run) expect(texture).toBeLessThan(level.objectTextures.length);
        }
        expect(level.slidingRuns).toBeLessThanOrEqual(level.animatedTextures.length);
        for (const room of level.rooms) {
            for (const face of [...room.quads, ...room.triangles]) {
                expect(face.texture).toBeLessThan(level.objectTextures.length);
                for (const vertex of face.vertices) expect(vertex).toBeLessThan(room.vertices.length);
            }
            for (const portal of room.portals) expect(portal.toRoom).toBeLessThan(level.rooms.length);
            expect(room.sectors.length).toBe(room.sectorsX * room.sectorsZ);
        }
        for (const mesh of level.meshes) {
            for (const face of [...mesh.quads, ...mesh.triangles]) {
                expect(face.texture).toBeGreaterThanOrEqual(0);
                expect(face.texture).toBeLessThan(level.objectTextures.length);
            }
        }
        for (const texture of level.objectTextures) expect(texture.tile).toBeLessThan(level.tileCount);
        for (const sprite of level.sprites) {
            expect(sprite.tile).toBeLessThan(level.tileCount);
            expect(sprite.right).toBeGreaterThan(sprite.left);
            expect(sprite.bottom).toBeGreaterThan(sprite.top);
            expect(Math.max(sprite.right, sprite.bottom)).toBeLessThanOrEqual(256);
        }
        for (const { first, count } of level.spriteRuns.values()) expect(first + count).toBeLessThanOrEqual(level.sprites.length);
        const summary = `${level.rooms.length} rooms, ${level.meshes.length} meshes, ${level.items.length} items, ${level.tileCount} tiles, ${level.flybyCameras.length} flyby cameras`;
        console.log(`${path.slice(LEVELS_DIR!.length)}: ${summary}`);
    });
});
