// What the custom levels screen does: bring levels in from TRCustoms or from
// files, play them, and remove them. Each level gets a package of the
// current TRX from the TRX Level Converter as it comes in.

import type { CustomLevelDetails, CustomLevelFile, CustomLevelSummary } from '../../shared/api.ts';
import type { CloudLevel } from '../../shared/cloud.ts';
import type { EngineKind } from '../../shared/kinds.ts';
import { adoptCloudProfiles, areSavesInCloud, cloudLevelFor, newestCloudSaves, useCloud } from '../cloud/sync';
import { importGameData, importTenGame, redownloadGameData, removeGameData } from '../gamedata/imports';
import { LayoutError, loneLevelPath } from '../gamedata/layout';
import { listGameData, putLevelInfo } from '../gamedata/store';
import type { GameDataRecord } from '../gamedata/types';
import { customMod, type EngineNumber } from '../games/catalog';
import { engineFromHeader, LEVEL_FILE } from '../games/detect';
import { isOf, isTrx } from '../games/kinds';
import type { ArchiveEntry } from '../lib/archive';
import { loadEngineVersions, loadTenEngineVersions } from '../engine/versions';
import { createProfile, createTenProfile, deleteProfile, listProfiles, updateProfile } from '../profiles/store';
import type { ProfileRecord } from '../profiles/types';
import { describeDetection, playProfile, type PickedFiles } from '../menu/actions';
import { fetchLevelDetails } from './api';
import { otherCopy } from './copies';
import { levelNameFromArchive } from './labels';
import { areSavesOf } from './saveMatch';

async function newestEngine(offered: typeof loadEngineVersions): Promise<string> {
    const newest = (await offered())[0];
    if (newest === undefined) throw new Error('The server offers no engine build yet.');
    return newest;
}

/** A directory for a level from TRCustoms: its name, and its id so two levels of one name never meet. */
function trcustomsMod(level: CustomLevelSummary): string {
    return `${customMod(level.name).slice(0, 40)}-${level.id}`;
}

/** Keeps what TRCustoms says about a level, and its cover, with it in the library. */
async function keepLevelInfo(gamedataId: string, level: CustomLevelSummary | CustomLevelDetails): Promise<void> {
    const details = 'description' in level ? level : await fetchLevelDetails(level.id).catch(() => null);
    if (details === null) return;
    let cover: Blob | null = null;
    if (details.cover !== null) {
        cover = await fetch(details.cover)
            .then((response) => (response.ok ? response.blob() : null))
            .catch(() => null);
    }
    await putLevelInfo({ gamedataId, details, cover });
}

/**
 * What to download for a level: as the cloud lists it, for one the player
 * added before, or else its newest archive.
 */
function choose(kind: EngineKind, level: CustomLevelSummary | CustomLevelDetails): { listed: CloudLevel | undefined; file: CustomLevelFile } {
    const listed = cloudLevelFor(kind, level.id);
    const source = listed?.source.kind === 'trcustoms' ? listed.source : null;
    if (source !== null) {
        const known = level.file?.id === source.fileId ? level.file : undefined;
        const sizeBytes = known?.sizeBytes ?? source.sizeBytes ?? 0;
        return { listed, file: { id: source.fileId, version: source.version, sizeBytes, installedBytes: known?.installedBytes, url: trcustomsFileUrl(source.fileId) } };
    }
    if (level.file === null) throw new Error('TRCustoms has no archive for this level.');
    return { listed, file: level.file };
}

/**
 * Downloads a level's newest archive from TRCustoms, to convert and keep. A
 * level the player added before, on this device or another, comes back as
 * the cloud lists it, as the version its saves were made in and in the same
 * place, so its saves find it.
 */
export async function installFromTrcustoms(level: CustomLevelSummary | CustomLevelDetails): Promise<GameDataRecord> {
    if (level.game === null) throw new Error(`This level is for ${level.engineName}, which TRX does not play.`);
    if (level.game === 'ten') return installTenGame(level);
    const { listed, file } = choose('trx', level);
    const record = await importGameData(
        {
            name: listed?.name ?? level.name,
            mod: listed?.mod ?? trcustomsMod(level),
            engine: level.game,
            layout: 'custom',
            convert: true,
            source: { kind: 'trcustoms', levelId: level.id, fileId: file.id, version: file.version, url: file.url },
            sizeBytes: file.sizeBytes,
        },
        { kind: 'download' },
    );
    void keepLevelInfo(record.id, level).catch((error: unknown) => console.warn('[custom] keeping the level’s details failed:', error));
    return record;
}

