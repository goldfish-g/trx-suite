import { describe, expect, it, vi } from 'vitest';
import type { CustomLevelDetails, CustomLevelFile, HeldBack } from '../../shared/api.ts';
import type { GameDataRecord, LevelInfoRecord } from '../gamedata/types';

vi.mock('../library/store', () => ({ useLibrary: {} }));
vi.mock('../gamedata/store', () => ({ putLevelInfo: () => Promise.resolve() }));

import { toldUpdates, updateOf } from './update';

const file = (version: number): CustomLevelFile => ({ id: 4000 + version, version, sizeBytes: 1, url: `/files/${4000 + version}` });
const copy = (id: string, levelId: number, version: number): Pick<GameDataRecord, 'id' | 'source'> => ({ id, source: { kind: 'trcustoms', levelId, fileId: 4000 + version, version, url: '' } });
const info = (gamedataId: string, update?: CustomLevelFile): LevelInfoRecord => ({ gamedataId, details: { file: file(1) } as CustomLevelDetails, cover: null, ...(update && { update }) });

describe("the author's update of a level", () => {
    it('is a newer file than the one the copy came from, the newest seen', () => {
        expect(updateOf(copy('a', 3835, 1), file(2))).toEqual(file(2));
        expect(updateOf(copy('a', 3835, 1), file(3), file(2), null, undefined)).toEqual(file(3));
        for (const seen of [[], [null], [file(1)]]) expect(updateOf(copy('a', 3835, 1), ...seen)).toBeNull();
        expect(updateOf(copy('a', 3835, 2), file(2))).toBeNull();
    });

    it('is none for a level from elsewhere', () => {
        expect(updateOf(undefined, file(2))).toBeNull();
        expect(updateOf({ source: { kind: 'upload', name: 'level.zip' } }, file(2))).toBeNull();
    });

    it('is kept with every copy of it in the library, once', () => {
        const library = [copy('a', 3835, 1), copy('b', 3835, 2), copy('c', 3500, 1)];
        const kept = { a: info('a'), b: info('b'), c: info('c') };
        const listed = [{ id: 3835, file: file(2) }, { id: 3500, file: file(1) }, { id: 1, file: file(9) }];
        expect(toldUpdates(listed, library, kept)).toEqual([info('a', file(2))]);
        expect(toldUpdates(listed, library, { ...kept, a: info('a', file(2)) })).toEqual([]);
        // What is not told about stays, and so does a copy nothing is known of.
        expect(toldUpdates([], library, { ...kept, a: info('a', file(2)) })).toEqual([]);
        expect(toldUpdates(listed, library, {})).toEqual([]);
    });

    it('is none where the newer file cannot be had', () => {
        const words = { card: 'Not here', page: 'It needs more.' };
        const kept = { a: info('a') }, library = [copy('a', 3835, 1)];
        const told = (held: HeldBack) => toldUpdates([{ id: 3835, file: file(2), held }], library, kept, false);
        expect(told({ ...words, on: 'all' })).toEqual([]);
        expect(told({ ...words, on: 'phone' })).toEqual([info('a', file(2))]);
        expect(toldUpdates([{ id: 3835, file: file(2), held: { ...words, on: 'phone' } }], library, kept, true)).toEqual([]);
        expect(toldUpdates([{ id: 3835, file: file(2), unplayable: 'No level in it.' }], library, kept)).toEqual([]);
    });

    it('goes when the author took it back, or the copy has it by now', () => {
        for (const [library, told] of [[copy('a', 3835, 1), file(1)], [copy('a', 3835, 1), null], [copy('a', 3835, 2), file(2)]] as const) {
            const [changed] = toldUpdates([{ id: 3835, file: told }], [library], { a: info('a', file(2)) });
            expect(changed).toEqual(info('a'));
            expect(changed).not.toHaveProperty('update');
        }
    });
});
