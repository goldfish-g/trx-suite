// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { rangesOf, remoteBlob } from './remote';

const MB = 2 ** 20;
const file = Uint8Array.from({ length: 3 * MB + 17 }, (_, i) => (i * 7 + (i >> 9)) & 255);

describe('a file on another server', () => {
    it('reads as a Blob does, asking for each block once', async () => {
        const asked: number[] = [];
        const blob = remoteBlob(async (from, to) => (asked.push(from), file.slice(from, to)), file.length, 100 * MB);
        const real = new Blob([file]);
        expect(blob.size).toBe(file.length);
        for (const [from, to] of [[0, 4], [MB - 3, MB + 5], [-22], [5, 5], [2 * MB], [10, 4]]) {
            const [ours, theirs] = [blob.slice(from, to), real.slice(from, to)];
            expect(ours.size).toBe(theirs.size);
            expect(Buffer.from(await ours.arrayBuffer()).equals(Buffer.from(await theirs.arrayBuffer()))).toBe(true);
        }
        const part = blob.slice(100, 2 * MB).slice(50, -7);
        expect(Buffer.from(await new Response(part.stream()).arrayBuffer()).equals(Buffer.from(file.slice(150, 2 * MB - 7)))).toBe(true);
        expect(asked).toHaveLength(new Set(asked).size);
    });

    it('gives up on a file that takes too much of it', async () => {
        const blob = remoteBlob(async (from, to) => file.slice(from, to), file.length, 2 * MB);
        await expect(blob.slice(0, MB).arrayBuffer()).resolves.toBeDefined();
        await expect(blob.arrayBuffer()).rejects.toThrow('cannot be looked into');
    });

    it('goes by the address it is sent on to for a while, and asks for another when that one fails', async () => {
        let now = 0;
        let issued = 0;
        const asked: string[] = [];
        const fetchFn = vi.fn(async (url: string, { headers }: { headers: { range: string } }) => {
            asked.push(url);
            const at = url === 'https://site.test/file' ? `https://storage.test/${++issued}` : url;
            if (at === 'https://storage.test/2' && asked.length > 5) return { status: 403, body: null };
            const [from, to] = headers.range.slice(6).split('-').map(Number) as [number, number];
            return { status: 206, url: at, arrayBuffer: async () => file.slice(from, to + 1).buffer };
        });
        const read = rangesOf('https://site.test/file', fetchFn as unknown as typeof fetch, () => now);
        expect([...(await read(3, 6))]).toEqual([...file.slice(3, 6)]);
        await read(0, 1);
        now = 41_000;
        await read(0, 1);
        await read(0, 1);
        await read(0, 1);
        await read(0, 1);
        const [site, first, second] = ['https://site.test/file', 'https://storage.test/1', 'https://storage.test/2'];
        expect(asked).toEqual([site, first, site, second, second, second, site]);
        fetchFn.mockImplementation(async () => ({ status: 500, body: null }) as never);
        await expect(read(0, 1)).rejects.toThrow('HTTP 500');
    });
});
