import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { download } from './download';

/** The storage of a device with room for so many parts of a download, and what it answers after that. */
const storage = { parts: Infinity, refusal: new DOMException('', 'QuotaExceededError') };

vi.mock('./db', () => ({
    getDb: async () => ({
        get: async () => undefined,
        transaction: () => ({
            objectStore: (name: string) => ({
                put: async () => {
                    if (name === 'partialParts' && storage.parts-- <= 0) throw storage.refusal;
                },
                delete: async () => {},
            }),
            done: Promise.resolve(),
        }),
    }),
}));

function bytes(count: number): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = i % 251;
    return out;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('download', () => {
    it('takes a compressed answer whole, though its Content-Length counts the compressed bytes', async () => {
        // As Caddy answers a script: 4317 bytes on disk, 1698 compressed.
        const fetch = vi.fn(async () => new Response(bytes(4317), { headers: { 'Content-Encoding': 'zstd', 'Content-Length': '1698' } }));
        vi.stubGlobal('fetch', fetch);
        const progress: (number | null)[] = [];
        const blob = await download('/engines/1.5.0/trx-adapter.js', { onProgress: ({ total }) => progress.push(total) });
        expect(blob.size).toBe(4317);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(progress.every((total) => total === null)).toBe(true);
    });

    it('still counts on the size it was told, for a compressed answer too', async () => {
        vi.stubGlobal('fetch', async () => new Response(bytes(4317), { headers: { 'Content-Encoding': 'gzip', 'Content-Length': '1698' } }));
        const blob = await download('/engines/1.5.0/trx-adapter.js', { expectedSize: 4317 });
        expect(blob.size).toBe(4317);
    });

    it('resumes an uncompressed answer cut short, from the byte it stopped at', async () => {
        const whole = bytes(10);
        const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
            const range = new Headers(init?.headers).get('Range');
            if (range === null) return new Response(whole.slice(0, 4), { headers: { 'Content-Length': '10' } });
            expect(range).toBe('bytes=4-');
            return new Response(whole.slice(4), { status: 206, headers: { 'Content-Range': 'bytes 4-9/10', 'Content-Length': '6' } });
        });
        vi.stubGlobal('fetch', fetch);
        const blob = await download('/games/tr1.zip', { onRetry: () => {} });
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(new Uint8Array(await blob.arrayBuffer())).toEqual(whole);
    });

    it('reports the last byte, and what arrived before the connection was lost, without a wait', async () => {
        const whole = bytes(1000);
        // In many small pieces, which arrive at once. The first answer breaks off in the middle.
        const pieces = (from: number, to: number) =>
            new ReadableStream<Uint8Array>({
                start(controller) {
                    for (let at = from; at < to; at += 10) controller.enqueue(whole.slice(at, at + 10));
                    controller.close();
                },
            });
        vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
            new Headers(init?.headers).get('Range') === null
                ? new Response(pieces(0, 500), { headers: { 'Content-Length': '1000' } })
                : new Response(pieces(500, 1000), { status: 206, headers: { 'Content-Range': 'bytes 500-999/1000' } }),
        );
        const seen: (number | string)[] = [];
        await download('/games/tr1.zip', { onProgress: ({ received }) => seen.push(received), onRetry: () => seen.push('lost') });
        expect(seen.slice(seen.indexOf('lost') - 1, seen.indexOf('lost') + 1)).toEqual([500, 'lost']);
        expect(seen.at(-1)).toBe(1000);
        expect(seen.length).toBeLessThan(10);
    });
});

describe('a download on a device without room', () => {
    const MB = 1024 * 1024;
    const whole = bytes(20 * MB);
    const streamed = (from: number) =>
        new ReadableStream<Uint8Array>({
            start(controller) {
                for (let at = from; at < whole.length; at += MB) controller.enqueue(whole.slice(at, at + MB));
                controller.close();
            },
        });
    /** As the app's server answers: a range past the end gets the whole file. */
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const from = Number(/\d+/.exec(new Headers(init?.headers).get('Range') ?? '')?.[0] ?? 0);
        if (from === 0 || from >= whole.length) return new Response(streamed(0), { headers: { 'Content-Length': String(whole.length) } });
        return new Response(streamed(from), { status: 206, headers: { 'Content-Range': `bytes ${from}-${whole.length - 1}/${whole.length}` } });
    });
    const options = { resumeKey: 'cache:engine', expectedSize: whole.length };

    beforeEach(() => {
        fetch.mockClear();
        vi.stubGlobal('fetch', fetch);
        vi.stubGlobal('IDBKeyRange', { bound: () => null });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        Object.assign(storage, { parts: 1, refusal: new DOMException('', 'QuotaExceededError') });
    });

    afterEach(() => {
        storage.parts = Infinity;
        vi.restoreAllMocks();
    });

    it('goes on in memory, in one request, for a file to use now', async () => {
        const onRetry = vi.fn();
        const blob = await download('/engines/1.13/TRX.wasm', { ...options, onRetry });
        expect(blob.size).toBe(whole.length);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(onRetry).not.toHaveBeenCalled();
    });

    it('ends for a game, which has to be kept', async () => {
        await expect(download('/games/tr1.zip', { ...options, needsRoom: true })).rejects.toMatchObject({ name: 'QuotaExceededError' });
    });

    it('does not begin again once every byte has arrived, whatever kept the last from being stored', async () => {
        Object.assign(storage, { parts: 2, refusal: new DOMException('Internal error.', 'UnknownError') });
        const blob = await download('/engines/1.13/TRX.wasm', options);
        expect(blob.size).toBe(whole.length);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});
