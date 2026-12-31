import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureSpace, spaceToInstall } from './space';

/** A browser that says this much is left, and lets this much be stored. */
function browser({ says, grants }: { says?: number; grants?: number }): number[] {
    const asked: number[] = [];
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: says, usage: says === undefined ? undefined : 0 }), persist: async () => false } });
    if (grants !== undefined) {
        class SpaceWorker {
            onmessage: ((event: { data: boolean }) => void) | null = null;
            postMessage(bytes: number) {
                asked.push(bytes);
                queueMicrotask(() => this.onmessage?.({ data: bytes <= grants! }));
            }
            terminate() {}
        }
        vi.stubGlobal('Worker', SpaceWorker);
    }
    return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe('the space a game takes', () => {
    it('is that of its archive and its files, which are more where nobody has counted them', () => {
        expect(spaceToInstall(900e6, 600e6)).toBe(1500e6);
        expect(spaceToInstall(100e6)).toBe(235e6);
    });

    it('is enough when the browser says so and holds to it', async () => {
        const asked = browser({ says: 4e9, grants: 4e9 });
        await ensureSpace(2e9);
        expect(asked).toEqual([2e9]);
    });

    it('is not when the browser says so', async () => {
        const asked = browser({ says: 1e6, grants: 1e6 });
        await expect(ensureSpace(2e6)).rejects.toThrow(/^Not enough space: it needs .+, and this browser has .+ left\.$/);
        expect(asked).toEqual([]);
    });

    it('is not when the browser promises more than it grants, as Chrome does', async () => {
        browser({ says: 10e9, grants: 1e6 });
        await expect(ensureSpace(2e6)).rejects.toThrow(/^Not enough space: it needs [^,]+ free\.$/);
    });

    it('is asked for in a browser that says nothing', async () => {
        browser({ grants: 1e6 });
        await ensureSpace(1e6);
        await expect(ensureSpace(2e6)).rejects.toThrow('Not enough space');
    });

    it('is not asked for when nothing more is needed', async () => {
        const asked = browser({ says: 0, grants: 0 });
        await ensureSpace(0);
        expect(asked).toEqual([]);
    });
});
