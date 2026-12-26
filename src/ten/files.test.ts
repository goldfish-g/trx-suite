// What the engine gets of a game's files, and when.

import { describe, expect, it, vi } from 'vitest';
import type { GameDataFile } from '../gamedata/types';
import { TenGameFiles } from './files';
import type { EngineFs } from './types';

vi.mock('../lib/db', () => ({}));

const file = (path: string, text: string): GameDataFile => ({ gamedataId: 'ten-1/a', path, blob: new Blob([text]) });

function setUp(files: GameDataFile[], there: Record<string, string> = {}) {
    const disk = new Map(Object.entries(there));
    const fs = {
        mkdirTree: () => {},
        writeFile: (path: string, data: Uint8Array) => void disk.set(path, new TextDecoder().decode(data)),
        stat: (path: string) => {
            if (!disk.has(path)) throw new Error('no such file');
        },
    } as unknown as EngineFs;
    const failed = vi.fn();
    return { disk, failed, files: new TenGameFiles(() => fs, '/games/jade', files, failed) };
}

const GAME = [file('Scripts/Gameflow.lua', 'flow'), file('Data/Peak.ten', 'a level'), file('Audio/wind.ogg', 'wind'), file('FMV/Intro.mp4', 'film')];

describe('TenGameFiles', () => {
    it('puts scripts in place, levels and music empty, and leaves videos out', async () => {
        const { disk, files } = setUp(GAME);
        const progress = vi.fn();
        await files.placeStart(new AbortController().signal, progress);
        expect(Object.fromEntries(disk)).toEqual({ '/games/jade/Scripts/Gameflow.lua': 'flow', '/games/jade/Data/Peak.ten': '', '/games/jade/Audio/wind.ogg': '' });
        expect(progress).toHaveBeenLastCalledWith(4, 4);
    });

    it('gives a level when the engine asks, however the game writes its path, and takes it back', async () => {
        const { disk, files } = setUp(GAME);
        expect(await files.fetch('/games/jade/DATA\\peak.TEN')).toBe(true);
        expect(disk.get('/games/jade/Data/Peak.ten')).toBe('a level');
        files.release('/games/jade/Data/Peak.ten');
        await vi.waitFor(() => expect(disk.get('/games/jade/Data/Peak.ten')).toBe(''));
        // The next visit to the level reads it again.
        await files.fetch('/games/jade/Data/Peak.ten');
        expect(disk.get('/games/jade/Data/Peak.ten')).toBe('a level');
    });

    it('keeps a level asked for again as it is let go', async () => {
        const { disk, files } = setUp(GAME);
        await files.fetch('/games/jade/Data/Peak.ten');
        files.release('/games/jade/Data/Peak.ten');
        await files.fetch('/games/jade/Data/Peak.ten');
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(disk.get('/games/jade/Data/Peak.ten')).toBe('a level');
    });

    it('lets the engine look for files it does not have', () => {
        expect(setUp(GAME).files.fetch('/games/jade/Data/none.ten')).toBe(true);
    });

    it('tells of a level that cannot be read', async () => {
        const broken = file('Data/Peak.ten', 'x');
        broken.blob.arrayBuffer = () => Promise.reject(new Error('gone'));
        const { failed, files } = setUp([broken]);
        expect(await files.fetch('/games/jade/Data/Peak.ten')).toBe(false);
        expect(failed).toHaveBeenCalledOnce();
    });

    it('says where a video plays from, the same each time', () => {
        const { files } = setUp(GAME);
        const url = files.videoUrl('/games/jade/fmv/intro.mp4');
        expect(url).toMatch(/^blob:/);
        expect(files.videoUrl('/games/jade/FMV/Intro.mp4')).toBe(url);
        expect(files.videoUrl('/games/jade/FMV/Outro.mp4')).toBeNull();
        expect(files.videoUrl('/games/jade/Audio/wind.ogg')).toBeNull();
    });

    it('puts saves of the author’s in place, but never over the player’s own', async () => {
        const saves = [file('Save/savegame.0', 'author'), file('Save/savegame.1', 'author')];
        const { disk, files } = setUp(saves, { '/games/jade/Save/savegame.1': 'player' });
        await files.placeStart(new AbortController().signal, () => {});
        expect(disk.get('/games/jade/Save/savegame.0')).toBe('author');
        expect(disk.get('/games/jade/Save/savegame.1')).toBe('player');
    });
});
