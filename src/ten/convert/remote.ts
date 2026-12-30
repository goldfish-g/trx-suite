// A file on another server, read a piece at a time as a Blob is: for a look into
// an archive of up to two gigabytes that needs a few megabytes of it.

/** Read at once and kept, so that small files side by side in an archive don't each take a request. */
const BLOCK = 512 * 1024;
const BLOCKS_KEPT = 16;

/** The bytes from `from` up to `to` of a file. */
export type ReadRange = (from: number, to: number) => Promise<Uint8Array<ArrayBuffer>>;

/**
 * Asks a web server for pieces of a file. Its address may lead on to another that
 * soon runs out, as TRCustoms' does, so that one is used for a while and asked for again.
 */
export function rangesOf(url: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now): ReadRange {
    const KEEP_MS = 40_000;
    const TRIES = 3;
    let direct: { url: string; since: number } | null = null;
    return async (from, to) => {
        for (let tries = 1; ; tries++) {
            if (direct !== null && now() - direct.since > KEEP_MS) direct = null;
            const known = direct;
            try {
                const response = await fetchFn(known?.url ?? url, { headers: { range: `bytes=${from}-${to - 1}` }, signal: AbortSignal.timeout(60_000) });
                if (response.status !== 206) {
                    await response.body?.cancel();
                    throw new Error(`the storage answered HTTP ${response.status} for a piece of the file`);
                }
                const bytes = new Uint8Array(await response.arrayBuffer());
                if (bytes.length !== to - from) throw new Error(`the storage sent ${bytes.length} bytes for ${to - from}`);
                if (known === null && response.url !== '') direct = { url: response.url, since: now() };
                return bytes;
            } catch (error) {
                direct = null;
                if (tries === TRIES) throw error;
            }
        }
    };
}

/** What the archive reader and the converter use of a Blob, over a file elsewhere. Past `limit` bytes it gives up. */
export function remoteBlob(read: ReadRange, size: number, limit: number): Blob {
    const blocks = new Map<number, Promise<Uint8Array<ArrayBuffer>>>();
    let asked = 0;
    const block = (index: number): Promise<Uint8Array<ArrayBuffer>> => {
        let bytes = blocks.get(index);
        if (bytes === undefined) {
            const from = index * BLOCK;
            const to = Math.min(size, from + BLOCK);
            asked += to - from;
            if (asked > limit) return Promise.reject(new Error(`the file cannot be looked into with ${limit} bytes of it`));
            bytes = read(from, to);
            bytes.catch(() => blocks.delete(index));
        }
        // The one used last goes last.
        blocks.delete(index);
        blocks.set(index, bytes);
        if (blocks.size > BLOCKS_KEPT) blocks.delete(blocks.keys().next().value!);
        return bytes;
    };
    const part = async (from: number, to: number): Promise<Uint8Array<ArrayBuffer>> => {
        const bytes = new Uint8Array(to - from);
        for (let at = from; at < to; ) {
            const index = Math.floor(at / BLOCK);
            const start = index * BLOCK;
            const piece = (await block(index)).subarray(at - start, Math.min(to - start, BLOCK));
            bytes.set(piece, at - from);
            at += piece.length;
        }
        return bytes;
    };

    const view = (start: number, end: number): Blob => {
        const place = (at: number | undefined, otherwise: number) => (at === undefined ? otherwise : Math.max(start, Math.min(end, at < 0 ? end + at : start + at)));
        const bytes = () => part(start, end);
        const blob = {
            size: end - start,
            type: '',
            slice: (from?: number, to?: number) => {
                const first = place(from, start);
                return view(first, Math.max(first, place(to, end)));
            },
            bytes,
            arrayBuffer: async () => (await bytes()).buffer,
            text: async () => new TextDecoder().decode(await bytes()),
            stream: () => {
                let at = start;
                return new ReadableStream<Uint8Array<ArrayBuffer>>(
                    {
                        async pull(controller) {
                            const next = Math.min(end, (Math.floor(at / BLOCK) + 1) * BLOCK);
                            if (next > at) controller.enqueue(await part(at, next));
                            at = next;
                            if (at >= end) controller.close();
                        },
                    },
                    { highWaterMark: 0 },
                );
            },
        };
        return blob as unknown as Blob;
    };
    return view(0, size);
}
