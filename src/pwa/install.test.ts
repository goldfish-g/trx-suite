import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Stands in for the browser's service workers, whose states the tests set.
class Worker extends EventTarget {
    readonly messages: unknown[] = [];
    postMessage(message: unknown): void {
        this.messages.push(message);
    }
}
class Registration extends EventTarget {
    installing: Worker | null = null;
    waiting: Worker | null = null;
    active: Worker | null = null;
    async update(): Promise<void> {}
}
class Container extends EventTarget {
    controller: Worker | null = null;
    readonly registration = new Registration();
    async register(): Promise<Registration> {
        return this.registration;
    }
}

let container: Container;
let page: EventTarget;
beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv('DEV', false);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    container = new Container();
    page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('navigator', { userAgent: '', platform: '', maxTouchPoints: 0, serviceWorker: container });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

async function start() {
    const install = await import('./install');
    install.registerServiceWorker();
    page.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    return install;
}

/** The browser finds a worker, which installs and then waits. */
function found(): Worker {
    const { registration } = container;
    const worker = new Worker();
    registration.installing = worker;
    registration.dispatchEvent(new Event('updatefound'));
    registration.installing = null;
    registration.waiting = worker;
    return worker;
}

it('does not take the first worker for an update, also while Safari lists it as waiting', async () => {
    const { useInstall } = await start();
    const first = found();
    first.dispatchEvent(new Event('statechange'));
    expect(useInstall.getState().updateReady).toBe(false);
    container.controller = first;
    first.dispatchEvent(new Event('statechange'));
    expect(useInstall.getState().updateReady).toBe(false);
});

it('offers an update found while the app is open, on the first visit too', async () => {
    const { useInstall, applyUpdate } = await start();
    const first = found();
    container.controller = first;
    first.dispatchEvent(new Event('statechange'));
    container.registration.waiting = null;
    container.registration.active = first;

    const next = found();
    next.dispatchEvent(new Event('statechange'));
    expect(useInstall.getState().updateReady).toBe(true);
    applyUpdate();
    expect(next.messages).toEqual([{ type: 'skip-waiting' }]);
    expect(first.messages).toEqual([]);
});

it('offers an update that was waiting already', async () => {
    container.controller = new Worker();
    container.registration.active = container.controller;
    container.registration.waiting = new Worker();
    const { useInstall } = await start();
    expect(useInstall.getState().updateReady).toBe(true);
});
