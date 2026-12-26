// Keeps the machine code Chrome compiles from an engine's WebAssembly, which
// it only does for a module fetched from an address in its HTTP cache.

import type { StoredDownload } from '../lib/download';

/**
 * Where the engine fetches its WebAssembly from: the address of the version
 * while the browser's HTTP cache holds it, else nowhere (null), for the copy
 * kept in IndexedDB to play instead.
 *
 * Chrome keeps the machine code it compiles from a module, the optimized
 * code of its hottest functions included, but only for one fetched from an
 * http(s) address in its HTTP cache. Compiled afresh, the engine's largest
 * functions take gigabytes to optimize while it starts, enough for a phone
 * or a busy computer to give up the page ("Aw, Snap!"). With the code kept,
 * that happens once per engine version, not on every start.
 *
 * Never from the network, though, even when the server answers: the copy
 * kept here is the same file, and the HTTP cache lets go of files as it
 * fills up. The engine would then download all 32 MB again before it
 * started, which on a slow connection, a plane's Wi-Fi say, held the game
 * on "Starting the engine" for half an hour.
 */
export async function cachedAddress(file: StoredDownload): Promise<string | null> {
    try {
        const response = await fetch(file.url, { cache: 'only-if-cached', mode: 'same-origin' });
        await response.body?.cancel();
        return response.ok ? file.url : null;
    } catch {
        return null;
    }
}

/** How long bringing the WebAssembly back into the HTTP cache may take before a slow connection gives it up. */
const REFILL_MS = 90_000;

/**
 * Brings the version's WebAssembly back into the HTTP cache, for the next
 * start to take its compiled code from there. It runs while the game plays,
 * and stops on a connection too slow to finish in time, to try again on the
 * next start.
 */
export async function refillHttpCache(url: string): Promise<void> {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(REFILL_MS), priority: 'low' });
        const reader = response.body?.getReader();
        if (reader === undefined) return;
        // The cache keeps only a whole answer: read to the end, keeping nothing.
        while (!(await reader.read()).done) {
            // Next part.
        }
    } catch {
        // Next time, then.
    }
}
