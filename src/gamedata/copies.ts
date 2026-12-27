import type { GameDataRecord } from './types';

/**
 * The game of the library that profiles for a title belong to. Two tabs can
 * have brought in the same game twice: then it is the oldest, which is the
 * one the menu shows (menu/items.ts).
 */
export function gameFor(title: string, library: readonly GameDataRecord[]): GameDataRecord | undefined {
    const copies = library.filter((record) => record.status === 'ready' && record.mod === title);
    return copies.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
}
