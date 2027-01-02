// The author's own updates: TRCustoms has a newer file of a level than the one
// the library's copy came from. Nobody asks for it level by level. What the
// Browse section and a level's details load anyway tells it, and the library
// keeps it with the level, so its card says so without a connection too.

import type { CustomLevelFile, CustomLevelSummary } from '../../shared/api.ts';
import { putLevelInfo } from '../gamedata/store';
import type { GameDataRecord, LevelInfoRecord } from '../gamedata/types';
import { useLibrary } from '../library/store';
import { heldHere, isPhone } from './held';

/** The file a level can be updated to, out of those TRCustoms was seen with, or null. */
export function updateOf(record: Pick<GameDataRecord, 'source'> | undefined, ...seen: (CustomLevelFile | null | undefined)[]): CustomLevelFile | null {
    if (record?.source.kind !== 'trcustoms') return null;
    const { version } = record.source;
    return seen.reduce<CustomLevelFile | null>((newest, file) => (file && file.version > (newest?.version ?? version) ? file : newest), null);
}

/** What the library should keep of the levels TRCustoms just told about: those of them it has, where that changes. */
export function toldUpdates(
    levels: readonly Pick<CustomLevelSummary, 'id' | 'file' | 'held' | 'unplayable'>[],
    gamedata: readonly Pick<GameDataRecord, 'id' | 'source'>[],
    levelInfo: Readonly<Record<string, LevelInfoRecord>>,
    phone = false,
): LevelInfoRecord[] {
    // One that cannot be had here is no update: the level's page would offer nothing.
    const files = new Map(levels.map((level) => [level.id, heldHere(level, phone) === undefined ? level.file : null]));
    return gamedata.flatMap((record) => {
        const info = levelInfo[record.id];
        if (info === undefined || record.source.kind !== 'trcustoms' || !files.has(record.source.levelId)) return [];
        // A file its author took back is none any more.
        const update = updateOf(record, files.get(record.source.levelId));
        if (update?.id === info.update?.id) return [];
        const { update: _, ...rest } = info;
        return [update === null ? rest : { ...rest, update }];
    });
}

/** Keeps the updates that levels from TRCustoms tell of with the library's copies of them. */
export function noteUpdates(levels: readonly Pick<CustomLevelSummary, 'id' | 'file' | 'held' | 'unplayable'>[]): void {
    const { gamedata, levelInfo } = useLibrary.getState();
    for (const info of toldUpdates(levels, gamedata, levelInfo, isPhone())) {
        void putLevelInfo(info).catch((error: unknown) => console.warn('[custom] keeping a level’s update failed:', error));
    }
}
