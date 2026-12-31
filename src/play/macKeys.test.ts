import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onMac, releaseMacKeys } from './macKeys';

/** Node has no KeyboardEvent; this one is as much of it as the keys need. */
class Key extends Event {
    readonly key: string;
    readonly code: string;
    readonly metaKey: boolean;
    readonly repeat: boolean;
    constructor(type: string, init: KeyboardEventInit = {}) {
        super(type, init);
        this.key = init.key ?? '';
        this.code = init.code ?? '';
        this.metaKey = init.metaKey ?? false;
        this.repeat = init.repeat ?? false;
    }
}

describe('releaseMacKeys', () => {
    let page: EventTarget;
    /** The keys that are down, as the game hears it. */
    let down: Set<string>;
    let stop: () => void;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('KeyboardEvent', Key);
        page = new EventTarget();
        vi.stubGlobal('window', page);
        down = new Set();
        page.addEventListener('keydown', (event) => down.add((event as Key).code));
        page.addEventListener('keyup', (event) => down.delete((event as Key).code));
        // The canvas's events reach the window.
        stop = releaseMacKeys({ dispatchEvent: (event: Event) => page.dispatchEvent(event) } as HTMLElement);
    });
    afterEach(() => {
        stop();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    const send = (type: 'keydown' | 'keyup', code: string, more: KeyboardEventInit = {}) =>
        page.dispatchEvent(new Key(type, { code, key: code.startsWith('Meta') ? 'Meta' : code, ...more }));
    const cmd = { metaKey: true };

    it('lets go of a key pressed with Cmd, whose release a Mac leaves out', () => {
        send('keydown', 'MetaLeft', cmd);
        send('keydown', 'KeyC', cmd);
        expect(down).toEqual(new Set(['MetaLeft', 'KeyC']));
        send('keyup', 'MetaLeft');
        expect(down).toEqual(new Set());
    });

    it('leaves a key alone that was held before Cmd, though it repeats meanwhile', () => {
        send('keydown', 'ArrowUp');
        send('keydown', 'MetaLeft', cmd);
        send('keydown', 'ArrowUp', { ...cmd, repeat: true });
        send('keydown', 'KeyC', cmd);
        send('keyup', 'MetaLeft');
        expect(down).toEqual(new Set(['ArrowUp']));
    });

    it('hears of a key again that is held on after Cmd', () => {
        send('keydown', 'MetaLeft', cmd);
        send('keydown', 'ArrowUp', cmd);
        send('keyup', 'MetaLeft');
        send('keydown', 'ArrowUp', { repeat: true });
        expect(down).toEqual(new Set(['ArrowUp']));
        send('keyup', 'ArrowUp');
        expect(down).toEqual(new Set());
    });

    it('waits for the second Cmd', () => {
        send('keydown', 'MetaLeft', cmd);
        send('keydown', 'MetaRight', cmd);
        send('keydown', 'KeyC', cmd);
        send('keyup', 'MetaLeft', cmd);
        expect(down.has('KeyC')).toBe(true);
        send('keyup', 'MetaRight');
        expect(down).toEqual(new Set());
    });

    it('makes a short press of Caps Lock going on, long enough for a slow picture, and none of it going off', () => {
        send('keydown', 'CapsLock');
        vi.advanceTimersByTime(90);
        expect(down).toEqual(new Set(['CapsLock']));
        vi.advanceTimersByTime(20);
        expect(down).toEqual(new Set());
        send('keyup', 'CapsLock');
        expect(down).toEqual(new Set());
    });

    it('leaves every other key as it is, and all of them once it ended', () => {
        send('keydown', 'KeyW');
        vi.advanceTimersByTime(5000);
        expect(down).toEqual(new Set(['KeyW']));
        send('keyup', 'KeyW');
        stop();
        send('keydown', 'MetaLeft', cmd);
        send('keydown', 'KeyC', cmd);
        send('keyup', 'MetaLeft');
        expect(down).toEqual(new Set(['KeyC']));
    });
});

describe('onMac', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('tells a Mac from an iPad and from everything else', () => {
        const says = (platform: string, maxTouchPoints: number) => {
            vi.stubGlobal('navigator', { platform, maxTouchPoints });
            return onMac();
        };
        expect(says('MacIntel', 0)).toBe(true);
        expect(says('MacIntel', 5)).toBe(false);
        expect(says('Win32', 0)).toBe(false);
        expect(says('Linux x86_64', 0)).toBe(false);
    });
});
