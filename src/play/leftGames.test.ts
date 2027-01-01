import { afterEach, describe, expect, it, vi } from 'vitest';
import { letFirefoxForgetGame } from './leftGames';

const browsers = {
    Firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0',
    'Firefox on Android': 'Mozilla/5.0 (Android 16; Mobile; rv:153.0) Gecko/153.0 Firefox/153.0',
    'Firefox on an iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/153.0 Mobile/15E148 Safari/605.1.15',
    Chrome: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
    Safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15',
};

describe('letFirefoxForgetGame', () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each(Object.entries(browsers))('%s', (name, userAgent) => {
        const atomics = { wait: () => {}, waitAsync: () => {} };
        vi.stubGlobal('Atomics', atomics);
        vi.stubGlobal('navigator', { userAgent });
        letFirefoxForgetGame();
        expect('waitAsync' in atomics).toBe(!['Firefox', 'Firefox on Android'].includes(name));
        expect('wait' in atomics).toBe(true);
    });
});
