import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paceEngine } from './pace';

describe('paceEngine', () => {
    let page: EventTarget & { hidden: boolean };
    let canvas: HTMLCanvasElement;
    /** What waits for the screen's next picture. */
    let frames: Map<number, () => void>;
    let bound: unknown[];
    /** Marks in the chip's queue: whether it got there. */
    let marks: { done: boolean; deleted: boolean }[];
    const realTimer = vi.fn((handler: () => void, delay?: number) => setTimeout(handler, delay));

    beforeEach(() => {
        vi.useFakeTimers();
        page = Object.assign(new EventTarget(), { hidden: false });
        frames = new Map();
        bound = [];
        let id = 0;
        marks = [];
        const context = Object.create({
            SIGNALED: 0x9119,
            bindFramebuffer: (_target: number, buffer: unknown) => void bound.push(buffer),
            fenceSync: () => marks[marks.push({ done: false, deleted: false }) - 1],
            getSyncParameter: (mark: { done: boolean }) => (mark.done ? 0x9119 : 0x9118),
            deleteSync: (mark: { deleted: boolean } | null) => void (mark !== null && (mark.deleted = true)),
            flush: () => {},
        }) as object;
        canvas = Object.create({ getContext: () => context }) as HTMLCanvasElement;
        vi.stubGlobal('document', page);
        vi.stubGlobal('window', { setTimeout: realTimer });
        vi.stubGlobal('requestAnimationFrame', (callback: () => void) => (frames.set(++id, callback), id));
        vi.stubGlobal('cancelAnimationFrame', (request: number) => frames.delete(request));
        realTimer.mockClear();
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    const show = () => {
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) callback();
    };
    /** The chip is done with everything it got. */
    const work = () => marks.forEach((mark) => (mark.done = true));
    /** A game on a chip that said once that it is done, and has no turn left. */
    const begin = (shown?: (waiting: boolean) => void) => {
        const stop = paceEngine(canvas, shown);
        draw(() => {});
        draw(() => {});
        work();
        draw(() => {});
        vi.advanceTimersByTime(0);
        return stop;
    };
    /** Draws a picture as the engine does, and sleeps; says when it goes on. */
    const draw = (goOn: () => void) => {
        const gl = canvas.getContext('webgl2')!;
        gl.bindFramebuffer(1, {} as WebGLFramebuffer);
        gl.bindFramebuffer(1, null);
        window.setTimeout(goOn, 0);
    };

    it('lets an engine that keeps up with the screen go on at once, and asks the chip nothing', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        for (let i = 1; i <= 5; i++) {
            draw(goOn);
            vi.advanceTimersByTime(0);
            expect(goOn).toHaveBeenCalledTimes(i);
            show();
        }
        expect(marks).toHaveLength(0);
    });

    it('never holds an engine whose chip keeps up, however few pictures the screen shows', () => {
        const goOn = vi.fn();
        const shown = vi.fn();
        begin(shown);
        for (let i = 1; i <= 30; i++) {
            work();
            draw(goOn);
            vi.advanceTimersByTime(0);
            expect(goOn).toHaveBeenCalledTimes(i);
            if (i % 5 === 0) show();
        }
        expect(shown).toHaveBeenCalledTimes(6);
        expect(shown).not.toHaveBeenCalledWith(true);
    });

    it('holds an engine whose chip is behind until the screen has taken a picture', () => {
        const goOn = vi.fn();
        const shown = vi.fn();
        begin(shown);
        draw(goOn);
        vi.advanceTimersByTime(200);
        expect(goOn).not.toHaveBeenCalled();
        show();
        expect(goOn).toHaveBeenCalledTimes(1);
        expect(shown).toHaveBeenLastCalledWith(true);
        // That turn is used up: the next picture waits as well.
        draw(goOn);
        vi.advanceTimersByTime(200);
        expect(goOn).toHaveBeenCalledTimes(1);
    });

    it('keeps one turn at most', () => {
        const goOn = vi.fn();
        begin();
        for (let i = 0; i < 5; i++) show();
        for (let i = 0; i < 3; i++) draw(goOn);
        vi.advanceTimersByTime(0);
        expect(goOn).toHaveBeenCalledTimes(1);
    });

    it('holds nothing in a browser that never says when the chip is done', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        for (let i = 0; i < 10; i++) draw(goOn);
        vi.advanceTimersByTime(0);
        expect(goOn).toHaveBeenCalledTimes(10);
        // The marks do not pile up.
        expect(marks.filter((mark) => !mark.deleted)).toHaveLength(2);
    });

    it('leaves timers alone that do not follow a picture', () => {
        const other = vi.fn();
        begin();
        draw(() => {});
        window.setTimeout(other, 5);
        window.setTimeout(other, 0);
        vi.advanceTimersByTime(5);
        expect(other).toHaveBeenCalledTimes(2);
    });

    it('does not wait in a hidden page, nor for ever', () => {
        const goOn = vi.fn();
        begin();
        draw(goOn);
        page.hidden = true;
        page.dispatchEvent(new Event('visibilitychange'));
        expect(goOn).toHaveBeenCalledTimes(1);
        draw(goOn);
        vi.advanceTimersByTime(0);
        expect(goOn).toHaveBeenCalledTimes(2);
        page.hidden = false;
        draw(() => {});
        draw(goOn);
        vi.advanceTimersByTime(1000);
        expect(goOn).toHaveBeenCalledTimes(3);
    });

    it('puts everything back when the game ends', () => {
        const goOn = vi.fn();
        const gl = canvas.getContext('webgl2')!;
        const stop = begin();
        draw(goOn);
        stop();
        expect(goOn).toHaveBeenCalledTimes(1);
        expect(window.setTimeout).toBe(realTimer);
        expect(Object.hasOwn(canvas, 'getContext')).toBe(false);
        expect(Object.hasOwn(gl, 'bindFramebuffer')).toBe(false);
        expect(marks.every((mark) => mark.deleted)).toBe(true);
        expect(frames.size).toBe(0);
    });

    it('paces a second game on the same canvas, which gets the same context', () => {
        const goOn = vi.fn();
        begin()();
        begin();
        draw(goOn);
        vi.advanceTimersByTime(200);
        expect(goOn).not.toHaveBeenCalled();
        show();
        expect(goOn).toHaveBeenCalledTimes(1);
    });
});