/** The same for a game made with TombEngine. */
async function installTenGame(level: CustomLevelSummary | CustomLevelDetails): Promise<GameDataRecord> {
    const { listed, file } = choose('ten', level);
    const record = await importTenGame(
        {
            name: listed?.name ?? level.name,
            mod: listed?.mod ?? trcustomsMod(level),
            source: { kind: 'trcustoms', levelId: level.id, fileId: file.id, version: file.version, url: file.url },
            sizeBytes: file.sizeBytes,
            installedBytes: file.installedBytes,
        },
        { kind: 'download' },
    );
    void keepLevelInfo(record.id, level).catch((error: unknown) => console.warn('[custom] keeping the level’s details failed:', error));
    return record;
}

function trcustomsFileUrl(fileId: number): string {
    return `/api/trcustoms/files/${fileId}`;
}

/** Downloads a level the cloud lists, added on another device, back into the library. */
export async function installFromCloud(level: CloudLevel): Promise<GameDataRecord> {
    const { source } = level;
    if (source.kind === 'upload') {
        throw new Error(`It was added from files (${source.name}) on another device. Add the same files here to play it.`);
    }
    if (source.kind === 'trcustoms') {
        const summary: CustomLevelSummary = level.summary ?? {
            id: source.levelId,
            name: level.name,
            game: level.engineKind === 'ten' ? 'ten' : level.engine === 4 ? null : level.engine,
            engineName: level.engineKind === 'ten' ? 'TEN' : `TR${level.engine}`,
            authors: [],
            difficulty: null,
            duration: null,
            rating: null,
            genres: [],
            cover: null,
            releaseDate: '',
            downloads: 0,
            reviews: 0,
            file: null,
        };
        return installFromTrcustoms(summary);
    }
    // No game made with TombEngine is added from an address.
    if (level.engineKind === 'ten') throw new Error('It was added in a way this version does not know.');
    return importGameData(
        {
            name: level.name,
            mod: level.mod,
            engine: level.engine,
            layout: level.layout,
            convert: level.layout === 'custom',
            startLevel: level.startLevel,
            source: { kind: 'link', url: source.url },
        },
        { kind: 'download' },
    );
}

/**
 * Downloads a level again and converts it anew, into the same place in the
 * library, so its saves stay: after a fix to the converter, or, given a
 * newer file of a TRCustoms level, to update it. What TRCustoms says about
 * the level is refreshed too.
 */
export async function redownloadCustomLevel(record: GameDataRecord, file?: CustomLevelFile, details?: CustomLevelDetails): Promise<void> {
    const { source } = record;
    if (source.kind !== 'trcustoms') {
        await redownloadGameData(record.id);
        return;
    }
    const next = file ?? null;
    await redownloadGameData(record.id, {
        source: next === null ? source : { kind: 'trcustoms', levelId: source.levelId, fileId: next.id, version: next.version, url: next.url },
        sizeBytes: next?.sizeBytes ?? 0,
        installedBytes: next?.installedBytes,
    });
    const level = details ?? (await fetchLevelDetails(source.levelId).catch(() => null));
    if (level !== null) void keepLevelInfo(record.id, level).catch(() => {});
}

