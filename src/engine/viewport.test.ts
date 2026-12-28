import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followViewport } from './viewport';

describe('followViewport', () => {
    let page: EventTarget;
    let viewport: EventTarget;
    /** How often the engine heard of a new size. */
    let heard: number;
    // As the engine's adapter does it, with the engine listening to the window.
    const engine = { syncViewport: () => void page.dispatchEvent(new Event('resize')) };

    beforeEach(() => {
        viewport = new EventTarget();
        page = Object.assign(new EventTarget(), { visualViewport: viewport });
        vi.stubGlobal('window', page);
        heard = 0;
    });
    afterEach(() => vi.unstubAllGlobals());

    const listen = () => page.addEventListener('resize', () => heard++);

    it('leaves a new window size to the engine, which hears it once', () => {
        const sync = vi.spyOn(engine, 'syncViewport');
        followViewport(engine);
        listen();
        page.dispatchEvent(new Event('resize'));
        expect(heard).toBe(1);
        expect(sync).not.toHaveBeenCalled();
    });

    it('passes on a change of the visible part alone, once', () => {
        followViewport(engine);
        listen();
        viewport.dispatchEvent(new Event('resize'));
        expect(heard).toBe(1);
    });

    it('stops with the game', () => {
        const stop = followViewport(engine);
        listen();
        stop();
        viewport.dispatchEvent(new Event('resize'));
        expect(heard).toBe(0);
    });

    it('does without a visual viewport', () => {
        vi.stubGlobal('window', Object.assign(new EventTarget(), { visualViewport: null }));
        expect(() => followViewport(engine)()).not.toThrow();
    });
});
