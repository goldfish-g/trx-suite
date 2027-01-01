import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paced } from './paced';

describe('reports of progress', () => {
    let passed: number[];
    let progress: ReturnType<typeof paced<number>>;
    beforeEach(() => {
        vi.useFakeTimers();
        passed = [];
        progress = paced((value) => passed.push(value));
    });
    afterEach(() => void vi.useRealTimers());

    it('pass on ten times a second at most, the first at once', () => {
        // A piece every 3 ms, for a second.
        for (let at = 0; at < 1000; at += 3) {
            progress.report(at);
            vi.advanceTimersByTime(3);
        }
        expect(passed[0]).toBe(0);
        expect(passed.length).toBeGreaterThan(8);
        expect(passed.length).toBeLessThanOrEqual(11);
    });

    it('pass on the newest by itself when no more come', () => {
        for (const value of [1, 2, 3]) progress.report(value);
        expect(passed).toEqual([1]);
        vi.advanceTimersByTime(100);
        expect(passed).toEqual([1, 3]);
        vi.advanceTimersByTime(1000);
        expect(passed).toEqual([1, 3]);
    });

    it('pass on what waits at once at the end, and nothing after it', () => {
        for (const value of [1, 2, 3]) progress.report(value);
        progress.flush();
        expect(passed).toEqual([1, 3]);
        vi.advanceTimersByTime(1000);
        expect(passed).toEqual([1, 3]);
    });

    it('pass on nothing more once what waits is dropped', () => {
        for (const value of [1, 2, 3]) progress.report(value);
        progress.drop();
        progress.flush();
        vi.advanceTimersByTime(1000);
        expect(passed).toEqual([1]);
    });

    it('all pass on from a slow connection', () => {
        for (const value of [1, 2, 3]) {
            progress.report(value);
            vi.advanceTimersByTime(150);
        }
        expect(passed).toEqual([1, 2, 3]);
    });
});
