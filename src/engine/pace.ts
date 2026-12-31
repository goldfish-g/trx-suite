/** How long a picture waits at most, should the browser stop asking for pictures without the page being hidden. */
const LONGEST_WAIT_MS = 1000;

/**
 * Keeps the engine from drawing more pictures than the screen shows.
 *
 * The engine goes by its own clock, and after each picture sleeps for no time
 * at all. Where a picture takes longer than that clock allows, the next ones
 * queue up in front of the graphics chip, which then works on pictures nobody
 * sees: a TV stick showed 1 of the 36 it drew in a second, and shows 11 when
 * each waits its turn.
 *
 * Every picture the screen takes lets the engine draw one more, and one such
 * turn is kept for later. An engine that keeps up with the screen therefore
 * never waits.
 *
 * Call it before the engine starts; what it returns puts everything back.
 * `shown` hears of every picture the screen takes, and whether the engine
 * waits for it.
 */
export function paceEngine(canvas: HTMLCanvasElement, shown: (waiting: boolean) => void = () => {}): () => void {
    const setTimer = window.setTimeout;
    let drawn = false;
    let turn = true;
    let goOn: (() => void) | null = null;
    let request = 0;

    const release = () => {
        const resume = goOn;
        goOn = null;
        resume?.();
    };
    const onPicture = () => {
        request = requestAnimationFrame(onPicture);
        turn = goOn === null;
        shown(!turn);
        release();
    };
    const onHide = () => {
        if (document.hidden) release();
    };

    // The engine draws into buffers of its own, and into the canvas last.
    const ownGetContext = canvas.getContext;
    canvas.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        const gl = Reflect.apply(ownGetContext, this, args) as WebGL2RenderingContext | null;
        if (gl !== null && 'bindFramebuffer' in gl && !Object.hasOwn(gl, 'bindFramebuffer')) {
            const bind = gl.bindFramebuffer;
            gl.bindFramebuffer = function (target, framebuffer) {
                if (framebuffer === null) drawn = true;
                bind.call(this, target, framebuffer);
            };
        }
        return gl;
    } as typeof canvas.getContext;

    // Nothing else runs between the picture and the engine's sleep, so the first timer after one is the sleep.
    const timer = (...args: Parameters<typeof window.setTimeout>): number => {
        const [handler] = args;
        const sleep = drawn;
        drawn = false;
        if (sleep && !turn && !document.hidden && typeof handler === 'function') {
            const longest = Number(setTimer.call(window, release, LONGEST_WAIT_MS));
            goOn = () => {
                clearTimeout(longest);
                handler();
            };
            return longest;
        }
        if (sleep) turn = false;
        return Number(Reflect.apply(setTimer, window, args));
    };
    window.setTimeout = timer as typeof window.setTimeout;

    request = requestAnimationFrame(onPicture);
    document.addEventListener('visibilitychange', onHide);
    return () => {
        cancelAnimationFrame(request);
        document.removeEventListener('visibilitychange', onHide);
        window.setTimeout = setTimer;
        Reflect.deleteProperty(canvas, 'getContext');
        release();
    };
}
