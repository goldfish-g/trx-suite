import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveNews } from '../engine/keeping';
import { runSession } from '../engine/session';
import { leaveGame } from './pages';
import { PlayScreen } from './PlayScreen';
import { SAVE_NOTE_MS, SAVING_AFTER_MS } from './SaveNote';

/** Whether the screen says that it is saving. The other states are no booleans. */
const saving = vi.hoisted(() => ({ said: false }));

// The screen without a page: what it does as it opens runs at once, and nothing is drawn.
vi.mock('react', async (original) => ({
    ...(await original<typeof import('react')>()),
    useEffect: (effect: () => void) => void effect(),
    useRef: () => ({ current: {} }),
    useState: (value: unknown) => [value, (next: unknown) => typeof next === 'boolean' && (saving.said = next)],
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ profileId: 'p1' }), useSearchParams: () => [new URLSearchParams()] }));
vi.mock('../engine/session', () => ({ checkBrowserSupport: () => null, runSession: vi.fn() }));
vi.mock('../gamedata/imports', () => ({ redownloadGameData: vi.fn() }));
vi.mock('../input/controller', () => ({ KEYS: {}, pushLayer: () => () => {} }));
vi.mock('../profiles/store', () => ({ getProfile: async () => ({ id: 'p1', name: 'Lara', mod: 'tr2-gm' }) }));
vi.mock('./pages', () => ({ gameHost: () => null, leaveGame: vi.fn(), reloadOutdatedHost: () => false }));

/** The game is over: at a time, after news of a save if there was any, and its saves take a while. */
async function endGame(now: string, news?: SaveNews, savingMs = 0) {
    vi.useFakeTimers({ now: new Date(now), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // As in a browser, which takes the time to wait as 32 bits. Node does not.
    const wait = setTimeout;
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => wait(run, Math.max(0, ms | 0)));
    vi.mocked(runSession).mockImplementation(async ({ onSaveNews, onSaving }) => {
        if (news !== undefined) onSaveNews?.(news);
        onSaving?.();
        if (savingMs > 0) await new Promise((resolve) => setTimeout(resolve, savingMs));
        return 0;
    });
    PlayScreen();
    await vi.advanceTimersByTimeAsync(1);
}

beforeEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal('document', { title: '' });
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.mocked(leaveGame).mockReset();
});

describe('a game that ends', () => {
    // Minus the present time is days as 32 bits on some of them, and nothing on others.
    const dates = ['2026-12-16T18:00:00Z', '2026-12-27T09:00:00Z', '2027-01-10T14:00:00Z', '2027-01-11T00:00:00Z', '2027-02-10T00:00:00Z', '2030-06-01T12:00:00Z'];

    it.each(dates)('goes back to the menu at once on %s', async (now) => {
        await endGame(now);
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it.each(dates)('leaves the player time to read that a save is not kept on %s', async (now) => {
        await endGame(now, 'full');
        await vi.advanceTimersByTimeAsync(SAVE_NOTE_MS - 100);
        expect(leaveGame).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(100);
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it('goes back at once when the save was kept after all', async () => {
        await endGame('2026-12-27T09:00:00Z', 'kept');
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it('says that it is saving when that takes long, and only then', async () => {
        await endGame('2026-12-27T09:00:00Z', undefined, SAVING_AFTER_MS + 10_000);
        await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS - 2);
        expect(saving.said).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(saving.said).toBe(true);
        expect(leaveGame).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(10_001);
        expect(saving.said).toBe(false);
        expect(leaveGame).toHaveBeenCalledTimes(1);

        await endGame('2026-12-27T09:00:00Z', undefined, SAVING_AFTER_MS - 10);
        await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS * 2);
        expect(saving.said).toBe(false);
        expect(leaveGame).toHaveBeenCalledTimes(2);
    });
});
