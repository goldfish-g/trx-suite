import { describe, expect, it } from 'vitest';
import { isTenKey } from './tenKeys';

describe('isTenKey', () => {
    it('knows TombEngine’s games, their files and downloads, and its engine', () => {
        for (const key of ['ten-1', 'ten-1/a', 'gamedata:ten-1', 'https://trx.example/ten-engines/2.0.2-69-g0f00260/TombEngine.wasm', 'cache:https://trx.example/ten-engines/2.0.2/TombEngine.js?v=1']) {
            expect(isTenKey(key), key).toBe(true);
        }
    });

    it('leaves TRX everything else', () => {
        for (const key of ['lara', 'gamedata:0b7f', 'https://trx.example/engines/1.13/TRX.wasm', 'cache:https://trx.example/engines/1.13/TRX.wasm?v=ten-engines', 'cache:https://ten-engines.example/engines/1.13/TRX.data']) {
            expect(isTenKey(key), key).toBe(false);
        }
    });
});
