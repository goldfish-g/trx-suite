import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveNews } from '../engine/keeping';
import { runSession } from '../engine/session';
import { runTenSession } from '../ten/session';
import { leaveGame } from './pages';
import { PlayScreen } from './PlayScreen';
import { SAVE_NOTE_MS } from './SaveNote';

// The screen without a page: what it does as it opens runs at once, and nothing is drawn.
vi.mock('react', async (original) => ({
    ...(await original<typeof import('react')>()),
    useEffect: (effect: () => void) => void effect(),
    useRef: () => ({ current: {} }),
    useState: (value: unknown) => [value, () => {}],
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ profileId: 'p1' }), useSearchParams: () => [new URLSearchParams()] }));
vi.mock('../engine/session', () => ({ checkBrowserSupport: () => null, runSession: vi.fn() }));
vi.mock('../gamedata/imports', () => ({ redownloadGameData: vi.fn() }));
vi.mock('../input/controller', () => ({ KEYS: {}, pushLayer: () => () => {} }));
vi.mock('../profiles/store', () => ({ getProfile: async () => profile }));
vi.mock('../ten/session', () => ({ runTenSession: vi.fn(), TenGameStoppedError: class extends Error {} }));
vi.mock('./pages', () => ({ gameHost: () => null, leaveGame: vi.fn(), reloadOutdatedHost: () => false }));

const trx = { id: 'p1', name: 'Lara', mod: 'tr2-gm' };
const ten = { id: 'ten-p1', name: 'Lara', mod: 'custom-t-7', engineKind: 'ten' };
let profile: object = trx;

/** The game is over: at a time, and after news of a save if there was any. */
async function endGame(now: string, news?: SaveNews) {
    vi.useFakeTimers({ now: new Date(now), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // As in a browser, which takes the time to wait as 32 bits. Node does not.
    const wait = setTimeout;
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => wait(run, Math.max(0, ms | 0)));
    const over = async ({ onSaveNews }: { onSaveNews?: (news: SaveNews) => void }) => {
        if (news !== undefined) onSaveNews?.(news);
        return 0;
    };
    vi.mocked(profile === trx ? runSession : runTenSession).mockImplementation(over as never);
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

describe.each([
    ['TRX', trx],
    ['TombEngine', ten],
])('a game of %s that ends', (_, played) => {
    beforeEach(() => {
        profile = played;
    });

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
});
