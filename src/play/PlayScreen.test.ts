import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveNews } from '../engine/keeping';
import { runSession } from '../engine/session';
import { runTenSession } from '../ten/session';
import { leaveGame } from './pages';
import { PlayScreen } from './PlayScreen';
import { SAVE_NOTE_MS, SAVING_AFTER_MS } from './SaveNote';

/** What the screen says: whether it is saving, its only state that is a boolean, and each news of a save. */
const said = vi.hoisted(() => ({ saving: false, news: [] as unknown[] }));
const hear = vi.hoisted(() => (state: unknown) => {
    if (typeof state === 'boolean') said.saving = state;
    const kind = (state as { kind?: unknown } | null)?.kind;
    if (kind === 'full' || kind === 'lost' || kind === 'kept') said.news.push(kind);
});

// The screen without a page: what it does as it opens runs at once, and nothing is drawn.
vi.mock('react', async (original) => ({
    ...(await original<typeof import('react')>()),
    useEffect: (effect: () => void) => void effect(),
    useRef: () => ({ current: {} }),
    useState: (value: unknown) => [value, hear],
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

/**
 * The game is over: at a time, after news of a save if there was any, and
 * its saves take a while. In the end they are all kept or not, of which
 * there may be news too, by then or earlier.
 */
async function endGame(now: string, news?: SaveNews, savingMs = 0, end: { kept: boolean; news?: SaveNews; newsMs?: number } = { kept: true }) {
    vi.useFakeTimers({ now: new Date(now), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // As in a browser, which takes the time to wait as 32 bits. Node does not.
    const wait = setTimeout;
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => wait(run, Math.max(0, ms | 0)));
    const over = async ({ onSaveNews, onSaving }: { onSaveNews?: (news: SaveNews) => void; onSaving?: (kept: Promise<boolean>) => void }) => {
        if (news !== undefined) onSaveNews?.(news);
        const kept = (async () => {
            if (end.news !== undefined) setTimeout(() => onSaveNews?.(end.news!), end.newsMs ?? savingMs);
            if (savingMs > 0) await new Promise((resolve) => setTimeout(resolve, savingMs));
            return end.kept;
        })();
        onSaving?.(kept);
        await kept;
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
    said.news = [];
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

    it('does not hold the player back for news of the cloud', async () => {
        await endGame('2026-12-27T09:00:00Z', 'cloudFull', 1000, { kept: false });
        await vi.advanceTimersByTimeAsync(1000);
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it('says that it is saving when that takes long, and only then', async () => {
        await endGame('2026-12-27T09:00:00Z', undefined, SAVING_AFTER_MS + 10_000);
        await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS - 2);
        expect(said.saving).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(said.saving).toBe(true);
        expect(leaveGame).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(10_001);
        expect(said.saving).toBe(false);
        expect(leaveGame).toHaveBeenCalledTimes(1);

        await endGame('2026-12-27T09:00:00Z', undefined, SAVING_AFTER_MS - 10);
        await vi.advanceTimersByTimeAsync(SAVING_AFTER_MS * 2);
        expect(said.saving).toBe(false);
        expect(leaveGame).toHaveBeenCalledTimes(2);
    });

    it('says again that a save is not kept when it still is not', async () => {
        await endGame('2026-12-27T09:00:00Z', 'full', 60_000, { kept: false });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(said.news).toEqual(['full', 'full']);
        await vi.advanceTimersByTimeAsync(SAVE_NOTE_MS - 100);
        expect(leaveGame).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(100);
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it('says it again when the last tries went on after the player had read it', async () => {
        await endGame('2026-12-27T09:00:00Z', undefined, 20_000, { kept: false, news: 'lost', newsMs: 3000 });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(said.news).toEqual(['lost', 'lost']);
        expect(leaveGame).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(SAVE_NOTE_MS);
        expect(leaveGame).toHaveBeenCalledTimes(1);
    });

    it.each<[string, SaveNews | undefined, { kept: boolean; news?: SaveNews }, SaveNews[]]>([
        ['the player hears it at the end anyway', 'lost', { kept: false, news: 'full' }, ['lost', 'full']],
        ['the save was kept after all', 'lost', { kept: true, news: 'kept' }, ['lost', 'kept']],
        ['only something else was not written', 'kept', { kept: false }, ['kept']],
        ['there was no word of a save', undefined, { kept: false }, []],
    ])('does not say it again when %s', async (_, news, end, heard) => {
        await endGame('2026-12-27T09:00:00Z', news, 1000, end);
        await vi.advanceTimersByTimeAsync(2000);
        expect(said.news).toEqual(heard);
    });
});
