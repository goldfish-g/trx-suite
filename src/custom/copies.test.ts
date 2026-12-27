import { expect, it } from 'vitest';
import type { GameDataRecord } from '../gamedata/types';
import { otherCopy, shownRecord } from './copies';

const level = (id: string, levelId: number) => ({ id, source: { kind: 'trcustoms', levelId } }) as GameDataRecord;

it('shows a level that was removed on its page and downloaded again', () => {
    const others = [level('other', 8), { id: 'files', source: { kind: 'upload' } } as GameDataRecord];
    expect(shownRecord([...others, level('first', 7)], 'first', 7)?.id).toBe('first');
    expect(shownRecord(others, 'first', 7)).toBeUndefined();
    expect(shownRecord([...others, level('again', 7)], 'first', 7)?.id).toBe('again');
    // One from files is not on TRCustoms, and does not come back by itself.
    expect(shownRecord([level('again', 7)], 'files', undefined)).toBeUndefined();
});

it('takes only a copy of the same kind of game for one that can take over the saves', () => {
    const copy = (id: string, engineKind?: 'ten') => ({ ...level(id, 7), mod: 'house-7', status: 'ready', engineKind }) as GameDataRecord;
    const [trx, ten] = [copy('trx'), copy('ten', 'ten')];
    expect(otherCopy([trx, ten], trx)).toBeUndefined();
    expect(otherCopy([trx, ten], ten)).toBeUndefined();
    expect(otherCopy([trx, ten, copy('twin', 'ten')], ten)?.id).toBe('twin');
});
