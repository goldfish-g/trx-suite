// Escape in a TombEngine game with a mouse. The engine locks the pointer in a
// level, and a browser keeps the Escape that frees it to itself: the game
// hears nothing, and its menu would take a second press. So a press that only
// freed the pointer is passed on.

/** The engine looks at the keys once a frame, so a press lasts for a few of them, however slow they come. */
const HELD_FRAMES = 3;
const HELD_MS = 100;
const HELD_AT_MOST_MS = 1500;
/** Later than this a key that is held down has long begun to repeat. */
const REPEATS_WITHIN_MS = 1000;

const press = (type: 'keydown' | 'keyup') =>
    window.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

/** Passes Escape on for as long as the game runs, whose frames are counted. Returns what ends it. */
export function passEscapeOn(frames: () => number): () => void {
    /** Whether the engine itself lets the pointer go, as it does for its menus. */
    let byEngine = false;
    /** When the page last heard the key go down, if it is still down. */
    let downAt = -Infinity;
    /** Whether the press the page hears of now is one that was passed on. */
    let passed = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const release = document.exitPointerLock;
    document.exitPointerLock = () => {
        byEngine = document.pointerLockElement !== null;
        release.call(document);
    };
    const onKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !event.isTrusted) return;
        // Held down it repeats, and that the page hears: still the same press.
        if (event.repeat && passed) return event.stopImmediatePropagation();
        passed = false;
        downAt = performance.now();
    };
    const onKeyUp = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && event.isTrusted) downAt = -Infinity;
    };
    const onChange = () => {
        // The Escape that closed a menu, held on, frees the pointer again.
        const still = performance.now() - downAt < REPEATS_WITHIN_MS;
        const pressed = document.pointerLockElement === null && !byEngine && !still;
        byEngine = false;
        // Another window in front frees the pointer too, and there nobody pressed anything.
        if (!pressed || !document.hasFocus()) return;
        passed = true;
        press('keydown');
        clearInterval(timer);
        const from = { frame: frames(), at: performance.now() };
        timer = setInterval(() => {
            const held = performance.now() - from.at;
            if (held < HELD_AT_MOST_MS && (held < HELD_MS || frames() - from.frame < HELD_FRAMES)) return;
            clearInterval(timer);
            press('keyup');
        }, 20);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('pointerlockchange', onChange);
    return () => {
        clearInterval(timer);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('keyup', onKeyUp, true);
        document.removeEventListener('pointerlockchange', onChange);
        document.exitPointerLock = release;
    };
}
