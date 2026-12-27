// Profiles belong to a record of the library. Removing an official game takes
// its record and leaves its profiles, and downloaded again it is a new
// record. So the profiles are given to that one, by the name their game has
// on every device, as the cloud does (cloud/sync.ts).

import { isOf } from '../games/kinds';
import type { EngineKind } from '../../shared/kinds.ts';
import { announceLibraryChange, requestCloudSync } from '../lib/changes';
import { getDb, getTenDb } from '../lib/db';

/**
 * Gives every profile whose game is gone from the library to the same game,
 * if it is here again. Only that changes: each profile keeps its own saves,
 * and those made since stay beside them.
 */
export async function reuniteProfiles(): Promise<void> {
    const trx = await reuniteIn('trx');
    const ten = await reuniteIn('ten').catch((error: unknown) => {
        console.warn('[profiles] TombEngine’s games could not be read:', error);
        return false;
    });
    if (!trx && !ten) return;
    announceLibraryChange();
    requestCloudSync();
}

/** The same in the library of one kind of game. Resolves with whether any changed. */
async function reuniteIn(kind: EngineKind): Promise<boolean> {
    const db = await (kind === 'ten' ? getTenDb() : getDb());
    const tx = db.transaction(['gamedata', 'profiles'], 'readwrite');
    const records = await tx.objectStore('gamedata').getAll();
    const here = new Set(records.map((record) => record.id));
    let changed = false;
    for (const profile of await tx.objectStore('profiles').getAll()) {
        if (!isOf(kind, profile) || here.has(profile.gamedataId)) continue;
        // Profiles from before the cloud do not name their game; an official one's is the mod they play.
        const title = profile.title ?? profile.mod;
        const record = records.find((candidate) => candidate.status === 'ready' && candidate.mod === title);
        if (record === undefined) continue;
        await tx.objectStore('profiles').put({ ...profile, gamedataId: record.id, title });
        changed = true;
    }
    await tx.done;
    return changed;
}
