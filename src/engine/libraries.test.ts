import { beforeEach, describe, expect, it, vi } from 'vitest';

const files = new Map<string, string>();

beforeEach(() => {
    vi.resetModules();
    files.clear();
    files.set('/engines/manifest.json', '{"versions":["1.13-41-gf6df97c","1.13-50-g1234567"]}');
    files.set('/ten-engines/manifest.json', '{"versions":["2.0.2-88-ge4aab9f19","2.0.2-93-g03a68ddee"]}');
    vi.stubGlobal('fetch', async (address: string) => new Response(files.get(address) ?? '', { status: files.has(address) ? 200 : 404 }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

const notices = async (ten: boolean) => (await import('./libraries')).libraryNotices(ten);

describe('libraryNotices', () => {
    it('takes the file beside the newest build of each engine', async () => {
        files.set('/engines/1.13-50-g1234567/LIBRARIES.txt', 'TRX and SDL\n');
        files.set('/ten-engines/2.0.2-93-g03a68ddee/LIBRARIES.txt', 'Lua\n\n');
        expect(await notices(true)).toEqual(['TRX and SDL', 'Lua']);
        expect(await notices(false)).toEqual(['TRX and SDL']);
    });

    it('leaves out a build that came without one', async () => {
        files.set('/engines/1.13-41-gf6df97c/LIBRARIES.txt', 'of an older build');
        files.set('/ten-engines/2.0.2-93-g03a68ddee/LIBRARIES.txt', 'Lua');
        expect(await notices(true)).toEqual(['Lua']);
    });
});
