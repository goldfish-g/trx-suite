// A page the browser ends while a game is in front, mostly because the device
// ran out of memory, cannot say so any more. So while one is in front its name
// stays behind, and what is left of it at the next start tells the player.
// Away from the front, and as the page goes, the name goes too: swiping the
// browser away or closing it is no fault.

const KEY = 'trx-suite:game-in-front';
/** Held by the page the game plays in, so that another one does not take its game for one that ended. */
const LOCK = 'trx-suite:game-in-front';

function write(name: string | null): void {
    try {
        if (name === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, name);
    } catch {
        // Then nothing is told.
    }
}

/** A game shows, until the returned function is called. */
export function gameInFront(name: string): () => void {
    let release!: () => void;
    const over = new Promise<void>((resolve) => (release = resolve));
    void navigator.locks?.request(LOCK, { mode: 'shared' }, () => over);
    const follow = () => write(document.visibilityState === 'visible' ? name : null);
    const gone = () => write(null);
    document.addEventListener('visibilitychange', follow);
    window.addEventListener('pageshow', follow);
    window.addEventListener('pagehide', gone);
    follow();
    return () => {
        document.removeEventListener('visibilitychange', follow);
        window.removeEventListener('pageshow', follow);
        window.removeEventListener('pagehide', gone);
        gone();
        release();
    };
}

let ended: string | null = null;

/** Looks, once as the app starts, for a game the browser ended with its page. */
export async function lookForEndedGame(): Promise<boolean> {
    let name: string | null = null;
    try {
        name = localStorage.getItem(KEY);
    } catch {
        // Nothing to tell.
    }
    if (name === null) return false;
    const held = (await navigator.locks?.query())?.held ?? [];
    if (held.some((lock) => lock.name === LOCK)) return false;
    write(null);
    ended = name;
    return true;
}

/** The game that ended so, to be told once. */
export function takeEndedGame(): string | null {
    const name = ended;
    ended = null;
    return name;
}
