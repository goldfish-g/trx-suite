import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, string>();

beforeEach(() => {
    vi.resetModules();
    files.clear();
    files.set('/engines/manifest.json', '{"versions":["1.13-41-gf6df97c","1.13-50-g1234567"]}');
    files.set('/ten-engines/manifest.json', '{"versions":["2.0.2-88-ge4aab9f19","2.0.2-93-g03a68ddee"]}');
    files.set('/LIBRARIES.txt', 'React\n');
    vi.stubGlobal('fetch', async (address: string) => {
        const type = address.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/json';
        return new Response(files.get(address) ?? '', { status: files.has(address) ? 200 : 404, headers: { 'content-type': type } });
    });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

const notices = async (ten: boolean) => (await import('./libraries')).libraryNotices(ten);

describe('libraryNotices', () => {
    it('takes the page’s file and the one beside the newest build of each engine', async () => {
        files.set('/engines/1.13-50-g1234567/LIBRARIES.txt', 'TRX and SDL\n');
        files.set('/ten-engines/2.0.2-93-g03a68ddee/LIBRARIES.txt', 'Lua\n\n');
        expect(await notices(true)).toEqual(['React', 'TRX and SDL', 'Lua']);
        expect(await notices(false)).toEqual(['React', 'TRX and SDL']);
    });

    it('leaves out a build that came without one', async () => {
        files.set('/engines/1.13-41-gf6df97c/LIBRARIES.txt', 'of an older build');
        files.set('/ten-engines/2.0.2-93-g03a68ddee/LIBRARIES.txt', 'Lua');
        expect(await notices(true)).toEqual(['React', 'Lua']);
    });

    it('does not take the page itself for the file', async () => {
        const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
        vi.stubGlobal('fetch', async (address: string) => (address.endsWith('.txt') ? page() : new Response(files.get(address))));
        expect(await notices(true)).toEqual([]);
    });
});
