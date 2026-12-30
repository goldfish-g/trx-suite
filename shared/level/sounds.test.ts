// Reads the menu sounds out of the real title levels under $TRX_LEVELS_DIR
// (the games are not part of the repository): each must be a short PCM WAV.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_SOUND_IDS } from '../sounds.ts';
import { isMadeForTRX, readLevelSounds, soundWav } from './sounds.ts';

const dir = process.env.TRX_LEVELS_DIR;
const GAMES: { game: 'tr1' | 'tr2' | 'tr3'; title: string; sfx?: string }[] = [
    { game: 'tr1', title: 'tr1/disc/DATA/TITLE.PHD' },
    { game: 'tr2', title: 'tr2/app/data/TITLE.tr2', sfx: 'tr2/app/data/MAIN.SFX' },
    { game: 'tr3', title: 'tr3/app/DATA/TITLE.TR2', sfx: 'tr3/app/DATA/MAIN.SFX' },
];

/** A level with nothing in it, and what stands behind it. */
function emptyLevel(engine: 1 | 2 | 3, behind = ''): Uint8Array {
    const palettes = engine === 1 ? 768 : 768 + 1024;
    // The version, the tiles, the rooms, the 20 counts from the floor to the items, the light map, scenes, demo, sound map and its three or four counts.
    const size = 4 + 8 + 2 + 20 * 4 + palettes + 8192 + 4 + (engine === 1 ? 256 : 370) * 2 + (engine === 1 ? 12 : 8);
    const bytes = new Uint8Array(size + behind.length);
    bytes.set(engine === 1 ? [0x20] : engine === 2 ? [0x2d] : [0x38, 0, 0x18, 0xff]);
    bytes.set(new TextEncoder().encode(behind), size);
    return bytes;
}

describe('a level file made for TRX', () => {
    it.each([1, 2, 3] as const)('is told by the block behind all the original program reads in Tomb Raider %i', async (engine) => {
        expect(await isMadeForTRX(emptyLevel(engine, 'TRXI....'))).toBe(true);
        expect(await isMadeForTRX(emptyLevel(engine, 'TRXJ....'))).toBe(true);
        expect(await isMadeForTRX(emptyLevel(engine))).toBe(false);
        // The same letters elsewhere are something else, and so is what other tools leave behind a level.
        expect(await isMadeForTRX(emptyLevel(engine, '..TRXI..'))).toBe(false);
        expect(await isMadeForTRX(emptyLevel(engine, 'TRLE'))).toBe(false);
    });

    it('is none when it cannot be read', async () => {
        expect(await isMadeForTRX(new TextEncoder().encode('\x2d\0\0\0TRXI'))).toBe(false);
    });
});

describe('menu sounds', () => {
    for (const { game, title, sfx } of GAMES) {
        const path = dir === undefined ? null : join(dir, title);
        it.skipIf(path === null || !existsSync(path))(`come out of ${game}'s title level`, async () => {
            const sounds = await readLevelSounds(new Uint8Array(readFileSync(path!)), title);
            const mainSfx = sfx === undefined ? undefined : new Uint8Array(readFileSync(join(dir!, sfx)));
            for (const [name, id] of Object.entries(MENU_SOUND_IDS[game])) {
                const wav = soundWav(sounds, id, mainSfx);
                expect(wav, `${game} ${name}`).not.toBeNull();
                const view = new DataView(wav!.buffer, wav!.byteOffset);
                expect(String.fromCharCode(...wav!.subarray(8, 12))).toBe('WAVE');
                expect(view.getUint16(20, true), `${game} ${name} format`).toBe(1);
                const seconds = (wav!.length - 44) / view.getUint32(28, true);
                expect(seconds, `${game} ${name} length`).toBeGreaterThan(0.03);
                expect(seconds, `${game} ${name} length`).toBeLessThan(4);
            }
        });
    }
});
