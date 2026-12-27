// What the library does when the browser cannot open it.

import { beforeEach, expect, it, vi } from 'vitest';

let done: string[];
/** What the browser answers, each time it is to open the library. */
let answers: (() => unknown)[];
vi.mock('./mend', () => ({ isChromium: () => true, noteStorageHurt: () => done.push('noted'), storageMendedAtLast: async () => void done.push('waited') }));
vi.mock('./reserve', () => ({ prepareRoomFile: async () => void done.push('prepared') }));
vi.mock('idb', () => ({ openDB: async () => (done.push('opened'), answers.shift()!()) }));

const refuse = (name: string) => () => {
    throw new DOMException('Encountered full disk while opening backing store.', name);
};
const library = { addEventListener() {} };

beforeEach(() => {
    done = [];
    vi.resetModules();
});

it.each(['UnknownError', 'QuotaExceededError'])('waits for room when the device is too full to open it (%s)', async (name) => {
    answers = [refuse(name), () => library];
    const { getDb } = await import('./db');
    expect(await getDb()).toBe(library);
    expect(done).toEqual(['waited', 'opened', 'noted', 'waited', 'opened', 'prepared']);
});

it('leaves any other refusal to whoever asked, and the next use tries again', async () => {
    answers = [refuse('InvalidStateError'), () => library];
    const { getDb } = await import('./db');
    await expect(getDb()).rejects.toThrow();
    expect(await getDb()).toBe(library);
    expect(done).toEqual(['waited', 'opened', 'waited', 'opened', 'prepared']);
});
