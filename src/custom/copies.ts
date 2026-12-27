// Which record of the library a level is. A level removed and added again is
// a new record, and until 1.2 the library could get one twice.

import { engineKindOf } from '../../shared/kinds.ts';
import type { GameDataRecord } from '../gamedata/types';

/** The library's copy of a TRCustoms level, the newest when there are several. */
export function installedCopy(gamedata: readonly GameDataRecord[], levelId: number): GameDataRecord | undefined {
    return gamedata.filter((record) => record.source.kind === 'trcustoms' && record.source.levelId === levelId).at(-1);
}

/** The record a page opened from the library shows: that one, or the level again once it was removed and downloaded there. */
export function shownRecord(gamedata: readonly GameDataRecord[], recordId: string, levelId: number | undefined): GameDataRecord | undefined {
    return gamedata.find((record) => record.id === recordId) ?? (levelId === undefined ? undefined : installedCopy(gamedata, levelId));
}

/** Another copy of a level from TRCustoms that can take over its saves, which only the same kind of game can read. */
export function otherCopy(gamedata: readonly GameDataRecord[], record: GameDataRecord): GameDataRecord | undefined {
    if (record.source.kind !== 'trcustoms') return undefined;
    return gamedata.find((other) => other.id !== record.id && engineKindOf(other) === engineKindOf(record) && other.status === 'ready' && other.source.kind === 'trcustoms' && other.mod === record.mod);
}
