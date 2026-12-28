import { describe, expect, it, vi } from 'vitest';
import type { GameDataRecord } from '../gamedata/types';
import { CONVERTER_VERSION } from './convert';
import { gainsFromConverting } from './converted';

vi.mock('ten-converter/changes', () => ({ gainsFrom: (version?: string, traits?: { documents: boolean }) => version === '1.0.0' && traits?.documents !== false }));

const ten = (convertedWith: string, documents: boolean) => ({ engineKind: 'ten', convertedWith, traits: { levels: [], shaders: false, videos: [], documents } }) as unknown as GameDataRecord;
const trx = (convertedWith: string, convert = true) => ({ convert, convertedWith, status: 'ready', source: { kind: 'upload' } }) as GameDataRecord;

describe('a new conversion', () => {
    it("is offered for TombEngine's games that gain from it, whatever TRX's converter does", () => {
        expect(gainsFromConverting(ten('1.0.0', true))).toBe(true);
        expect(gainsFromConverting(ten('1.0.0', false))).toBe(false);
        expect(gainsFromConverting(ten('1.1.0', true))).toBe(false);
    });

    it("is offered for TRX's levels made with another converter", () => {
        expect(gainsFromConverting(trx('another'))).toBe(true);
        expect(gainsFromConverting(trx(CONVERTER_VERSION))).toBe(false);
        expect(gainsFromConverting(trx('another', false))).toBe(false);
    });
});
