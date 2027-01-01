import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitPicture, playerSetSize, type PictureSize } from './size';

describe('fitPicture', () => {
    let page: { devicePixelRatio: number };
    let kept: Map<string, string>;
    const engine = { syncViewport: vi.fn() };

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['performance', 'Date'] });
        vi.spyOn(console, 'info').mockImplementation(() => {});
        kept = new Map();
        page = {} as typeof page;
        Object.defineProperty(page, 'devicePixelRatio', { get: () => 2, configurable: true });
        vi.stubGlobal('window', page);
        vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
        engine.syncViewport.mockClear();
        vi.advanceTimersByTime(5000);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const play = (size: PictureSize, seconds: number, everyMs: number, waiting = true) => {
        for (let t = 0; t < seconds * 1000; t += everyMs) {
            vi.advanceTimersByTime(everyMs);
            size.shown(waiting);
        }
    };

    it('leaves a device that is fast enough alone', () => {
        play(fitPicture(engine, () => false), 60, 33);
        expect(page.devicePixelRatio).toBe(2);
        expect(engine.syncViewport).not.toHaveBeenCalled();
    });

    it('goes down step by step while the graphics chip is too slow, to half the size at most', () => {
        const size = fitPicture(engine, () => false);
        play(size, 3.5, 90);
        expect(page.devicePixelRatio).toBe(1.5);
        play(size, 3.5, 60);
        expect(page.devicePixelRatio).toBe(1);
        play(size, 30, 90);
        expect(page.devicePixelRatio).toBe(1);
        expect(engine.syncViewport).toHaveBeenCalledTimes(2);
    });

    it('stays small when it could go up again, and in the next game', () => {
        const size = fitPicture(engine, () => false);
        play(size, 3.5, 90);
        play(size, 60, 16);
        expect(page.devicePixelRatio).toBe(1.5);
        size.stop();
        expect(page.devicePixelRatio).toBe(2);
        fitPicture(engine, () => false);
        expect(page.devicePixelRatio).toBe(1.5);
    });

    it('tries the next larger size on another day', () => {
        const day = 24 * 3600 * 1000;
        const first = fitPicture(engine, () => false);
        play(first, 7, 90);
        first.stop();
        vi.advanceTimersByTime(day);
        const second = fitPicture(engine, () => false);
        expect(page.devicePixelRatio).toBe(1.5);
        play(second, 3.5, 90);
        expect(page.devicePixelRatio).toBe(1);
        second.stop();
        for (const ratio of [1.5, 2, 2]) {
            vi.advanceTimersByTime(day);
            fitPicture(engine, () => false).stop();
            const again = fitPicture(engine, () => false);
            expect(page.devicePixelRatio).toBe(ratio);
            again.stop();
        }
    });

    it('does nothing where the processor is what is slow', () => {
        play(fitPicture(engine, () => false), 30, 90, false);
        expect(page.devicePixelRatio).toBe(2);
    });

    it('takes neither a hitch nor a pause for a slow device', () => {
        const size = fitPicture(engine, () => false);
        for (let i = 0; i < 10; i++) {
            play(size, 2, 16);
            vi.advanceTimersByTime(900);
            size.shown(true);
            play(size, 1, 16);
            vi.advanceTimersByTime(20_000);
            size.shown(true);
        }
        expect(page.devicePixelRatio).toBe(2);
    });

    it('keeps out of it where the player set a size', () => {
        kept.set('trx-suite:picture-size', JSON.stringify({ size: 0.5, at: Date.now() }));
        play(fitPicture(engine, () => true), 30, 90);
        expect(page.devicePixelRatio).toBe(2);
    });
});

describe('playerSetSize', () => {
    const fs = (text: string | null) => ({ analyzePath: () => ({ exists: text !== null }), readFile: () => new TextEncoder().encode(text ?? '') });

    it('tells a size of the player from the one TRX starts with', () => {
        expect(playerSetSize(fs(null), '')).toBe(false);
        expect(playerSetSize(fs('{ "upscaling_factor": 1, "supersampling_factor": 1 }'), '')).toBe(false);
        expect(playerSetSize(fs('{ "upscaling_factor": 3, "supersampling_factor": 1 }'), '')).toBe(true);
        expect(playerSetSize(fs('{ rendering: { supersampling_factor: 2 } }'), '')).toBe(true);
    });
});
