import { afterEach, describe, expect, it, vi } from 'vitest';
import { installInput, KEY_LABELS, KEYS, padStyleOf, useInputDevice } from './controller';
import { stepScore } from './spatial';

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });

describe('stepping the focus', () => {
    // A narrow button above a wide row, with another narrow button below the row.
    const play = box(0, 0, 180, 50);
    const row = box(0, 80, 400, 60);
    const newProfile = box(0, 160, 150, 40);

    it('goes down to the wide row right under a narrow button, not past it', () => {
        expect(stepScore(play, row, 'down')!).toBeLessThan(stepScore(play, newProfile, 'down')!);
    });

    it('prefers what lines up over what is merely near', () => {
        const below = box(0, 100, 100, 40);
        const offToTheSide = box(300, 70, 100, 40);
        expect(stepScore(play, below, 'down')!).toBeLessThan(stepScore(play, offToTheSide, 'down')!);
    });

    it('never steps the wrong way', () => {
        expect(stepScore(row, play, 'down')).toBeNull();
        expect(stepScore(play, row, 'up')).toBeNull();
        expect(stepScore(box(200, 0, 50, 50), box(0, 0, 50, 50), 'right')).toBeNull();
    });

    it('does not step sideways from a wide button to one above it', () => {
        const wide = box(0, 100, 300, 44);
        const above = box(200, 40, 60, 40);
        expect(stepScore(wide, above, 'right')).toBeNull();
        expect(stepScore(wide, above, 'up')).not.toBeNull();
    });

    it('walks a row of buttons left and right', () => {
        const a = box(0, 0, 80, 40);
        const b = box(90, 0, 80, 40);
        const c = box(180, 0, 80, 40);
        expect(stepScore(a, b, 'right')!).toBeLessThan(stepScore(a, c, 'right')!);
        expect(stepScore(c, b, 'left')!).toBeLessThan(stepScore(c, a, 'left')!);
    });
});

describe('gamepads', () => {
    it('wear the glyphs of their maker', () => {
        expect(padStyleOf('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
        expect(padStyleOf('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
        expect(padStyleOf('054c-09cc-Wireless Controller')).toBe('playstation');
        expect(padStyleOf('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toBe('nintendo');
        expect(padStyleOf('8BitDo SN30 Pro (Vendor: 2dc8)')).toBe('xbox');
    });
});

describe('keys', () => {
    it('show on every prompt the key that does it', () => {
        for (const [key, action] of Object.entries(KEYS)) {
            if (key.length === 1 && key !== ' ') expect(KEY_LABELS[action].toLowerCase()).toBe(key);
        }
        expect(KEYS.Enter).toBe('confirm');
        expect(KEYS.Escape).toBe('back');
    });
});

describe('the device in hand', () => {
    it('changes once a press is over, so that a button keeps its key symbol and gets its click', () => {
        vi.useFakeTimers();
        const page = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
        vi.stubGlobal('window', page);
        vi.stubGlobal('document', { documentElement: { dataset: {} }, hidden: false, addEventListener: () => {} });
        vi.stubGlobal('navigator', { getGamepads: () => [] });
        vi.stubGlobal('requestAnimationFrame', () => 0);
        useInputDevice.setState({ device: 'keyboard' });
        installInput();
        const press = (type: string) => page.dispatchEvent(Object.assign(new Event(type), { pointerType: 'mouse' }));

        press('pointerdown');
        vi.runAllTimers();
        expect(useInputDevice.getState().device).toBe('keyboard');
        press('pointerup');
        expect(useInputDevice.getState().device).toBe('keyboard');
        vi.runAllTimers();
        expect(useInputDevice.getState().device).toBe('mouse');
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
});

describe('a click on a prompt', () => {
    class FakeElement {
        isContentEditable = false;
        blurred = false;
        inside: string[];
        constructor(...inside: string[]) {
            this.inside = inside;
        }
        closest(selector: string) {
            return selector.split(', ').some((part) => this.inside.includes(part)) ? this : null;
        }
        blur() {
            this.blurred = true;
        }
    }
    class FakeField extends FakeElement {
        type = 'text';
    }
    const PROMPT = 'button[tabindex="-1"]';

    /** Presses the mouse on an element and returns whether that leaves the focus alone. */
    async function pressOn(target: FakeElement, focused: FakeElement = new FakeElement()): Promise<boolean> {
        vi.resetModules();
        const page = new EventTarget();
        vi.stubGlobal('window', page);
        vi.stubGlobal('document', { documentElement: { dataset: {} }, activeElement: focused });
        vi.stubGlobal('navigator', { getGamepads: () => [] });
        for (const name of ['Element', 'HTMLElement']) vi.stubGlobal(name, FakeElement);
        for (const name of ['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement']) vi.stubGlobal(name, FakeField);
        (await import('./controller')).installInput();
        const event = Object.defineProperty(new Event('mousedown', { cancelable: true }), 'target', { value: target });
        page.dispatchEvent(event);
        return event.defaultPrevented;
    }

    afterEach(() => void vi.unstubAllGlobals());

    it('leaves the focus where it was, so that Enter does what the screen says', async () => {
        const level = new FakeElement();
        expect(await pressOn(new FakeElement(PROMPT), level)).toBe(true);
        expect(level.blurred).toBe(false);
    });

    it('leaves other buttons and the prompts of a row alone', async () => {
        expect(await pressOn(new FakeElement())).toBe(false);
        expect(await pressOn(new FakeElement(PROMPT, '[data-scope]'))).toBe(false);
    });

    it('takes the focus from a text field, whose keyboard would stay up on a phone', async () => {
        const field = new FakeField();
        expect(await pressOn(new FakeElement(PROMPT), field)).toBe(true);
        expect(field.blurred).toBe(true);
    });
});
