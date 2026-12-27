// Escape in a TombEngine game with a mouse. The engine locks the pointer in a
// level, and a browser keeps the Escape that frees it to itself: the game
// hears nothing, and its menu would take a second press. So a press that only
// freed the pointer is passed on.

/** Long enough for the engine, which looks at the keys once a frame. */
const HELD_MS = 100;

const press = (type: 'keydown' | 'keyup') =>
    window.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

/** Passes Escape on for as long as the game runs. Returns what ends it. */
export function passEscapeOn(): () => void {
    /** Whether the engine itself lets the pointer go, as it does for its menus. */
    let byEngine = false;
    /** Whether the page heard the key after all. */
    let heard = false;
    /** Whether the press the page hears of now is one that was passed on. */
    let passed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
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
        heard = true;
    };
    const onChange = () => {
        const pressed = document.pointerLockElement === null && !byEngine && !heard;
        byEngine = false;
        heard = false;
        // Another window in front frees the pointer too, and there nobody pressed anything.
        if (!pressed || !document.hasFocus()) return;
        passed = true;
        press('keydown');
        clearTimeout(timer);
        timer = setTimeout(() => press('keyup'), HELD_MS);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerlockchange', onChange);
    return () => {
        clearTimeout(timer);
        window.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerlockchange', onChange);
        document.exitPointerLock = release;
    };
}
