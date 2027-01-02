import { describe, expect, it } from 'vitest';
import { leaveScriptsAlone } from './own-scripts';

describe('leaveScriptsAlone', () => {
    it('marks every script, before its src', () => {
        expect(leaveScriptsAlone('<script type="module" crossorigin src="/assets/index.js"></script>\n<script>go()</script>')).toBe(
            '<script data-cfasync="false" type="module" crossorigin src="/assets/index.js"></script>\n<script data-cfasync="false">go()</script>',
        );
    });

    it('marks a script once, and nothing else', () => {
        const page = '<noscript>Turn it on.</noscript><script data-cfasync="false" src="/a.js"></script><link rel="icon" href="/favicon.ico" />';
        expect(leaveScriptsAlone(page)).toBe(page);
    });
});
