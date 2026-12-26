// Fetches a build of TombEngine, and keeps it on the device: always the
// newest the server offers, and offline the newest that is here whole. TRX's
// engine is loaded apart (engine/load.ts), and neither touches the other's files.

import { cachedAddress, refillHttpCache } from '../engine/compiled';
import { loadTenEngineVersions } from '../engine/versions';
import { getTenDb } from '../lib/db';
import { downloadStored, fetchVersion, forgetStored, listStored, type DownloadProgress, type RetryNotice, type StoredDownload } from '../lib/download';
import type { CreateTombEngine } from './types';

const FILES = ['TombEngine.js', 'TombEngine.wasm', 'TombEngine.data'] as const;

const addressOf = (version: string, name: string) => new URL(`/ten-engines/${version}/${name}`, location.href).href;

export interface LoadedTenEngine {
    version: string;
    create: CreateTombEngine;
    /** Hands the engine its WebAssembly, as Emscripten's instantiateWasm asks. */
    instantiate(imports: WebAssembly.Imports): Promise<WebAssembly.WebAssemblyInstantiatedSource>;
    /** The files packed with the engine, such as its shaders. */
    data: ArrayBuffer;
    /** Brings the WebAssembly back into the HTTP cache in the background, if it had let go of it. */
    cacheForNextStart(): void;
}

/** Which of these builds is on the device with all its files. */
export function wholeBuilds(versions: readonly string[], stored: readonly string[]): string[] {
    const here = new Set(stored.map((url) => new URL(url).pathname));
    return versions.filter((version) => FILES.every((name) => here.has(`/ten-engines/${version}/${name}`)));
}

/** The build to play: the newest one, unless it is not here and the server is out of reach. */
async function buildToPlay(): Promise<string> {
    const offered = await loadTenEngineVersions();
    const newest = offered[0];
    if (newest === undefined) throw new Error('The server offers no engine for this game yet.');
    const here = wholeBuilds(offered, await listStored(await getTenDb()));
    if (here.length === 0 || here[0] === newest) return newest;
    return (await fetchVersion(addressOf(newest, FILES[1]))) === null ? here[0]! : newest;
}

/** Runs the engine's script, which leaves its constructor behind. Its threads start from the same address. */
async function runScript(script: Blob): Promise<CreateTombEngine> {
    const element = document.createElement('script');
    element.src = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
    await new Promise<void>((resolve, reject) => {
        element.onload = () => resolve();
        element.onerror = () => reject(new Error('The engine’s script did not run.'));
        document.head.append(element);
    });
    const { TombEngine } = window as { TombEngine?: CreateTombEngine };
    if (TombEngine === undefined) throw new Error('The engine’s script brought no engine.');
    return TombEngine;
}

export interface LoadTenEngineOptions {
    signal: AbortSignal;
    onProgress(progress: DownloadProgress): void;
    onRetry(notice: RetryNotice): void;
}

export async function loadTenEngine({ signal, onProgress, onRetry }: LoadTenEngineOptions): Promise<LoadedTenEngine> {
    const version = await buildToPlay();
    signal.throwIfAborted();
    const received = new Map<string, DownloadProgress>();
    const files = await Promise.all(
        FILES.map((name) =>
            downloadStored(addressOf(version, name), {
                signal,
                onRetry,
                httpCache: name === 'TombEngine.wasm',
                onProgress: (progress) => {
                    received.set(name, progress);
                    const all = [...received.values()];
                    const known = received.size === FILES.length && all.every(({ total }) => total !== null);
                    onProgress({
                        received: all.reduce((sum, file) => sum + file.received, 0),
                        total: known ? all.reduce((sum, file) => sum + file.total!, 0) : null,
                    });
                },
            }),
        ),
    );
    const [script, wasm, data] = files as [StoredDownload, StoredDownload, StoredDownload];
    // Only what the server offers stays, so a build taken back is not played again.
    if (files.every((file) => file.reachable)) void forgetOtherBuilds(version).catch(() => {});

    const cached = await cachedAddress(wasm);
    let refill = cached === null && wasm.reachable ? wasm.url : null;
    console.info(`[engine] TombEngine ${version} starts from ${cached !== null ? 'the HTTP cache' : 'the copy kept here'}`);
    return {
        version,
        create: await runScript(script.blob),
        instantiate: async (imports) => {
            if (cached !== null) {
                try {
                    return await WebAssembly.instantiateStreaming(fetch(cached), imports);
                } catch (error) {
                    // The cache let go of it just now; the copy here is the same.
                    console.warn('[engine] the HTTP cache’s copy did not start:', error);
                }
            }
            return WebAssembly.instantiate(await wasm.blob.arrayBuffer(), imports);
        },
        data: await data.blob.arrayBuffer(),
        cacheForNextStart() {
            if (refill !== null) void refillHttpCache(refill);
            refill = null;
        },
    };
}

async function forgetOtherBuilds(version: string): Promise<void> {
    const kept = [...(await loadTenEngineVersions()), version].map((build) => `/ten-engines/${build}/`);
    await forgetStored(await getTenDb(), (url) => kept.some((path) => new URL(url).pathname.startsWith(path)));
}
