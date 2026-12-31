import { describe, expect, it, vi } from 'vitest';
import type { ConvertHooks, GameFile, PackagedFile } from 'ten-converter';
import type { TenProgress } from './protocol';
import { convertInto, type TenConversion } from './run';

const file = (path: string, content: string, read?: () => Promise<Blob>): GameFile => ({ path, size: content.length, read: read ?? (async () => new Blob([content])) });

/** What the converter says of a game besides its files. */
const said = { notes: ['a note'], documents: ['Documents/README.txt'], traits: { levels: ['1.7.0'], shaders: false, videos: [], documents: true } };

/** Runs a conversion whose converter gives these files, and tells what was kept and said. */
function conversion(files: PackagedFile[], overrides: Partial<TenConversion> = {}) {
    const kept = new Map<string, string>();
    const progress: TenProgress[] = [];
    let hooks: ConvertHooks = {};
    const done = convertInto({
        archive: [],
        convertGame: async (_archive, given) => {
            hooks = given;
            return { root: '', files, ...said, needs: { online: false, largestLevel: 0 } };
        },
        store: async (path, blob) => void kept.set(path, await blob.text()),
        turn: async () => {},
        showsVideo: async () => true,
        onProgress: (step) => progress.push(step),
        ...overrides,
    });
    return { done, kept, progress, hooks: () => hooks };
}

describe('convertInto', () => {
    it('keeps every file, and counts by the sizes they had', async () => {
        const { done, kept, progress } = conversion([file('Scripts/Gameflow.lua', 'flow'), file('Data/a.ten', 'level', async () => new Blob(['a larger level']))]);
        expect(await done).toEqual({ sizeBytes: 18, fileCount: 2, ...said });
        expect([...kept]).toEqual([['Scripts/Gameflow.lua', 'flow'], ['Data/a.ten', 'a larger level']]);
        expect(progress).toEqual([{ done: 4, total: 9 }, { done: 9, total: 9 }]);
    });

    it('counts a film as it is encoded anew, and for more than another file of its size', async () => {
        const film = file('FMV/intro.mp4', '0123456789', async () => {
            running.hooks().onVideoProgress!('FMV/intro.mp4', 0.5);
            return new Blob(['short']);
        });
        const running = conversion([file('a.txt', 'ab'), { ...file('FMV/kept.mp4', 'abc'), converted: { action: 'remux' } }, { ...film, converted: { action: 'transcode' } }]);
        await running.done;
        expect(running.progress).toEqual([2, 5, 55, 105].map((done) => ({ done, total: 105 })));
    });

    it('lets the browser try the films', async () => {
        const showsVideo = vi.fn(async (_film: Blob, width: number) => width <= 1920);
        const { done, hooks } = conversion([], { showsVideo });
        await done;
        expect(await hooks().showsVideo!(new Blob(['film']), 1920, 1080)).toBe(true);
        expect(await hooks().showsVideo!(new Blob(['film']), 2560, 1440)).toBe(false);
    });

    it('reads one file at a time, each once it is its turn', async () => {
        const turns: (() => void)[] = [];
        const read = vi.fn(async () => new Blob(['x']));
        const { done } = conversion([file('a', 'x', read), file('b', 'x', read)], { turn: () => new Promise((resolve) => turns.push(resolve)) });
        await vi.waitFor(() => expect(turns).toHaveLength(1));
        expect(read).not.toHaveBeenCalled();
        turns[0]!();
        await vi.waitFor(() => expect(turns).toHaveLength(2));
        expect(read).toHaveBeenCalledTimes(1);
        turns[1]!();
        await done;
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('stops at a file that does not convert, or does not fit', async () => {
        const broken = conversion([file('a', 'x', () => Promise.reject(new Error('no such level')))]);
        await expect(broken.done).rejects.toThrow('no such level');
        const full = conversion([file('a', 'x')], { store: () => Promise.reject(new DOMException('full', 'QuotaExceededError')) });
        await expect(full.done).rejects.toMatchObject({ name: 'QuotaExceededError' });
    });
});
