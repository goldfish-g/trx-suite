import { expect, it } from 'vitest';
import { itemStatus, type RingItem } from '../menu/items';
import { gameFor } from './copies';
import type { GameDataRecord } from './types';

const copy = (id: string, createdAt: string, status = 'ready') => ({ id, mod: 'tr2-gm', layout: 'game', status, createdAt }) as GameDataRecord;
const library = [copy('failed', '2026-01', 'failed'), copy('older', '2026-02'), copy('newer', '2026-03')];

it('gives profiles to the copy of a game that the menu shows, in whatever order they come', () => {
    const shown = itemStatus({ game: { mod: 'tr2-gm' } } as RingItem, library, [], {});
    expect(shown).toMatchObject({ kind: 'installed', record: { id: 'older' } });
    expect(gameFor('tr2-gm', library)?.id).toBe('older');
    expect(gameFor('tr2-gm', [...library].reverse())?.id).toBe('older');
});

it('waits for a game that is not here, or not ready', () => {
    expect(gameFor('tr2', library)).toBeUndefined();
    expect(gameFor('tr2-gm', library.slice(0, 1))).toBeUndefined();
});
