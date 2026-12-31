import { isTrx } from '../games/kinds';
import { announceLibraryChange } from '../lib/changes';
import { dbOf, getDb, getTenDb } from '../lib/db';
import { discardPartial } from '../lib/download';
import type { GameDataFile, GameDataRecord, LevelInfoRecord, TenGameData, TrxGameData } from './types';

/** What a store of TombEngine's library holds. If that one does not open, TRX's games still list. */
export async function ofTen<T>(read: (db: Awaited<ReturnType<typeof getTenDb>>) => Promise<T[]>): Promise<T[]> {
    try {
        return await read(await getTenDb());
    } catch (error) {
        console.warn('[library] TombEngine’s games could not be read:', error);
        return [];
    }
}

/** The games TRX plays, but for any record of another kind (games/kinds.ts). */
export async function listTrxGameData(): Promise<TrxGameData[]> {
    const db = await getDb();
    const all = (await db.getAll('gamedata')).filter(isTrx);
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The games made with TombEngine. */
export async function listTenGameData(): Promise<TenGameData[]> {
    const records = await ofTen((db) => db.getAll('gamedata'));
    return records.filter((record) => record.engineKind === 'ten').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The games in the library, TombEngine's among them. */
export async function listGameData(): Promise<GameDataRecord[]> {
    const [trx, ten] = await Promise.all([listTrxGameData(), listTenGameData()]);
    return [...trx, ...ten].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Whether a record is of the kind its library is for. */
function belongs(record: GameDataRecord): boolean {
    return record.id.startsWith('ten-') === (record.engineKind === 'ten');
}

export async function getGameData(id: string): Promise<GameDataRecord | undefined> {
    const db = await dbOf(id);
    const record = await db.get('gamedata', id);
    return record !== undefined && belongs(record) ? record : undefined;
}

export async function putGameData(record: GameDataRecord): Promise<void> {
    const db = await dbOf(record.id);
    await db.put('gamedata', record);
    announceLibraryChange();
}

/** What may change in a record, whichever kind it is of. */
type GameDataPatch = Partial<Omit<TrxGameData, 'id' | 'engineKind' | 'layout'> & Pick<TenGameData, 'filesIn' | 'documents' | 'traits' | 'installedBytes'>>;

export async function updateGameData(id: string, patch: GameDataPatch): Promise<void> {
    const db = await dbOf(id);
    const record = await db.get('gamedata', id);
    if (record !== undefined && !belongs(record)) return;
    if (record !== undefined) await db.put('gamedata', { ...record, ...patch } as GameDataRecord);
    // Without a record too: the browser may have cleared the site, and the lists still show it.
    announceLibraryChange();
}

/**
 * Stores a file of a game's data: a copy of its bytes, never the Blob as it
 * is. Each file of a stored zip archive is a slice of the downloaded
 * archive, and Safari's IndexedDB keeps a slice as the whole stretch of the
 * download it lies in, which it reads back from the wrong place and at many
 * times the size.
 */
export async function putGameDataFile(file: GameDataFile): Promise<void> {
    const blob = new Blob([await file.blob.arrayBuffer()], { type: file.blob.type });
    const db = await dbOf(file.gamedataId);
    await db.put('files', { ...file, blob });
}

/** A stored file that reads back as other than it was stored (see putGameDataFile). */
export class DamagedGameDataError extends Error {
    readonly gamedataId: string;

    constructor(file: GameDataFile, read: number) {
        super(`${file.path} reads back as ${read} bytes from this browser's storage, not the ${file.blob.size} it holds.`);
        this.name = 'DamagedGameDataError';
        this.gamedataId = file.gamedataId;
    }
}

/**
 * A stored file's bytes, checked against its size: the files an earlier
 * version of the app stored in Safari read back as more than they are.
 */
export async function readGameDataFile(file: GameDataFile): Promise<Uint8Array> {
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    if (bytes.byteLength !== file.blob.size) throw new DamagedGameDataError(file, bytes.byteLength);
    return bytes;
}

export async function listGameDataFiles(gamedataId: string): Promise<GameDataFile[]> {
    const db = await dbOf(gamedataId);
    return db.getAllFromIndex('files', 'byGamedata', gamedataId);
}

/**
 * Deletes a set of game data's files without reading one: Chromium keeps a
 * file this page has read on the device until it tidies up, which can take
 * minutes, and the room is wanted now.
 */
export async function deleteGameDataFiles(gamedataId: string): Promise<void> {
    const db = await dbOf(gamedataId);
    // Every path: text comes before any list in the order of keys.
    await db.delete('files', IDBKeyRange.bound([gamedataId], [gamedataId, []]));
}

/** Everything a game's files may be kept under: a TombEngine game has two places by turns. */
export function filePlaces(id: string): [string, ...string[]] {
    return id.startsWith('ten-') ? [`${id}/a`, `${id}/b`] : [id];
}

/**
 * Frees what is left of TombEngine's games when the page went as one was
 * converted, or removed: files no game plays from, and parts of downloads
 * for games no longer there.
 */
export async function deleteStrayTenFiles(): Promise<void> {
    const db = await getTenDb();
    const places = new Set((await db.getAllKeys('files')).map(([place]) => place));
    // Its engine's downloads are kept there too, and are not a game's.
    const downloads = new Set((await db.getAllKeys('partialParts')).map(([key]) => key).filter((key) => key.startsWith('gamedata:')));
    if (places.size === 0 && downloads.size === 0) return;
    for (const record of await db.getAll('gamedata')) {
        if (record.engineKind === 'ten' && record.filesIn !== undefined) places.delete(record.filesIn);
        downloads.delete(`gamedata:${record.id}`);
    }
    for (const place of places) await deleteGameDataFiles(place);
    for (const key of downloads) await discardPartial(key);
}

export async function deleteGameData(id: string): Promise<void> {
    for (const place of filePlaces(id)) await deleteGameDataFiles(place);
    const db = await dbOf(id);
    await db.delete('gamedata', id);
    await db.delete('levelinfo', id);
    announceLibraryChange();
}

/** The paths of a set of game data's files, without reading the files. */
export async function listGameDataPaths(gamedataId: string): Promise<string[]> {
    const db = await dbOf(gamedataId);
    const keys = await db.getAllKeysFromIndex('files', 'byGamedata', gamedataId);
    return keys.map(([, path]) => path);
}

export async function getGameDataFile(gamedataId: string, path: string): Promise<Blob | undefined> {
    const db = await dbOf(gamedataId);
    return (await db.get('files', [gamedataId, path]))?.blob;
}

/** What TRCustoms said about each custom level in the library. */
export async function listLevelInfo(): Promise<LevelInfoRecord[]> {
    const db = await getDb();
    return [...(await db.getAll('levelinfo')), ...(await ofTen((ten) => ten.getAll('levelinfo')))];
}

export async function putLevelInfo(info: LevelInfoRecord): Promise<void> {
    const db = await dbOf(info.gamedataId);
    await db.put('levelinfo', info);
    announceLibraryChange();
}
