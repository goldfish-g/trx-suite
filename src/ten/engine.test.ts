import { describe, expect, it, vi } from 'vitest';
import { wholeBuilds } from './engine';

vi.mock('../lib/db', () => ({}));

describe('wholeBuilds', () => {
    it('counts a build only with all its files here, in the order offered', () => {
        const at = (version: string, ...names: string[]) => names.map((name) => `https://trx.example/ten-engines/${version}/TombEngine.${name}`);
        const stored = [...at('2.0.2-69-gabc', 'js', 'wasm', 'data'), ...at('2.0.2-70-gdef', 'js', 'data'), 'https://trx.example/engines/1.13/TRX.wasm'];
        expect(wholeBuilds(['2.0.2-70-gdef', '2.0.2-69-gabc'], stored)).toEqual(['2.0.2-69-gabc']);
        expect(wholeBuilds(['2.0.2-70-gdef'], stored)).toEqual([]);
    });
});
