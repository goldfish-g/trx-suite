import { describe, expect, it, vi } from 'vitest';
import { detectCustomLevel } from '../games/detect';
import { inspectPicked } from './actions';

// Only the look into the file is asked for, none of what needs a page.
vi.mock('../account/store', () => ({}));
vi.mock('../cloud/sync', () => ({}));
vi.mock('../gamedata/imports', () => ({}));
vi.mock('../play/pages', () => ({}));

const pick = async (name: string, start: number[] = []) => {
    const bytes = new Uint8Array(600);
    bytes.set(start);
    return (await inspectPicked([new File([bytes], name)], false, detectCustomLevel)).detection;
};

describe('a single file from the device', () => {
    it('is an old level by its name, or asks for the whole game when TombEngine plays it', async () => {
        expect(await pick('LEVEL1.PHD', [0x20])).toMatchObject({ kind: 'level', engine: 1, levels: ['LEVEL1.PHD'] });
        expect(await pick('Castle.ten')).toMatchObject({ kind: 'unknown', reason: expect.stringContaining('Pick the whole game') });
    });

    it('is an archive or nothing under any other name', async () => {
        await expect(pick('Castle.bin')).rejects.toThrow('This is not a zip');
    });
});
