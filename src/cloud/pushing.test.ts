import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const pushSavesForSession = vi.fn<(profileId: string, mods: readonly string[]) => Promise<boolean>>();
vi.mock('./sync', () => ({ pushSavesForSession }));
const { createPushing } = await import('./pushing');

beforeEach(() => {
    vi.useFakeTimers();
    pushSavesForSession.mockReset().mockResolvedValue(false);
});
afterEach(() => vi.useRealTimers());

const start = () => {
    const onFull = vi.fn();
    return { onFull, pushing: createPushing('lara-0001', () => ['tr2'], { onFull }) };
};

it('sends once the game has been quiet for a moment', async () => {
    const { pushing } = start();
    pushing.soon(true);
    await vi.advanceTimersByTimeAsync(2000);
    pushing.soon(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(pushSavesForSession).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(pushSavesForSession.mock.calls).toEqual([['lara-0001', ['tr2']]]);
});

it('tells of a full cloud after a save by the player, and once', async () => {
    pushSavesForSession.mockResolvedValue(true);
    const { pushing, onFull } = start();
    // What the game writes by itself as it starts.
    pushing.soon(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(onFull).not.toHaveBeenCalled();
    pushing.soon(true);
    pushing.soon(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(onFull).toHaveBeenCalledTimes(1);
    pushing.soon(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(pushSavesForSession).toHaveBeenCalledTimes(3);
    expect(onFull).toHaveBeenCalledTimes(1);
});
