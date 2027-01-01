// On a Mac, a browser says nothing of a key that comes up while Cmd is held,
// and of Caps Lock it tells only every other half: down as it goes on, up as
// it goes off. To the game such a key stays down for good: Lara runs on, and
// "Customize Controls" waits for it and takes no other key.

/** How long a press of Caps Lock lasts. The engine looks at the keys once a picture, however slow they come. */
const PRESS_MS = 100;

/** Whether the browser says it runs on a Mac. An iPad says so too, but has a touch screen. */
export const onMac = (): boolean => navigator.platform === 'MacIntel' && !(navigator.maxTouchPoints > 1);

/**
 * Lets the game hear the releases a Mac leaves out, for as long as it runs.
 * Returns what ends it.
 *
 * Only keys that went down after Cmd come up with it. One held since before
 * may still be held; and one that is held on repeats, so the game hears of it
 * again.
 */
export function releaseMacKeys(canvas: HTMLElement): () => void {
    /** The keys that went down while Cmd was held, by their place on the keyboard. */
    const withCmd = new Map<string, KeyboardEvent>();
    let capsLock: ReturnType<typeof setTimeout> | undefined;

    const release = ({ key, code, keyCode, location }: KeyboardEvent) =>
        canvas.dispatchEvent(new KeyboardEvent('keyup', { key, code, keyCode, location, bubbles: true, cancelable: true }));
    const isCmd = (event: KeyboardEvent) => event.key === 'Meta';

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.repeat || isCmd(event)) return;
        if (event.code === 'CapsLock') {
            clearTimeout(capsLock);
            capsLock = setTimeout(() => release(event), PRESS_MS);
        } else if (event.metaKey) {
            withCmd.set(event.code, event);
        }
    };
    const onKeyUp = (event: KeyboardEvent) => {
        withCmd.delete(event.code);
        // There are two of them, and the other one may still be held.
        if (!isCmd(event) || event.metaKey) return;
        const keys = [...withCmd.values()];
        withCmd.clear();
        keys.forEach(release);
    };
    // The game lets go of every key itself as the window loses the focus.
    const onBlur = () => withCmd.clear();

    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    window.addEventListener('blur', onBlur);
    return () => {
        clearTimeout(capsLock);
        window.removeEventListener('keydown', onKeyDown, { capture: true });
        window.removeEventListener('keyup', onKeyUp, { capture: true });
        window.removeEventListener('blur', onBlur);
    };
}
