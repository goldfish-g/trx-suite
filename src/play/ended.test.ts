import { beforeEach, describe, expect, it, vi } from 'vitest';

type Ended = typeof import('./ended');

let kept: Map<string, string>;
let page: EventTarget & { visibilityState: string };
let view: EventTarget;
/** The locks held by any page, by name, as a browser counts them. */
let held: string[];

/** A page of the app: what the module remembers goes with it. */
async function open(): Promise<Ended> {
    vi.resetModules();
    page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    view = new EventTarget();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', view);
    return import('./ended');
}
/** The browser ends the page: nothing in it runs any more, and its locks go. */
const killed = () => (held = []);
const show = (state: 'visible' | 'hidden') => {
    page.visibilityState = state;
    page.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
    kept = new Map();
    held = [];
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
        removeItem: (key: string) => void kept.delete(key),
    });
    vi.stubGlobal('navigator', {
        locks: {
            request: async (name: string, _options: object, task: () => Promise<void>) => {
                held.push(name);
                await task();
                held.splice(held.indexOf(name), 1);
            },
            query: async () => ({ held: held.map((name) => ({ name })) }),
        },
    });
});

describe('a game the browser ended with its page', () => {
    it('is told once, at the next start', async () => {
        (await open()).gameInFront('Fancy That');
        killed();
        const next = await open();
        expect(await next.lookForEndedGame()).toBe(true);
        expect([next.takeEndedGame(), next.takeEndedGame()]).toEqual(['Fancy That', null]);
        expect(await (await open()).lookForEndedGame()).toBe(false);
    });

    it('is not told when the page was away from the front, but is once it came back', async () => {
        (await open()).gameInFront('Fancy That');
        show('hidden');
        expect(kept.size).toBe(0);
        show('visible');
        killed();
        expect(await (await open()).lookForEndedGame()).toBe(true);

        (await open()).gameInFront('Fancy That');
        show('hidden');
        killed();
        expect(await (await open()).lookForEndedGame()).toBe(false);
    });

    it('is not told after the player left the game, or closed or reloaded the page', async () => {
        const stop = (await open()).gameInFront('Fancy That');
        stop();
        show('visible');
        expect(await (await open()).lookForEndedGame()).toBe(false);

        (await open()).gameInFront('Fancy That');
        view.dispatchEvent(new Event('pagehide'));
        expect(await (await open()).lookForEndedGame()).toBe(false);
    });

    it('is not taken for one that still plays in another tab', async () => {
        (await open()).gameInFront('Fancy That');
        const other = await open();
        expect(await other.lookForEndedGame()).toBe(false);
        expect(other.takeEndedGame()).toBeNull();
        expect(kept.size).toBe(1);
    });
});
