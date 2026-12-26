// What a download that was stopped, or was no archive, leaves behind.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, fakeLibrary, type FakeLibrary } from '../lib/db.fake';

let library: FakeLibrary;
let stores: FakeLibrary['stores'];
vi.mock('../lib/db', () => fakeDb(() => library));
vi.mock('../stats/report', () => ({ reportInstall: () => {} }));

beforeEach(() => {
    vi.resetModules();
    library = fakeLibrary();
    stores = library.stores;
    vi.stubGlobal('IDBKeyRange', { bound: (lower: unknown) => ({ lower }) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const install = async () => {
    const { importGameData } = await import('./imports');
    const source = { kind: 'trcustoms' as const, levelId: 1, fileId: 2, version: 1, url: '/api/trcustoms/files/2' };
    return importGameData({ name: 'A level', mod: 'custom-a-level-1', engine: 1, layout: 'level', source, startLevel: 'a.phd' }, { kind: 'download' });
};
const settled = async () => {
    const { useImports } = await import('./imports');
    await vi.waitFor(() => expect(useImports.getState().progress).toEqual({}));
};
const leftOfDownloads = () => stores.partials!.size + stores.partialParts!.size;

/** A tar archive with one file in it. */
function tar(name: string, data: string): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(2048);
    const write = (text: string, at: number) => bytes.set(new TextEncoder().encode(text), at);
    write(name, 0);
    write(data.length.toString(8).padStart(11, '0'), 124);
    write('0', 156);
    write('ustar', 257);
    write(data, 512);
    return bytes;
}

it('leaves nothing of a download that is stopped', async () => {
    vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => {
        const body = new ReadableStream({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('a piece of it'));
                signal!.addEventListener('abort', () => controller.error(signal!.reason));
            },
        });
        return new Response(body);
    });
    const { id } = await install();
    const { removeGameData, useImports } = await import('./imports');
    await vi.waitFor(() => expect(useImports.getState().progress[id]?.done).toBe(13));
    await removeGameData(id);
    // The download notices the stop on its own time.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stores.gamedata!.size + leftOfDownloads()).toBe(0);
});

it('downloads what was no archive afresh when it is tried again', async () => {
    const answers: BodyInit[] = ['<h1>Come back later</h1>', tar('a.phd', 'a level')];
    vi.stubGlobal('fetch', async () => new Response(answers.shift()));
    const { id } = await install();
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'failed', error: 'This is not a zip, RAR, tar or tar.gz archive.' });
    expect(leftOfDownloads()).toBe(0);
    const { retryImport } = await import('./imports');
    await retryImport(id);
    await settled();
    expect(stores.gamedata!.get(id)).toMatchObject({ status: 'ready', fileCount: 1 });
    expect(answers).toEqual([]);
});
