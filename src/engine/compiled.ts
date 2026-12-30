// Keeps the machine code Chrome compiles from an engine's WebAssembly, which
// it only does for a module fetched from an address in its HTTP cache.

import type { StoredDownload } from '../lib/download';

async function answersFromCache(url: string, method: 'GET' | 'HEAD'): Promise<boolean> {
    try {
        const response = await fetch(url, { method, cache: 'only-if-cached', mode: 'same-origin' });
        await response.body?.cancel();
        return response.ok;
    } catch {
        return false;
    }
}

/**
 * Whether the browser's HTTP cache holds the file at this address. It never
 * downloads the file: a request for what is not cached fails.
 *
 * Except in WebKit on Linux, which asks the server then. It gives itself
 * away by an answer from an address nobody has asked for before.
 */
async function inHttpCache(url: string): Promise<boolean> {
    if (await answersFromCache(`${url}${url.includes('?') ? '&' : '?'}unseen=${Date.now()}`, 'HEAD')) return false;
    return answersFromCache(url, 'GET');
}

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
    return (await inHttpCache(file.url)) ? file.url : null;
}

/** How long bringing the WebAssembly back into the HTTP cache may take before a slow connection gives it up. */
const REFILL_MS = 90_000;

/** A small file the service worker leaves to the browser, as it does the engine's. */
const SMALL_FILE = '/robots.txt';

/** The address of a WebAssembly file too large for this browser's HTTP cache, by the file's name. */
const TOO_LARGE_KEY = 'trx-suite:too-large-to-cache:';

/** Asks for all of a file the way the HTTP cache keeps it, and keeps nothing here. */
async function readThrough(url: string, options?: RequestInit): Promise<void> {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const reader = response.body?.getReader();
    // The cache keeps only a whole answer: read to the end.
    while (reader !== undefined && !(await reader.read()).done) {
        // Next part.
    }
}

/**
 * Brings the version's WebAssembly back into the HTTP cache, for the next
 * start to take its compiled code from there. It runs while the game plays,
 * and stops on a connection too slow to finish in time, to try again on the
 * next start.
 *
 * Safari's cache keeps nothing a page with a service worker asks for, and
 * Safari keeps no compiled code either: there it would only download the
 * file again, all of it, during every game. So a small file goes first, and
 * the large one follows only where the cache keeps that. A cache with little
 * room keeps small files but not this one, which is tried once a version.
 */
export async function refillHttpCache(url: string): Promise<void> {
    const key = TOO_LARGE_KEY + url.split('?')[0]!.split('/').pop();
    try {
        if (localStorage.getItem(key) === url) return;
        await readThrough(SMALL_FILE);
        if (!(await inHttpCache(SMALL_FILE))) return;
        await readThrough(url, { signal: AbortSignal.timeout(REFILL_MS), priority: 'low' });
        if (!(await inHttpCache(url))) localStorage.setItem(key, url);
    } catch {
        // Next time, then.
    }
}
