import type { EngineFs, TrxEngine } from './types';

/** The sizes the game may be drawn at, as parts of the screen's. */
const SIZES = [1, 0.75, 0.5] as const;
const KEY = 'trx-suite:picture-size';

/**
 * With fewer pictures a second than this, over this long, a game is no fun to
 * play. A phone that saves its battery shows 30.
 */
const TOO_FEW = 25;
const WATCHED_MS = 3000;
/** The game stood still, or was out of sight. */
const PAUSE_MS = 1000;
/** After this long the next larger size gets another try: the next day, even a little earlier in it. */
const FADES_MS = 20 * 3600 * 1000;

/** Keeps the size for the next game on this device. */
function remember(step: number): void {
    try {
        localStorage.setItem(KEY, JSON.stringify({ size: SIZES[step], at: Date.now() }));
    } catch {
        // Found out again next time.
    }
}

/** The size this device needed before, or the next larger one when that was not today. */
function remembered(): number {
    try {
        const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { size?: number; at?: number } | null;
        const step = (SIZES as readonly (number | undefined)[]).indexOf(kept?.size);
        if (step <= 0) return 0;
        if (Math.abs(Date.now() - (kept?.at ?? 0)) < FADES_MS) return step;
        remember(step - 1);
        return step - 1;
    } catch {
        return 0;
    }
}

/** Whether the player set in the game how large it is drawn. */
export function playerSetSize(fs: Pick<EngineFs, 'analyzePath' | 'readFile'>, settingsPath: string): boolean {
    if (!fs.analyzePath(settingsPath).exists) return false;
    const text = new TextDecoder().decode(fs.readFile(settingsPath));
    return [...text.matchAll(/\b(?:upscaling|supersampling)_factor"?\s*:\s*(\d+)/g)].some(([, factor]) => factor !== '1');
}

export interface PictureSize {
    /** The screen took a picture; `waiting` says whether the engine had the next one ready. */
    shown(waiting: boolean): void;
    stop(): void;
}

/**
 * Draws the game smaller where the graphics chip is too slow for it. The
 * browser stretches it to the screen. The engine draws as many pixels as the
 * window has, so all it takes is a window that says it has fewer.
 *
 * While a game plays it only gets smaller, one step at a time: a size that
 * comes and goes with every room is worse than a small one. The next game
 * begins with the size that was needed, and another day with the next larger
 * one, as the device may only have been busy.
 */
export function fitPicture(engine: Pick<TrxEngine, 'syncViewport'>, playersOwn: () => boolean): PictureSize {
    const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    let step = playersOwn() ? 0 : remembered();
    let start = 0;
    let last = 0;
    let pictures = 0;
    let waited = 0;

    const apply = () => {
        if (ratio?.get === undefined || ratio.configurable !== true) return;
        const own = ratio.get;
        Object.defineProperty(window, 'devicePixelRatio', { ...ratio, get: () => (own.call(window) as number) * SIZES[step]! });
        engine.syncViewport();
    };
    if (step > 0) apply();

    return {
        shown(waiting) {
            const now = performance.now();
            if (now - last > PAUSE_MS) start = now;
            last = now;
            if (start === now) {
                pictures = waited = 0;
                return;
            }
            pictures++;
            if (waiting) waited++;
            if (now - start < WATCHED_MS) return;
            const slow = (pictures * 1000) / (now - start) < TOO_FEW && waited > pictures * 0.75;
            start = now;
            pictures = waited = 0;
            if (!slow || step === SIZES.length - 1 || playersOwn()) return;
            step++;
            console.info(`[engine] the pictures come too slowly, drawing at ${SIZES[step]} of the screen's size`);
            apply();
            remember(step);
        },
        stop() {
            if (ratio !== undefined) Object.defineProperty(window, 'devicePixelRatio', ratio);
        },
    };
}
