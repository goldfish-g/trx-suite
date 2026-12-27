import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { passEscapeOn } from './escape';

class Page extends EventTarget {
    pointerLockElement: object | null = null;
    focused = true;
    hasFocus = () => this.focused;
    exitPointerLock() {
        this.change(null);
    }
    change(element: object | null) {
        this.pointerLockElement = element;
        this.dispatchEvent(new Event('pointerlockchange'));
    }
}
class Key extends Event {
    key: string;
    constructor(type: string, { key }: { key: string }) {
        super(type);
        this.key = key;
    }
}

let page: Page;
let heard: string[];
let end: () => void;

beforeEach(() => {
    vi.useFakeTimers();
    page = new Page();
    heard = [];
    const window = new EventTarget();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', window);
    vi.stubGlobal('KeyboardEvent', Key);
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (event) => heard.push(`${type} ${(event as unknown as Key).key}`));
    end = passEscapeOn();
    page.change({});
});
afterEach(() => {
    end();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('passes on the press that freed the pointer', () => {
    page.change(null);
    expect(heard).toEqual(['keydown Escape']);
    vi.runAllTimers();
    expect(heard).toEqual(['keydown Escape', 'keyup Escape']);
});

it('makes up none when the engine frees the pointer for a menu', () => {
    page.exitPointerLock();
    vi.runAllTimers();
    expect(heard).toEqual([]);
    // And the next press counts again.
    page.change({});
    page.change(null);
    expect(heard).toEqual(['keydown Escape']);
});

it('makes up none when another window comes in front', () => {
    page.focused = false;
    page.change(null);
    vi.runAllTimers();
    expect(heard).toEqual([]);
});

it('ends with the game', () => {
    end();
    page.change(null);
    vi.runAllTimers();
    expect(heard).toEqual([]);
});
