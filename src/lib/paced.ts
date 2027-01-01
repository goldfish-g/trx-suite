/** The least time between two reports. */
const PACE_MS = 100;

export interface Paced<T> {
    /** Passes the value on, now or once it is time. A newer one takes its place until then. */
    report(value: T): void;
    /** Passes on at once what still waits. */
    flush(): void;
    /** Forgets what still waits. */
    drop(): void;
}

/**
 * Passes reports of progress on ten times a second at most. Each one draws
 * the page anew, and a fast connection brings hundreds of pieces a second.
 * Whoever reports ends with flush or drop, so that none comes late.
 */
export function paced<T>(pass: (value: T) => void): Paced<T> {
    let passedAt = -Infinity;
    let waiting: { value: T; timer: ReturnType<typeof setTimeout> } | null = null;
    const drop = () => {
        if (waiting !== null) clearTimeout(waiting.timer);
        waiting = null;
    };
    const passOn = (value: T) => {
        drop();
        passedAt = performance.now();
        pass(value);
    };
    const flush = () => {
        if (waiting !== null) passOn(waiting.value);
    };
    return {
        report(value) {
            const wait = passedAt + PACE_MS - performance.now();
            if (wait <= 0) passOn(value);
            else if (waiting !== null) waiting.value = value;
            else waiting = { value, timer: setTimeout(flush, wait) };
        },
        flush,
        drop,
    };
}
