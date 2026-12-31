/** How long a picture waits at most, should the browser stop asking for pictures without the page being hidden. */
const LONGEST_WAIT_MS = 1000;

/**
 * Keeps the engine from drawing pictures faster than the graphics chip does.
 *
 * The engine goes by its own clock, and after each picture sleeps for no time
 * at all. Where a picture takes longer than that clock allows, the next ones
 * queue up in front of the graphics chip, which then works on pictures nobody
 * sees: a TV stick showed 1 of the 36 it drew in a second, and shows 11 when
 * each waits its turn.
 *
 * Every picture the screen takes lets the engine draw one more, and one such
 * turn is kept for later. Without a turn the engine waits for the next one, but
 * only while the chip still works on an earlier picture. Where the chip keeps up
 * nothing ever waits, however few pictures the screen shows: a phone that saves
 * its battery shows 30 of the 60.
 *
 * Call it before the engine starts; what it returns puts everything back.
 * `shown` hears of every picture the screen takes, and whether the engine
 * waits for it.
 */
export function paceEngine(canvas: HTMLCanvasElement, shown: (waiting: boolean) => void = () => {}): () => void {
    const setTimer = window.setTimeout;
    let context: WebGL2RenderingContext | null = null;
    let drawn = false;
    let turn = true;
    let goOn: (() => void) | null = null;
    let request = 0;
    /** Done once the chip is done with the last picture that had no turn. */
    let last: WebGLSync | null = null;
    /** The first of them, until it is done. */
    let first: WebGLSync | null = null;
    /** Whether the browser says at all that something is done. Where it does not, nothing waits. */
    let tells = false;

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

    /** Whether the chip still works on an earlier picture. Marks the one just drawn, to ask about it the next time. */
    const isBehind = (gl: WebGL2RenderingContext): boolean => {
        const isDone = (sync: WebGLSync | null) => sync !== null && gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED;
        const mark = () => gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        const behind = last !== null && !isDone(last);
        if (!tells) {
            tells = isDone(first);
            if (tells) gl.deleteSync(first);
            else first ??= mark();
        }
        gl.deleteSync(last);
        last = mark();
        gl.flush();
        return behind && tells;
    };

    // The engine draws into buffers of its own, and into the canvas last.
    const ownGetContext = canvas.getContext;
    canvas.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        const gl = Reflect.apply(ownGetContext, this, args) as WebGL2RenderingContext | null;
        if (gl !== null && 'fenceSync' in gl && context === null) {
            context = gl;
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
        const hadTurn = turn;
        if (sleep) turn = false;
        if (sleep && !hadTurn && !document.hidden && typeof handler === 'function' && context !== null && isBehind(context)) {
            const longest = Number(setTimer.call(window, release, LONGEST_WAIT_MS));
            goOn = () => {
                clearTimeout(longest);
                handler();
            };
            return longest;
        }
        return Number(Reflect.apply(setTimer, window, args));
    };
    window.setTimeout = timer as typeof window.setTimeout;

    request = requestAnimationFrame(onPicture);
    document.addEventListener('visibilitychange', onHide);
    return () => {
        cancelAnimationFrame(request);
        document.removeEventListener('visibilitychange', onHide);
        window.setTimeout = setTimer;
        // The canvas gives the next game the same context again.
        Reflect.deleteProperty(canvas, 'getContext');
        if (context !== null) {
            Reflect.deleteProperty(context, 'bindFramebuffer');
            context.deleteSync(first);
            context.deleteSync(last);
        }
        release();
    };
}
