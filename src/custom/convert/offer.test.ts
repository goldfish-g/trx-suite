import { describe, expect, it, vi } from 'vitest';
import type { GameDataRecord } from '../../gamedata/types';

vi.mock('.', () => ({ CONVERTER_VERSION: 'this one' }));

import { newConversionOffered, type SameConversions } from './offer';
import table from './same.json';

const same: SameConversions = { to: 'this one', from: { 'the last': [11, 12] } };
const level = (fileId: number, convertedWith: string | undefined, more: Partial<GameDataRecord> = {}) =>
    ({ convert: true, status: 'ready', convertedWith, source: { kind: 'trcustoms', levelId: 1, fileId, version: 1, url: '' }, ...more }) as GameDataRecord;
const offered = (record: GameDataRecord, by = same) => newConversionOffered(record, 'this one', by);

describe('newConversionOffered', () => {
    it('leaves a level alone that comes out the same', () => {
        expect(offered(level(11, 'the last'))).toBe(false);
        expect(offered(level(11, 'this one'))).toBe(false);
    });

    it('offers one that comes out different or was never compared', () => {
        expect(offered(level(13, 'the last'))).toBe(true);
    });

    it('offers one converted by a converter that was not compared', () => {
        expect(offered(level(11, 'an older one'))).toBe(true);
        expect(offered(level(11, undefined))).toBe(true);
    });

    it('offers all of them when the comparison was made for another converter', () => {
        expect(offered(level(11, 'the last'), { ...same, to: 'the one before' })).toBe(true);
    });

    it('offers a file of the player’s own, which no number names', () => {
        expect(offered(level(11, 'the last', { source: { kind: 'upload' } as GameDataRecord['source'] }))).toBe(true);
    });

    it('says nothing for a level that needs no conversion or is not ready', () => {
        expect(offered(level(13, 'the last', { convert: undefined }))).toBe(false);
        expect(offered(level(13, 'the last', { status: 'importing' }))).toBe(false);
    });
});

describe('same.json', () => {
    it('names a file once, in order', () => {
        for (const files of Object.values<number[]>((table as SameConversions).from)) {
            expect(files).toEqual([...new Set(files)].sort((a, b) => a - b));
        }
    });
});
