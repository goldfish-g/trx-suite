// Fetches an engine build. Its files stay in the browser's storage, once per
// version the server reports, so a build downloads once and starts even when
// the network is down.

import { downloadStored, forgetStored, type DownloadProgress, type RetryNotice, type StoredDownload } from '../lib/download';
import { EnginePackage, packageFits } from './package';
import type { CreateTrx } from './types';
import { dataBuildOf, engineAddresses, loadEngineVersions } from './versions';

/** Where earlier versions of the app kept engine builds: Cache Storage, which Safari reads into memory whole. */
const LEGACY_CACHE = 'trx-engines';
const FILES = ['trx-adapter.js', 'trx-engine.js', 'TRX.wasm', 'TRX.data'] as const;

export interface LoadedEngine {
    createTRX: CreateTrx;
    jsUrl: string;
    wasmUrl: string;
    dataUrl: string;
    /** The engine's own files of each game, which the engine gets empty until the session fills them in. */
    package: EnginePackage;
    /**
     * Frees the files the engine only reads while it starts. The script stays,
     * as the engine starts its threads from it.
     */
    releaseStartupFiles(): void;
    /**
     * Brings the WebAssembly back into the HTTP cache, in the background,
     * when the engine started from the copy kept here because the cache had
     * let go of it.
     */
    cacheForNextStart(): void;
}

export interface LoadEngineOptions {
    signal?: AbortSignal;
    onProgress?: (progress: DownloadProgress) => void;
    onRetry?: (notice: RetryNotice) => void;
}

const TYPES: Record<(typeof FILES)[number], string> = {
    'trx-adapter.js': 'text/javascript',
    'trx-engine.js': 'text/javascript',
    'TRX.wasm': 'application/wasm',
    'TRX.data': 'application/octet-stream',
};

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
async function cachedAddress(file: StoredDownload): Promise<string | null> {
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
async function refillHttpCache(url: string): Promise<void> {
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

export async function loadEngine(version: string, options: LoadEngineOptions = {}): Promise<LoadedEngine> {
    const received = new Map<string, DownloadProgress>();
    const reportTotal = () => {
        let done = 0;
        let total: number | null = 0;
        for (const progress of received.values()) {
            done += progress.received;
            total = total === null || progress.total === null ? null : total + progress.total;
        }
        options.onProgress?.({ received: done, total: received.size === FILES.length ? total : null });
    };

    const fetchFile = (name: (typeof FILES)[number], build: string) =>
        downloadStored(`/engines/${build}/${name}`, {
            legacyCache: LEGACY_CACHE,
            signal: options.signal,
            onRetry: options.onRetry,
            onProgress: (progress) => {
                received.set(name, progress);
                reportTotal();
            },
            httpCache: name === 'TRX.wasm',
        });
    // The list of builds also says whose TRX.data this one plays with.
    await loadEngineVersions().catch(() => []);
    const dataBuild = dataBuildOf(version);
    const fetchData = () =>
        fetchFile('TRX.data', dataBuild).catch((error: unknown) => {
            if (dataBuild === version || options.signal?.aborted === true) throw error;
            // Gone from the server, say. The build has its own.
            return fetchFile('TRX.data', version);
        });
    const files = await Promise.all(FILES.map((name) => (name === 'TRX.data' ? fetchData() : fetchFile(name, version))));
    const [adapter, script, wasm] = files as [StoredDownload, StoredDownload, StoredDownload];
    // Never the wrong file, whatever the manifest says: the build's own, then.
    if (dataBuild !== version && !(await packageFits(script.blob, files[3]!.blob))) files[3] = await fetchFile('TRX.data', version);
    const data = files[3]!;
    // Every file is stored anew, so the copies an earlier version of the app kept can go.
    if (files.every((file) => file.reachable) && typeof caches !== 'undefined') await caches.delete(LEGACY_CACHE).catch(() => false);
    // Builds the server no longer offers only take up room, 385 MB each.
    if (files.every((file) => file.reachable)) void forgetOtherEngines(version).catch(() => {});
    const blobUrl = (blob: Blob, name: (typeof FILES)[number]) => URL.createObjectURL(new Blob([blob], { type: TYPES[name] }));
    const enginePackage = await EnginePackage.split(script.blob, data.blob);
    const adapterUrl = blobUrl(adapter.blob, 'trx-adapter.js');
    const jsUrl = blobUrl(enginePackage.script, 'trx-engine.js');
    const dataUrl = blobUrl(enginePackage.data, 'TRX.data');
    const cached = await cachedAddress(wasm);
    const wasmUrl = cached ?? blobUrl(wasm.blob, 'TRX.wasm');
    // Only a version the server still has: offline, or for an older one, there is nothing to fetch.
    let refill = cached === null && wasm.reachable ? wasm.url : null;
    console.info(`[engine] ${version} starts from ${cached !== null ? 'the HTTP cache' : 'the copy kept here'}${refill !== null ? ', and goes back into the HTTP cache once the game plays' : ''}`);
    try {
        const module = (await import(/* @vite-ignore */ adapterUrl)) as { createTRX?: unknown };
        if (typeof module.createTRX !== 'function') {
            throw new Error(`Engine ${version} offers no createTRX.`);
        }
        return {
            createTRX: module.createTRX as CreateTrx,
            jsUrl,
            wasmUrl,
            dataUrl,
            package: enginePackage,
            releaseStartupFiles() {
                if (wasmUrl.startsWith('blob:')) URL.revokeObjectURL(wasmUrl);
                URL.revokeObjectURL(dataUrl);
            },
            cacheForNextStart() {
                if (refill !== null) void refillHttpCache(refill);
                refill = null;
            },
        };
    } finally {
        URL.revokeObjectURL(adapterUrl);
    }
}

/** Forgets the files of every engine build but this one and those the server offers. */
async function forgetOtherEngines(version: string): Promise<void> {
    const offered = await loadEngineVersions();
    const root = new URL('/engines/', location.href).href;
    const keep = [...offered, version].flatMap(engineAddresses);
    await forgetStored((url) => !url.startsWith(root) || keep.some((prefix) => url.startsWith(prefix)));
}
