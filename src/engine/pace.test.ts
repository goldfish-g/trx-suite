import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paceEngine } from './pace';

describe('paceEngine', () => {
    let page: EventTarget & { hidden: boolean };
    let canvas: HTMLCanvasElement;
    /** What waits for the screen's next picture. */
    let frames: Map<number, () => void>;
    let bound: unknown[];
    const realTimer = vi.fn((handler: () => void, delay?: number) => setTimeout(handler, delay));

    beforeEach(() => {
        vi.useFakeTimers();
        page = Object.assign(new EventTarget(), { hidden: false });
        frames = new Map();
        bound = [];
        let id = 0;
        const context = Object.create({ bindFramebuffer: (_target: number, buffer: unknown) => void bound.push(buffer) }) as object;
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
    /** Draws a picture as the engine does, and sleeps; says when it goes on. */
    const draw = (goOn: () => void) => {
        const gl = canvas.getContext('webgl2')!;
        gl.bindFramebuffer(1, {} as WebGLFramebuffer);
        gl.bindFramebuffer(1, null);
        window.setTimeout(goOn, 0);
    };

    it('lets an engine that keeps up with the screen go on at once', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        for (let i = 1; i <= 5; i++) {
            draw(goOn);
            vi.advanceTimersByTime(0);
            expect(goOn).toHaveBeenCalledTimes(i);
            show();
        }
    });

    it('holds an engine that is ahead of the screen until it has taken a picture', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        draw(goOn);
        vi.advanceTimersByTime(0);
        draw(goOn);
        vi.advanceTimersByTime(200);
        expect(goOn).toHaveBeenCalledTimes(1);
        show();
        expect(goOn).toHaveBeenCalledTimes(2);
        // That turn is used up: the next picture waits as well.
        draw(goOn);
        vi.advanceTimersByTime(200);
        expect(goOn).toHaveBeenCalledTimes(2);
    });

    it('keeps one turn at most', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        for (let i = 0; i < 5; i++) show();
        for (let i = 0; i < 3; i++) draw(goOn);
        vi.advanceTimersByTime(0);
        expect(goOn).toHaveBeenCalledTimes(1);
    });

    it('leaves timers alone that do not follow a picture', () => {
        const other = vi.fn();
        paceEngine(canvas);
        draw(() => {});
        window.setTimeout(other, 5);
        window.setTimeout(other, 0);
        vi.advanceTimersByTime(5);
        expect(other).toHaveBeenCalledTimes(2);
    });

    it('does not wait in a hidden page, nor for ever', () => {
        const goOn = vi.fn();
        paceEngine(canvas);
        draw(() => {});
        draw(goOn);
        page.hidden = true;
        page.dispatchEvent(new Event('visibilitychange'));
        expect(goOn).toHaveBeenCalledTimes(1);
        draw(goOn);
        vi.advanceTimersByTime(0);
        expect(goOn).toHaveBeenCalledTimes(2);
        page.hidden = false;
        draw(goOn);
        vi.advanceTimersByTime(1000);
        expect(goOn).toHaveBeenCalledTimes(3);
    });

    it('puts everything back when the game ends', () => {
        const goOn = vi.fn();
        const stop = paceEngine(canvas);
        draw(() => {});
        draw(goOn);
        stop();
        expect(goOn).toHaveBeenCalledTimes(1);
        expect(window.setTimeout).toBe(realTimer);
        expect(Object.hasOwn(canvas, 'getContext')).toBe(false);
        expect(frames.size).toBe(0);
    });
});
