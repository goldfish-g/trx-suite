// What the HTTP cache is asked to keep, in browsers that keep files in it and in those that do not.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredDownload } from '../lib/download';
import { cachedAddress, refillHttpCache } from './compiled';

const WASM = 'https://tombs.example/engines/1.13/TRX.wasm?v=1';
const NEXT = 'https://tombs.example/engines/1.14/TRX.wasm?v=2';
const file = (url: string): StoredDownload => ({ url, reachable: true, blob: new Blob() });

/** The files the server sent whole, for GET requests. */
let sent: string[];
let marks: Map<string, string>;

/**
 * A browser whose cache keeps the files `keeps` says. One that is not honest
 * asks the server for what it has not cached, although it was told not to.
 */
function browser({ keeps, honest = true, cached = [] }: { keeps(url: string): boolean; honest?: boolean; cached?: string[] }) {
    const cache = new Set(cached);
    vi.stubGlobal('fetch', async (url: string, { cache: mode, method = 'GET' }: RequestInit = {}) => {
        if (cache.has(url)) return new Response('file');
        if (mode === 'only-if-cached' && honest) throw new TypeError('Failed to fetch');
        if (method === 'GET') sent.push(url);
        if (method === 'GET' && mode !== 'only-if-cached' && keeps(url)) cache.add(url);
        return new Response(method === 'HEAD' ? null : 'file');
    });
}

const large = () => sent.filter((url) => url.includes('.wasm'));

beforeEach(() => {
    sent = [];
    marks = new Map();
    vi.stubGlobal('localStorage', { getItem: (key: string) => marks.get(key) ?? null, setItem: (key: string, value: string) => marks.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('a browser whose cache keeps the file (Chrome, Firefox)', () => {
    it('starts from the cache without asking the server', async () => {
        browser({ keeps: () => true, cached: [WASM] });
        expect(await cachedAddress(file(WASM))).toBe(WASM);
        expect(sent).toEqual([]);
    });

    it('brings the file back after the cache let it go', async () => {
        browser({ keeps: () => true });
        expect(await cachedAddress(file(WASM))).toBeNull();
        expect(large()).toEqual([]);
        await refillHttpCache(WASM);
        expect(large()).toEqual([WASM]);
        expect(await cachedAddress(file(WASM))).toBe(WASM);
    });
});

describe('a browser whose cache keeps nothing for a page with a service worker (Safari)', () => {
    it('never downloads the file again', async () => {
        browser({ keeps: () => false });
        for (let start = 0; start < 3; start++) {
            expect(await cachedAddress(file(WASM))).toBeNull();
            await refillHttpCache(WASM);
        }
        expect(large()).toEqual([]);
    });

    it('nor where it asks the server for what is not cached (WebKit on Linux)', async () => {
        browser({ keeps: () => false, honest: false });
        for (let start = 0; start < 3; start++) {
            expect(await cachedAddress(file(WASM))).toBeNull();
            await refillHttpCache(WASM);
        }
        expect(large()).toEqual([]);
    });
});

describe('a cache with too little room for the file', () => {
    it('gets it once a version, not on every start', async () => {
        browser({ keeps: (url) => !url.includes('.wasm') });
        for (let start = 0; start < 3; start++) await refillHttpCache(WASM);
        expect(large()).toEqual([WASM]);
        await refillHttpCache(NEXT);
        await refillHttpCache(NEXT);
        expect(large()).toEqual([WASM, NEXT]);
    });

    it('goes on trying after a download that broke off', async () => {
        browser({ keeps: () => true });
        const whole = fetch;
        let broken = true;
        vi.stubGlobal('fetch', (url: string, options?: RequestInit) =>
            broken && url === WASM && options?.cache === undefined ? Promise.reject(new TypeError('Load failed')) : whole(url, options),
        );
        await refillHttpCache(WASM);
        expect(marks.size).toBe(0);
        broken = false;
        await refillHttpCache(WASM);
        expect(large()).toEqual([WASM]);
    });
});