/** The game level files were made for, from the first one that says. */
async function engineOf(picked: PickedFiles): Promise<EngineNumber> {
    for (const entry of picked.entries) {
        if (!/\.(phd|tub|tr2|tr4)$/i.test(entry.path)) continue;
        const head = new Uint8Array(await (await entry.read()).slice(0, 4).arrayBuffer());
        const engine = engineFromHeader(head);
        if (engine !== undefined) return engine;
    }
    return 1;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

/** What a level from files is called. */
function nameOfPicked({ name, detection }: PickedFiles, level?: string): string {
    if (detection.kind === 'custom') return detection.name;
    if (detection.kind === 'level') return baseName(level ?? detection.levels[0]!).replace(/\.[^.]+$/, '');
    return levelNameFromArchive(name);
}


/** The files a lone level file is converted with: what lies beside it, and of the other levels only the title's. */
function filesWith(file: string, entries: readonly ArchiveEntry[]): ArchiveEntry[] {
    return entries.filter(({ path }) => baseName(path) === baseName(file) || /^title\.[^.]+$/.test(baseName(path)) || !LEVEL_FILE.test(path));
}

/**
 * A directory for a level from files, by its name. A lone level file as it
 * is, one that was converted (`file`) and a whole game of one name are three
 * levels, whose saves do not fit each other, so they never share it. Neither
 * does one known not to be a level the cloud keeps (`not`). Games made with
 * TombEngine have places of their own.
 */
async function filesMod(name: string, layout: 'custom' | 'level', file?: string, not?: CloudLevel): Promise<string> {
    const others = [...(await listGameData()), ...(useCloud.getState().index?.levels ?? [])].filter(isTrx);
    const isAnother = (other: { layout: string; startLevel?: string }) =>
        other.layout !== layout || baseName(other.startLevel ?? '') !== baseName(file ?? '');
    const mod = customMod(name);
    let free = mod;
    for (let n = 2; free === not?.mod || others.some((other) => other.mod === free && isAnother(other)); n++) free = `${mod}-${n}`;
    return free;
}

/**
 * What files picked for a level that only the cloud has are to it:
 * - same: that level. Its saves were made in this very level file, or it has
 *   none and these are the files it was added from, by their name.
 * - name: the level of that name, which is all there is to go by.
 * - other: a level of their own, which gets none of its saves.
 */
export type CloudMatch = 'same' | 'name' | 'other';

/**
 * Tells what picked files are to a level that only the cloud has. The saves
 * of a lone level file say which it was, converted or not. Its name does not:
 * many builders kept the original's, and until 1.2.1 whole archives were
 * taken for lone level files that are converted now, under a name of their
 * own.
 *
 * A game made with TombEngine and a level for TRX are never the same level,
 * whatever their names. TombEngine's go by their name.
 */
export async function matchCloudLevel(picked: PickedFiles, cloud: CloudLevel): Promise<CloudMatch> {
    const { detection, entries } = picked;
    if (!isOf(detection.kind === 'ten' ? 'ten' : 'trx', cloud)) return 'other';
    if (detection.kind === 'ten') return customMod(nameOfPicked(picked)) === cloud.mod ? 'name' : 'other';
    if (cloud.startLevel !== undefined) {
        const file = entries.find((entry) => baseName(entry.path) === baseName(cloud.startLevel!));
        if (file === undefined) return 'other';
        const saves = await newestCloudSaves(cloud.mod).catch((error: unknown) => {
            console.warn('[custom] the saves in the cloud could not be compared:', error);
            throw new Error(`Only its saves in your cloud tell whether these are the files of “${cloud.name}”, and they cannot be read now. Try again when you are online.`);
        });
        if (saves.length > 0) {
            const level = new Uint8Array(await (await file.read()).arrayBuffer());
            return (await areSavesOf(saves, level, file.path)) ? 'same' : 'other';
        }
        if (cloud.source.kind === 'upload' && cloud.source.name === picked.name) return 'same';
    }
    const file = detection.kind === 'level' ? detection.levels[0]! : undefined;
    const layout = detection.kind === 'level' && detection.asTheyAre.includes(file!) ? 'level' : 'custom';
    return layout === cloud.layout && (await filesMod(nameOfPicked(picked), layout, file)) === cloud.mod ? 'name' : 'other';
}

/**
 * Adds a custom level from files on the device. TRX packages and levels for
 * the original games or older engines go through the converter, and so does a
 * lone level file: the level is the same one its builder's archive holds,
 * and needs the same done to it. Files picked for a level in the cloud come
 * back as that level, in the same place, when they are it, so its saves find
 * it; a lone file that was added as it is comes back so too.
 */
export async function addLevelFromFiles(
    picked: PickedFiles,
    level?: string,
    cloud?: { level: CloudLevel; match: CloudMatch },
): Promise<GameDataRecord> {
    const { detection } = picked;
    const source = { kind: 'upload' as const, name: picked.name };
    const input = { kind: 'files' as const, entries: picked.entries };
    if (detection.kind === 'ten') {
        const name = nameOfPicked(picked);
        return importTenGame({ name, mod: customMod(name), source }, picked.archive !== undefined ? { kind: 'archive', blob: picked.archive } : input);
    }
    if (cloud?.match === 'same' && isTrx(cloud.level)) {
        const { name, mod, engine, layout, startLevel } = cloud.level;
        if (layout === 'level') return importGameData({ name, mod, engine, layout, startLevel, source }, input);
        return importGameData(
            { name, mod, engine, layout, startLevel, convert: true, source },
            { kind: 'files', entries: filesWith(startLevel ?? '', picked.entries) },
        );
    }
    const not = cloud?.match === 'other' && isTrx(cloud.level) ? cloud.level : undefined;
    const name = nameOfPicked(picked, level);
    if (detection.kind === 'custom' || detection.kind === 'convert') {
        const engine = detection.kind === 'custom' ? detection.engine : await engineOf(picked);
        return importGameData({ name, mod: await filesMod(name, 'custom', undefined, not), engine, layout: 'custom', convert: true, source }, input);
    }
    if (detection.kind === 'level') {
        const { engine } = detection;
        const file = level ?? detection.levels[0]!;
        if (detection.asTheyAre.includes(file)) {
            const mod = await filesMod(name, 'level', file, not);
            return importGameData({ name, mod, engine, layout: 'level', startLevel: loneLevelPath(mod, baseName(file)), source }, input);
        }
        const mod = await filesMod(name, 'custom', file, not);
        return importGameData(
            // The cloud keeps which file it was, to know it again by its saves.
            { name, mod, engine, layout: 'custom', startLevel: `games/${mod}/levels/${baseName(file)}`, convert: true, source },
            { kind: 'files', entries: filesWith(file, picked.entries) },
        );
    }
    throw new LayoutError(describeDetection(detection));
}

/** Makes a new set of saves for a custom level. */
export async function newCustomProfile(record: GameDataRecord, name = record.name): Promise<ProfileRecord> {
    const common = { name, gamedataId: record.id, title: record.mod };
    if (record.engineKind === 'ten') return createTenProfile({ ...common, mod: record.mod, engineVersion: await newestEngine(loadTenEngineVersions) });
    return createProfile({
        ...common,
        // A lone level plays through the engine's own trN-level.
        mod: record.layout === 'level' ? `tr${record.engine}-level` : record.mod,
        engine: record.engine,
        engineVersion: await newestEngine(loadEngineVersions),
    });
}

const profilesOfLevel = async (record: GameDataRecord) => (await listProfiles()).filter((profile) => profile.gamedataId === record.id);

/**
 * Plays a custom level with the profile played last. A first profile on
 * this device is the cloud's, when it keeps one; else a new one.
 */
export async function playCustomLevel(record: GameDataRecord): Promise<void> {
    let [latest] = await profilesOfLevel(record);
    if (latest === undefined) {
        await adoptCloudProfiles(record.engineKind ?? 'trx');
        [latest] = await profilesOfLevel(record);
    }
    playProfile(latest ?? (await newCustomProfile(record)));
}

/**
 * Removes a custom level from this device with its saves here. Another copy
 * of the level takes over the profiles and their saves. With inCloud,
 * the player was told that the cloud keeps them: a profile with saves the
 * cloud has not got, played offline, stays. The next sync sends them, and
 * the profile shows again with the level.
 */
export async function removeCustomLevel(record: GameDataRecord, inCloud = false): Promise<void> {
    const other = otherCopy(await listGameData(), record);
    for (const profile of await profilesOfLevel(record)) {
        if (other !== undefined) await updateProfile(profile.id, { gamedataId: other.id });
        else if (!inCloud || (await areSavesInCloud(profile))) await deleteProfile(profile.id);
    }
    await removeGameData(record.id);
}
