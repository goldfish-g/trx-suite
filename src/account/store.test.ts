import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refreshAccount, useAccount } from './store';

// The store listens to the page as it loads.
const page = vi.hoisted(() => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    return target;
});
const show = (visibilityState: string) => {
    vi.stubGlobal('document', { visibilityState });
    page.dispatchEvent(new Event('visibilitychange'));
};

let up = false;
const server = vi.fn(async (path: string) => {
    if (!up) throw new TypeError('Failed to fetch');
    return Response.json(path === '/api/me' ? { accounts: [] } : { entries: [] });
});
/** How often the server was asked who the player is since the last look. */
const asked = () => {
    const times = server.mock.calls.filter(([path]) => path === '/api/me').length;
    server.mockClear();
    return times;
};
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', server);
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('document', { visibilityState: 'visible' });
    up = false;
    // The network is back, and the server does not answer yet.
    page.dispatchEvent(new Event('online'));
    await pass(0);
    expect(asked()).toBe(1);
    expect(useAccount.getState().online).toBe(false);
});
afterEach(async () => {
    up = true;
    await refreshAccount();
    vi.runAllTimers();
    server.mockClear();
    vi.useRealTimers();
});

it('asks a server that did not answer again by itself, and no more once it did', async () => {
    up = true;
    await pass(14);
    expect(asked()).toBe(0);
    await pass(1);
    expect(asked()).toBe(1);
    expect(useAccount.getState().online).toBe(true);
    await pass(3600);
    expect(asked()).toBe(0);
});

it('asks less and less while the server stays away', async () => {
    await pass(15 + 30 + 60 + 120);
    expect(asked()).toBe(4);
    await pass(3600);
    expect(asked()).toBe(30);
});

it('leaves it while nobody looks or the network is gone, and asks at once when the player is back', async () => {
    show('hidden');
    await pass(3600);
    vi.stubGlobal('navigator', { onLine: false });
    show('visible');
    await pass(3600);
    expect(asked()).toBe(0);
    vi.stubGlobal('navigator', { onLine: true });
    up = true;
    show('visible');
    await pass(0);
    expect(asked()).toBe(1);
    expect(useAccount.getState().online).toBe(true);
});
