// Cloud saves: keeps this device's profiles, their saves and the custom
// levels added here in step with the cloud of the Steam account signed in.
//
// - Profiles go up when made (or at the first sync after signing in, for
//   ones made before), and come down onto a device once it has their game
//   or level. A profile is one set of saves on every device: deleting it
//   deletes it everywhere.
// - Saves are merged file by file against what this device and the cloud
//   last agreed on (merge.ts), when the menus open and when a game starts,
//   and sent up as the game saves.
// - Custom levels go up as entries saying where to get them, never their
//   files, so another device lists them to download again.
// - The look picked in the settings follows the player: the latest pick wins.
// - The cloud keeps TombEngine's games in a place of their own (CLOUD_PATHS).
//   They sync the same way, after TRX's, whose saves are small and so never
//   wait for theirs.
// - Taking a game or level out of the cloud deletes its profiles and saves
//   everywhere; the level files stay on the devices that have them.

import { create } from 'zustand';
import type { CustomLevelDetails, CustomLevelSummary } from '../../shared/api.ts';
import type { CloudFile, CloudIndex, CloudLevel, CloudLevelSource, CloudProfile, CloudProfileMeta, CloudSaves, PutLevelRequest } from '../../shared/cloud.ts';
import { ENGINE_KINDS, type EngineKind } from '../../shared/kinds.ts';
import { refreshAccount, serverOutOfReach, useAccount } from '../account/store';
import { loadEngineVersions } from '../engine/versions';
import { gameFor } from '../gamedata/copies';
import { getGameData, listLevelInfo, listTenGameData, listTrxGameData } from '../gamedata/store';
import type { GameDataRecord } from '../gamedata/types';
import { isOf } from '../games/kinds';
import { onCloudSyncRequest } from '../lib/changes';
import { dbOf } from '../lib/db';
import { isGameOpen, onGameClosed } from '../lib/gameOpen';
import { isTenKey } from '../lib/tenKeys';
import { deleteProfile, getProfile, listTenProfiles, listTrxProfiles, noteStorageMod, profileStoragePath, putProfile, updateProfile } from '../profiles/store';
import type { ProfileRecord } from '../profiles/types';
import { isPlayerSave } from '../ten/saves';
import { adoptTheme, themePick } from '../ui/theme';
import {
    CloudError,
    CloudUnreachableError,
    deleteCloudProfile,
    deleteCloudTitle,
    fetchCloudFile,
    fetchCloudIndex,
    putCloudFile,
    putCloudLevel,
    putCloudProfile,
    putCloudSaves,
    putCloudSettings,
    SavesConflictError,
} from './api';
import { isStorageNew, readSaveFiles, sha256Hex, writeSaveFiles } from './idbfs';
import { mergeSaves, type FileList } from './merge';
import type { CloudSavesBase } from './types';

/** full: synced, but for saves the account has no room for. */
export type CloudStatus = 'off' | 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

/** What the cloud held of each kind of game at the last sync, null when it has none of it. */
type Known = Record<EngineKind, CloudIndex | null>;

interface CloudState {
    /** Whose cloud this is, as `steam:<id>`; null when signed out. */
    account: string | null;
    status: CloudStatus;
    /** What the cloud held at the last sync, of every kind of game, kept for offline use. */
    index: CloudIndex | null;
    known: Known;
    lastSyncAt: string | null;
    error: string | null;
}

// Those of TombEngine's games are apart, for an earlier version of the app on the same device.
const CACHE_KEYS: Record<EngineKind, string> = { trx: 'trx-suite:cloud', ten: 'trx-suite:cloud-ten' };
const DELETIONS_KEYS: Record<EngineKind, string> = { trx: 'trx-suite:cloud-deletions', ten: 'trx-suite:cloud-deletions-ten' };
const NOTHING_KNOWN: Known = { trx: null, ten: null };
/** How many of a profile's saves tell which level it plays: the last can be from the end of the level, which lists nothing of it. */
const NEWEST_SAVES = 4;

function steamAccount(): string | null {
    const steam = useAccount.getState().me?.accounts.find((account) => account.provider === 'steam');
    return steam === undefined ? null : `steam:${steam.id}`;
}

function keyOf(index: CloudIndex): string {
    return `${index.account.provider}:${index.account.id}`;
}

function kindOf(profile: ProfileRecord): EngineKind {
    return profile.engineKind ?? 'trx';
}

/** The profiles of a kind of game on this device, the last played first. */
function listProfilesOf(kind: EngineKind): Promise<ProfileRecord[]> {
    return kind === 'ten' ? listTenProfiles() : listTrxProfiles();
}

function listGameDataOf(kind: EngineKind): Promise<GameDataRecord[]> {
    return kind === 'ten' ? listTenGameData() : listTrxGameData();
}

function readJson<T>(key: string): T | null {
    try {
        const text = localStorage.getItem(key);
        return text === null ? null : (JSON.parse(text) as T);
    } catch {
        return null;
    }
}

function writeJson(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Forgotten offline; the next sync knows again.
    }
}

interface Cached {
    account: string;
    index: CloudIndex;
    lastSyncAt: string;
}

/** What the cloud holds of every kind of game, as the menus show it. */
function together({ trx, ten }: Known): CloudIndex | null {
    if (trx === null || ten === null) return trx ?? ten;
    return {
        ...trx,
        profiles: [...trx.profiles, ...ten.profiles],
        levels: [...trx.levels, ...ten.levels],
        usage: { ...trx.usage, bytes: trx.usage.bytes + ten.usage.bytes },
    };
}

function initialState(): CloudState {
    const account = steamAccount();
    const nothing = { index: null, known: NOTHING_KNOWN, lastSyncAt: null, error: null };
    if (account === null) return { ...nothing, account, status: 'off' };
    const cached = (kind: EngineKind) => {
        const kept = readJson<Cached>(CACHE_KEYS[kind]);
        return kept?.account === account ? kept : null;
    };
    const known: Known = { trx: cached('trx')?.index ?? null, ten: cached('ten')?.index ?? null };
    return { ...nothing, account, status: 'idle', known, index: together(known), lastSyncAt: cached('trx')?.lastSyncAt ?? null };
}

export const useCloud = create<CloudState>(initialState);

/** Takes what the cloud now holds of a kind of game, null when it has none of it. */
function heard(kind: EngineKind, index: CloudIndex | null): void {
    if (index !== null) writeJson(CACHE_KEYS[kind], { account: keyOf(index), index, lastSyncAt: new Date().toISOString() } satisfies Cached);
    useCloud.setState((state) => {
        const known = { ...state.known, [kind]: index };
        return { known, index: together(known), ...(index === null ? {} : { account: keyOf(index) }) };
    });
}

export function describeCloudError(error: unknown): string {
    if (error instanceof CloudUnreachableError) return 'The server is out of reach. The cloud syncs once the connection is back.';
    return error instanceof Error ? error.message : String(error);
}

// ------------------------------------------------------------- the base

async function getBase(profileId: string, mod: string): Promise<CloudSavesBase | undefined> {
    return (await dbOf(profileId)).get('cloudsaves', `${profileId}/${mod}`);
}

async function putBase(base: CloudSavesBase): Promise<void> {
    await (await dbOf(base.profileId)).put('cloudsaves', base);
}

/**
 * A storage with nothing in it at all was lost, not emptied by the player.
 * The game is about to write its settings there, and it would then look like
 * one whose saves the player deleted, which the cloud would do too. Without
 * what was last agreed on, saves only ever come back.
 */
async function forgetBaseOfLostStorage(profileId: string, mod: string): Promise<void> {
    if ((await getBase(profileId, mod)) === undefined || !(await isStorageNew(profileStoragePath(profileId, mod)))) return;
    await (await dbOf(profileId)).delete('cloudsaves', `${profileId}/${mod}`);
}

// -------------------------------------------------------------- saves

type SavesOutcome = 'synced' | 'deferred';

/** Which way saves go: both, only from the cloud, as before a game, or only to it, as while the game runs. */
type SavesWay = 'both' | 'fetch' | 'send';

/**
 * A save the cloud lists, or null when what comes is not that save: it was
 * cut short on the way, which Firefox does not always tell, or it is damaged
 * or gone on the server. A packed one with damage looks like a line that broke
 * off, and the next request tells the two apart.
 */
async function fetchSave(kind: EngineKind, file: CloudFile, signal?: AbortSignal, onData?: () => void): Promise<Uint8Array | null> {
    try {
        const bytes = await fetchCloudFile(kind, file.hash, signal, onData);
        return (await sha256Hex(bytes)) === file.hash ? bytes : null;
    } catch (error) {
        if (signal?.aborted || error instanceof CloudUnreachableError || (error instanceof CloudError && error.status !== 404)) throw error;
        return null;
    }
}

/** A list with the files named in `paths` as another list has them, or without them where that has none. */
function withOther(list: FileList, paths: readonly string[], other: FileList): Record<string, CloudFile> {
    const result = { ...list };
    for (const path of paths) {
        if (other[path] === undefined) delete result[path];
        else result[path] = other[path];
    }
    return result;
}

/** In which order saves come: what the engine needs beside them, which is small, then the newest. */
function comesBefore([a, fileA]: [string, CloudFile], [b, fileB]: [string, CloudFile]): number {
    return Number(isPlayerSave(a)) - Number(isPlayerSave(b)) || fileB.mtime - fileA.mtime;
}

/**
 * Merges a profile's saves for one game with the cloud's. What the cloud has
 * comes first: a slow line or a full cloud holds up only what goes to it.
 * What was left for later is 'deferred'. onData hears how much of the cloud's
 * saves is here, each time more of them comes in.
 */
async function syncSaves(
    account: string,
    profile: ProfileRecord,
    mod: string,
    remote: CloudSaves | undefined,
    way: SavesWay,
    signal?: AbortSignal,
    onData?: (fraction: number) => void,
): Promise<SavesOutcome> {
    const kind = kindOf(profile);
    const root = profileStoragePath(profile.id, mod);
    // Before the saves: a sync in another tab writes them first and this last,
    // and a save it has just brought in must not look like one replaced here.
    const stored = await getBase(profile.id, mod);
    const files = await readSaveFiles(root);
    let local: Record<string, CloudFile> = {};
    const bytes = new Map<string, Uint8Array>();
    for (const file of files) {
        local[file.path] = { hash: await sha256Hex(file.bytes), size: file.bytes.byteLength, mtime: file.mtime };
        bytes.set(file.path, file.bytes);
    }
    let theirs: CloudSaves = remote ?? { rev: 0, updatedAt: '', files: {} };
    // A cloud behind what was agreed on lost its data, or got an older copy back:
    // what it lacks was not deleted, and goes up again.
    const whole = stored?.account === account && theirs.rev >= stored.rev;
    // A storage with nothing in it at all was lost, not emptied by the player:
    // the cloud's saves come back instead of going too.
    let base = whole && (files.length > 0 || !(await isStorageNew(root))) ? stored.files : {};

    for (let attempt = 0; attempt < 3; attempt++) {
        const merged = mergeSaves(local, theirs.files, base);
        /** What the cloud has and this device lacks, until it arrives. */
        const missing = Object.fromEntries(merged.download.map((path) => [path, merged.result[path]!]));
        const agreeOn = (rev: number, agreed: FileList) =>
            putBase({ key: `${profile.id}/${mod}`, profileId: profile.id, mod, account, rev, files: withOther(agreed, Object.keys(missing), base), missing });
        // Only what did not arrive before the game may still be missing while it runs.
        const expected = merged.removeLocal.length === 0 && merged.download.every((path) => stored?.missing?.[path] !== undefined);
        if (way === 'send' && !expected) return 'deferred';

        let failure: unknown;
        /** The end of the sync: a save that did not come for the server's trouble is told of only now. */
        const settled = (outcome: SavesOutcome): SavesOutcome => {
            if (failure !== undefined) throw failure;
            return outcome;
        };
        const changesHere = way !== 'send' && (merged.download.length > 0 || merged.removeLocal.length > 0);
        if (changesHere) {
            const coming = Object.entries(missing).sort(comesBefore);
            const total = coming.reduce((sum, [, file]) => sum + file.size, 0);
            let arrived = 0;
            const tell = () => onData?.(arrived / total);
            if (!profile.storageMods.includes(mod)) await noteStorageMod(profile.id, mod);
            await writeSaveFiles(root, [], merged.removeLocal, local);
            try {
                for (const [path, file] of coming) {
                    const content = await fetchSave(kind, file, signal, tell).catch((error: unknown) => {
                        // A server that answers may still have the others, and take what goes up.
                        if (!(error instanceof CloudError)) throw error;
                        failure ??= error;
                        return null;
                    });
                    if (content === null) {
                        console.warn(`[cloud] ${path} did not arrive whole; the one here stays until the next sync`);
                        continue;
                    }
                    await writeSaveFiles(root, [{ path, bytes: content, mtime: file.mtime }], [], local);
                    bytes.set(path, content);
                    delete missing[path];
                    arrived += file.size;
                    tell();
                }
            } finally {
                // What has arrived stays, though the rest may not come this time.
                await agreeOn(theirs.rev, theirs.files);
                const came = coming.some(([path]) => isPlayerSave(path) && missing[path] === undefined);
                if (came && profile.engineKind === 'ten' && profile.saved !== true) await updateProfile(profile.id, { saved: true });
            }
        } else if (way === 'fetch' || !merged.upload) {
            await agreeOn(theirs.rev, theirs.files);
        }
        // The device has all the cloud has, but for what is missing. What it has beyond that is a change of its own, still to go up.
        if (!merged.upload) return settled('synced');
        if (way === 'fetch') return settled('deferred');

        const known = new Set(Object.values(theirs.files).map((file) => file.hash));
        for (const [path, file] of Object.entries(merged.result)) {
            const content = bytes.get(path);
            if (known.has(file.hash) || content === undefined) continue;
            await putCloudFile(kind, file.hash, content, signal);
            known.add(file.hash);
        }
        try {
            const agreed = await putCloudSaves(kind, profile.id, mod, { baseRev: theirs.rev, files: merged.result }, signal);
            await agreeOn(agreed.rev, merged.result);
        } catch (error) {
            if (!(error instanceof SavesConflictError)) throw error;
            if (way === 'send') return 'deferred';
            if (changesHere) {
                local = withOther(merged.result, Object.keys(missing), local);
                base = withOther(theirs.files, Object.keys(missing), base);
            }
            theirs = error.saves;
            continue;
        }
        return settled('synced');
    }
    return 'deferred';
}

// ----------------------------------------------------------- profiles

function metaOf(profile: ProfileRecord, title: string): CloudProfileMeta {
    return {
        id: profile.id,
        name: profile.name,
        title,
        mod: profile.mod,
        ...(profile.engineKind === 'ten' ? { engineKind: 'ten' } : { engine: profile.engine }),
        engineVersion: profile.engineVersion,
        createdAt: profile.createdAt,
        lastPlayedAt: profile.lastPlayedAt,
        updatedAt: profile.updatedAt ?? profile.createdAt,
    };
}

function isLater(a: string | null | undefined, b: string | null | undefined): boolean {
    return a !== null && a !== undefined && (b === null || b === undefined || a > b);
}

/** Whether the cloud lacks something this device knows of a profile. */
function behind(meta: CloudProfileMeta, there: CloudProfile): boolean {
    return isLater(meta.updatedAt, there.updatedAt) || isLater(meta.lastPlayedAt, there.lastPlayedAt);
}

/** Profiles deleted from the cloud go from this device too. */
async function applyRemovals(kind: EngineKind, index: CloudIndex, account: string): Promise<void> {
    for (const profile of await listProfilesOf(kind)) {
        if (profile.cloud?.account === account && index.removedProfiles[profile.id] !== undefined) await deleteProfile(profile.id);
    }
}

/** What the cloud lists for a custom level of the library, or null for official games. */
function levelOf(record: GameDataRecord, details: CustomLevelDetails | undefined): PutLevelRequest | null {
    if (record.layout === 'game') return null;
    let source: CloudLevelSource;
    switch (record.source.kind) {
        case 'trcustoms': {
            const { levelId, fileId, version } = record.source;
            source = { kind: 'trcustoms', levelId, fileId, version };
            if (details?.file?.id === fileId) source.sizeBytes = details.file.sizeBytes;
            break;
        }
        case 'link':
            source = { kind: 'link', url: record.source.url };
            break;
        case 'upload':
            source = { kind: 'upload', name: record.source.name.slice(0, 200) };
            break;
        default:
            return null;
    }
    let summary: CustomLevelSummary | undefined;
    if (details !== undefined) {
        // The card's fields; the description and screenshots come from TRCustoms when the level opens.
        const { id, name, game, engineName, authors, difficulty, duration, rating, genres, cover, releaseDate, downloads, reviews, file } = details;
        summary = { id, name, game, engineName, authors, difficulty, duration, rating, genres, cover, releaseDate, downloads, reviews, file };
    }
    const common = { mod: record.mod, name: record.name, source, ...(summary !== undefined ? { summary } : {}) };
    if (record.engineKind === 'ten') return { ...common, engineKind: 'ten', layout: 'custom' };
    return {
        ...common,
        engine: record.engine,
        layout: record.layout,
        ...(record.startLevel !== undefined ? { startLevel: record.startLevel } : {}),
    };
}

function levelBehind(there: CloudLevel, here: PutLevelRequest): boolean {
    if (there.summary === undefined && here.summary !== undefined) return true;
    return here.source.kind === 'trcustoms' && there.source.kind === 'trcustoms' && here.source.version > there.source.version;
}

/** A sync under way. */
interface Run {
    /** Set off when a game starts, which the sync makes way for. */
    signal: AbortSignal;
    /** What went wrong with one entry and held up nothing else, for the player to hear of at the end. */
    troubles: unknown[];
}

function isFull(error: unknown): boolean {
    return error instanceof CloudError && error.code === 'cloud_full';
}

/** Whether the server turned down one entry, for what it says, its size or want of room. The rest still syncs. */
function turnedDown(error: unknown, { troubles }: Run): boolean {
    if (!(error instanceof CloudError && [400, 409, 413].includes(error.status))) return false;
    troubles.push(error);
    return true;
}

/** Whether nothing more can sync: the server is out of reach, the player is signed out, or a game starts. */
function endsSync(error: unknown, { signal }: Run): boolean {
    return signal.aborted || error instanceof CloudUnreachableError || (error instanceof CloudError && error.status === 401);
}

/** Sends what the cloud lacks of this device's profiles, and takes newer names from it. */
async function sendProfiles(kind: EngineKind, index: CloudIndex, account: string, run: Run): Promise<boolean> {
    const gamedata = new Map((await listGameDataOf(kind)).map((record) => [record.id, record]));
    const info = new Map((await listLevelInfo()).map((entry) => [entry.gamedataId, entry.details]));
    const remote = new Map(index.profiles.map((profile) => [profile.id, profile]));
    const levels = new Set(index.levels.map((level) => level.mod));
    let changed = false;

    for (const profile of await listProfilesOf(kind)) {
        if (profile.cloud !== undefined && profile.cloud.account !== account) continue;
        if (index.removedProfiles[profile.id] !== undefined) continue;
        const record = gamedata.get(profile.gamedataId);
        const title = profile.title ?? record?.mod;
        if (title === undefined) continue;
        const meta = metaOf(profile, title);
        let there = remote.get(profile.id);
        try {
            // A custom level played here is one to keep listing, even if it was taken out before.
            if (record !== undefined && !levels.has(record.mod)) {
                const level = levelOf(record, info.get(record.id));
                if (level !== null) {
                    await putCloudLevel({ ...level, restore: true }, run.signal);
                    levels.add(record.mod);
                    changed = true;
                }
            }
            if (there === undefined || behind(meta, there)) {
                there = await putCloudProfile(meta, run.signal);
                changed = true;
            }
        } catch (error) {
            if ((error instanceof CloudError && error.status === 410) || turnedDown(error, run)) continue;
            throw error;
        }
        const patch: Partial<Pick<ProfileRecord, 'cloud' | 'title' | 'name' | 'updatedAt' | 'lastPlayedAt'>> = {};
        if (profile.cloud?.account !== account) patch.cloud = { account };
        if (profile.title === undefined) patch.title = title;
        if (isLater(there.updatedAt, profile.updatedAt ?? profile.createdAt) && there.name !== profile.name) {
            patch.name = there.name;
            patch.updatedAt = there.updatedAt;
        }
        if (isLater(there.lastPlayedAt, profile.lastPlayedAt)) patch.lastPlayedAt = there.lastPlayedAt;
        if (Object.keys(patch).length > 0) await updateProfile(profile.id, patch);
    }
    return changed;
}

/** Lists this device's custom levels in the cloud, unless taken out of it since they came. */
async function sendLevels(kind: EngineKind, index: CloudIndex, run: Run): Promise<boolean> {
    const info = new Map((await listLevelInfo()).map((entry) => [entry.gamedataId, entry.details]));
    const there = new Map(index.levels.map((level) => [level.mod, level]));
    let changed = false;
    for (const record of await listGameDataOf(kind)) {
        if (record.status !== 'ready') continue;
        const level = levelOf(record, info.get(record.id));
        if (level === null) continue;
        const existing = there.get(record.mod);
        const removedAt = index.removedLevels[record.mod];
        try {
            if (existing === undefined) {
                if (removedAt !== undefined && record.createdAt <= removedAt) continue;
                await putCloudLevel({ ...level, restore: removedAt !== undefined }, run.signal);
                changed = true;
            } else if (levelBehind(existing, level)) {
                await putCloudLevel(level, run.signal);
                changed = true;
            }
        } catch (error) {
            if (!turnedDown(error, run)) throw error;
        }
    }
    return changed;
}

/** Makes the cloud's profiles on this device, for the games and levels it has. */
async function bringProfiles(kind: EngineKind, index: CloudIndex, account: string): Promise<void> {
    const local = new Set((await listProfilesOf(kind)).map((profile) => profile.id));
    const library = await listGameDataOf(kind);
    // TombEngine's games play with the newest build whatever a profile says.
    const versions = kind === 'ten' ? [] : await loadEngineVersions().catch(() => [] as string[]);
    for (const remote of index.profiles) {
        // Its id says which library it goes into.
        if (local.has(remote.id) || !isOf(kind, remote) || isTenKey(remote.id) !== (kind === 'ten')) continue;
        const record = gameFor(remote.title, library);
        if (record === undefined) continue;
        await putProfile({
            id: remote.id,
            name: remote.name,
            gamedataId: record.id,
            title: remote.title,
            mod: remote.mod,
            ...(remote.engineKind === 'ten' ? { engineKind: 'ten' } : { engine: remote.engine }),
            // A build this server no longer offers would not load.
            engineVersion: versions.length === 0 || versions.includes(remote.engineVersion) ? remote.engineVersion : versions[0]!,
            storageMods: Object.keys(remote.saves),
            createdAt: remote.createdAt,
            lastPlayedAt: remote.lastPlayedAt,
            updatedAt: remote.updatedAt,
            cloud: { account },
        });
    }
}

async function syncEverySaves(kind: EngineKind, index: CloudIndex, account: string, run: Run): Promise<void> {
    const remote = new Map(index.profiles.map((profile) => [profile.id, profile]));
    for (const profile of await listProfilesOf(kind)) {
        const there = remote.get(profile.id);
        if (profile.cloud?.account !== account || there === undefined) continue;
        for (const mod of new Set([...profile.storageMods, ...Object.keys(there.saves)])) {
            try {
                run.signal.throwIfAborted();
                await syncSaves(account, profile, mod, there.saves[mod], 'both', run.signal);
            } catch (error) {
                // One profile's trouble does not hold up the others'.
                if (endsSync(error, run)) throw error;
                run.troubles.push(error);
                console.warn(`[cloud] the saves of ${profile.name} (${mod}) did not sync:`, error);
            }
        }
    }
}

// ----------------------------------------------------------- settings

/**
 * The look the player picked: this device's pick goes up when it is newer
 * than the cloud's, the cloud's comes down when it is newer than this
 * device's, or when this device never had one picked. Returns whether the
 * cloud changed.
 */
async function syncSettings(index: CloudIndex, { signal }: Run): Promise<boolean> {
    const here = themePick();
    const there = index.settings.theme;
    if (here.pickedAt !== null && (there === undefined || here.pickedAt > there.updatedAt)) {
        if (there?.value !== here.theme) {
            await putCloudSettings({ theme: { value: here.theme, updatedAt: here.pickedAt } }, signal);
            return true;
        }
    } else if (there !== undefined && (here.pickedAt === null || there.updatedAt > here.pickedAt)) {
        adoptTheme(there.value, there.updatedAt);
    }
    return false;
}

// ---------------------------------------------------------- deletions

interface PendingDeletion {
    account: string;
    profileId: string;
}

function pendingDeletions(kind: EngineKind): PendingDeletion[] {
    return readJson<PendingDeletion[]>(DELETIONS_KEYS[kind]) ?? [];
}

/** Resolves with what the cloud holds after them, or null when there were none. */
async function sendDeletions(kind: EngineKind, account: string, run: Run): Promise<CloudIndex | null> {
    let left = pendingDeletions(kind);
    let index: CloudIndex | null = null;
    for (const pending of left.filter((entry) => entry.account === account)) {
        try {
            index = await deleteCloudProfile(kind, pending.profileId, run.signal);
        } catch (error) {
            if (endsSync(error, run) || (error instanceof CloudError && error.status >= 500)) throw error;
        }
        left = left.filter((entry) => entry !== pending);
        writeJson(DELETIONS_KEYS[kind], left);
    }
    return index;
}

/**
 * Deletes a profile with its saves: on this device, in the cloud, and so on
 * every device that syncs it. Offline, the cloud hears of it later.
 */
export async function deleteProfileEverywhere(profile: ProfileRecord): Promise<void> {
    await deleteProfile(profile.id);
    const account = profile.cloud?.account;
    if (account === undefined) return;
    const kind = kindOf(profile);
    if (account === useCloud.getState().account && navigator.onLine) {
        try {
            heard(kind, await deleteCloudProfile(kind, profile.id));
            roomMade();
            return;
        } catch (error) {
            console.warn('[cloud] deleting the profile there failed; trying again later:', error);
        }
    }
    writeJson(DELETIONS_KEYS[kind], [...pendingDeletions(kind), { account, profileId: profile.id }]);
}

/** Something was deleted from the cloud: what it had no room for goes up now. */
function roomMade(): void {
    if (useCloud.getState().status === 'error') scheduleCloudSync(0);
}

/** Whether the cloud has every save a profile keeps on this device, by what the two last agreed on. */
export async function areSavesInCloud(profile: ProfileRecord): Promise<boolean> {
    const account = profile.cloud?.account;
    if (account === undefined) return false;
    for (const mod of profile.storageMods) {
        const base = await getBase(profile.id, mod);
        for (const { path, bytes } of await readSaveFiles(profileStoragePath(profile.id, mod))) {
            if (base?.account !== account || base.missing?.[path] !== undefined || base.files[path]?.hash !== (await sha256Hex(bytes))) return false;
        }
    }
    return true;
}

/**
 * Takes a game or custom level out of the cloud: deletes the profiles that
 * play it, with their saves, there and on every device that syncs them, and
 * the custom level's entry. Its files stay where they are.
 */
export async function deleteFromCloud(kind: EngineKind, title: string): Promise<void> {
    const index = await deleteCloudTitle(kind, title);
    await applyRemovals(kind, index, keyOf(index));
    heard(kind, index);
    // There may be room now for saves the cloud refused before.
    void syncCloudNow();
}

// --------------------------------------------------------------- sync

/** Syncs the games of one kind. */
async function syncKind(kind: EngineKind, account: string, run: Run): Promise<void> {
    let index = await fetchCloudIndex(kind, run.signal);
    if (index !== null) index = (await sendDeletions(kind, account, run)) ?? index;
    if (index === null) return heard(kind, null);
    // The session says whose cloud this is, whatever the page remembered.
    const owner = keyOf(index);
    await applyRemovals(kind, index, owner);
    const sentProfiles = await sendProfiles(kind, index, owner, run);
    const sentLevels = await sendLevels(kind, index, run);
    const sentSettings = kind === 'trx' && (await syncSettings(index, run));
    if (sentProfiles || sentLevels || sentSettings) index = (await fetchCloudIndex(kind, run.signal)) ?? index;
    await bringProfiles(kind, index, owner);
    await syncEverySaves(kind, index, owner, run);
    heard(kind, (await fetchCloudIndex(kind, run.signal)) ?? index);
}

async function runSync(signal: AbortSignal): Promise<void> {
    const account = steamAccount();
    if (account === null) {
        useCloud.setState({ account: null, status: 'off', index: null, known: NOTHING_KNOWN, error: null });
        return;
    }
    if (!navigator.onLine) {
        useCloud.setState({ status: 'offline' });
        return;
    }
    useCloud.setState((state) => ({ status: 'syncing', ...(state.account !== account ? { account, index: null, known: NOTHING_KNOWN, lastSyncAt: null } : {}) }));
    const run: Run = { signal, troubles: [] };
    try {
        for (const kind of ENGINE_KINDS) {
            try {
                await syncKind(kind, account, run);
            } catch (error) {
                // Trouble with one kind of game does not hold up the other.
                if (endsSync(error, run)) throw error;
                console.warn(`[cloud] syncing the games of ${kind} failed:`, error);
                run.troubles.push(error);
            }
        }
        const [trouble] = run.troubles;
        useCloud.setState(trouble === undefined ? { status: 'synced', lastSyncAt: new Date().toISOString(), error: null } : { status: 'error', error: describeCloudError(trouble) });
    } catch (error) {
        if (signal.aborted) {
            useCloud.setState({ status: 'idle' });
            return;
        }
        if (error instanceof CloudError && error.status === 401) {
            useCloud.setState({ status: 'off' });
            void refreshAccount();
            return;
        }
        if (error instanceof CloudUnreachableError) {
            useCloud.setState({ status: 'offline' });
            serverOutOfReach();
            return;
        }
        console.warn('[cloud] syncing failed:', error);
        useCloud.setState({ status: 'error', error: describeCloudError(error) });
    }
}

let running: Promise<void> | null = null;
let stopping: AbortController | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;
/** A sync asked for while a game played, which runs once it is over. */
let held = false;

/**
 * Syncs now, or once the sync under way is done. Not while a game plays in
 * the page: a sync would write saves under it. It runs once the game is over.
 */
export function syncCloudNow(): Promise<void> {
    if (timer !== null) {
        clearTimeout(timer);
        timer = null;
    }
    if (isGameOpen()) {
        held = true;
        return running ?? Promise.resolve();
    }
    if (running !== null) {
        again = true;
        return running;
    }
    running = (async () => {
        try {
            do {
                again = false;
                stopping = new AbortController();
                await runSync(stopping.signal);
            } while (again && !isGameOpen());
            // Asked for again as a game started: after the game.
            if (again) {
                again = false;
                held = true;
            }
        } finally {
            running = null;
        }
    })();
    return running;
}

/**
 * Ends the sync under way, for a game about to start, which must not have one
 * write its saves as it reads them, nor wait for large ones on a slow line.
 * Resolves once it has ended. It runs again after the game.
 */
export async function stopCloudSync(): Promise<void> {
    while (running !== null) {
        held = true;
        stopping?.abort();
        await running.catch(() => undefined);
    }
}

/** Syncs soon, so that a burst of changes makes one sync. */
export function scheduleCloudSync(delayMs = 1500): void {
    if (!started) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => void syncCloudNow(), delayMs);
}

/**
 * Keeps the cloud in step from now on, as the menus do: syncs now, when
 * something changes, on signing in, and when the connection comes back.
 * The game's own page does not, and a game playing in this page holds it
 * (syncCloudNow), so a sync never writes saves under a running game.
 */
export function startCloudSync(): void {
    if (started) {
        scheduleCloudSync(0);
        return;
    }
    started = true;
    onCloudSyncRequest(() => scheduleCloudSync());
    onGameClosed(() => {
        if (!held) return;
        held = false;
        scheduleCloudSync(0);
    });
    window.addEventListener('online', () => scheduleCloudSync(0));
    useAccount.subscribe((state, previous) => {
        const id = (me: typeof state.me) => me?.accounts.find((account) => account.provider === 'steam')?.id ?? null;
        if (id(state.me) !== id(previous.me)) {
            useCloud.setState(initialState());
            scheduleCloudSync(0);
        } else if (state.online && !previous.online && useCloud.getState().status === 'offline') {
            // The network was back before the server was.
            scheduleCloudSync(0);
        }
    });
    scheduleCloudSync(0);
}

/**
 * Brings the cloud's profiles onto this device for the games and levels it
 * has, as a sync would, without the saves (the game brings those in when it
 * starts). For a device about to make a first profile of a game: with the
 * cloud's there, it continues those saves instead of starting a set of its
 * own. Asks the cloud for a few seconds at most; offline, it goes by what
 * the last sync heard.
 */
export async function adoptCloudProfiles(kind: EngineKind): Promise<void> {
    const account = steamAccount();
    if (account === null) return;
    let index = useCloud.getState().known[kind];
    if (navigator.onLine) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        try {
            index = await fetchCloudIndex(kind, controller.signal);
        } catch {
            // What the last sync heard will do.
        } finally {
            clearTimeout(timeout);
        }
    }
    if (index === null || keyOf(index) !== account) return;
    await bringProfiles(kind, index, account);
}

// --------------------------------------------------------- the session

/**
 * Before the engine reads a profile's saves for a game: brings in what the
 * cloud has, making the profile there first if it is new. What this device
 * has beyond that goes up once the game runs, or after it. Gives up once
 * nothing has come in for a few seconds, and keeps what has. Resolves with
 * whether the cloud has newer saves that are not here, as far as is known.
 */
export async function pullSavesForSession(profileId: string, mod: string, onProgress?: (fraction: number) => void, silenceMs = 6000): Promise<boolean> {
    await bringSaves(profileId, mod, onProgress, silenceMs);
    const base = await getBase(profileId, mod).catch(() => undefined);
    return Object.keys(base?.missing ?? {}).some(isPlayerSave);
}

async function bringSaves(profileId: string, mod: string, onProgress: ((fraction: number) => void) | undefined, silenceMs: number): Promise<void> {
    await forgetBaseOfLostStorage(profileId, mod).catch((error: unknown) => console.warn('[cloud] the storage could not be looked at:', error));
    const account = steamAccount();
    if (account === null || !navigator.onLine) return;
    const profile = await getProfile(profileId);
    if (profile === undefined || (profile.cloud !== undefined && profile.cloud.account !== account)) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const waitOn = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => controller.abort(new DOMException('The cloud took too long.', 'TimeoutError')), silenceMs);
    };
    let here = 0;
    const onData = (fraction: number) => {
        waitOn();
        if (fraction > here) onProgress?.((here = fraction));
    };
    waitOn();
    try {
        const index = await fetchCloudIndex(kindOf(profile), controller.signal);
        waitOn();
        if (index === null) return;
        const owner = keyOf(index);
        if (index.removedProfiles[profile.id] !== undefined) return;
        let there = index.profiles.find((candidate) => candidate.id === profile.id);
        if (there === undefined) {
            const title = profile.title ?? (await getGameData(profile.gamedataId))?.mod;
            if (title === undefined) return;
            there = await putCloudProfile(metaOf(profile, title), controller.signal);
            await updateProfile(profile.id, { cloud: { account: owner }, title });
        }
        await syncSaves(owner, { ...profile, cloud: { account: owner } }, mod, there.saves[mod], 'fetch', controller.signal, onData);
    } catch (error) {
        console.warn('[cloud] not all saves were brought in; playing with the ones here:', error);
    } finally {
        clearTimeout(timeout);
    }
}

/**
 * Sends a running game's new saves to the cloud. Saves the cloud changed
 * meanwhile wait for the next sync from the menus, which merges them.
 * Resolves with whether the cloud is too full for them.
 */
export async function pushSavesForSession(profileId: string, mods: readonly string[]): Promise<boolean> {
    const account = steamAccount();
    if (account === null || !navigator.onLine) return false;
    const profile = await getProfile(profileId);
    if (profile === undefined || profile.cloud?.account !== account) return false;
    let full = false;
    for (const mod of mods) {
        const base = await getBase(profile.id, mod);
        if (base?.account !== account) continue;
        try {
            await syncSaves(account, profile, mod, { rev: base.rev, updatedAt: '', files: { ...base.files, ...base.missing } }, 'send');
        } catch (error) {
            console.warn('[cloud] sending the saves failed; the menus try again:', error);
            full ||= isFull(error);
        }
    }
    return full;
}

/**
 * The saves the cloud keeps of a title TRX plays: for each profile that has any, its
 * newest ones, the newest first. One that did not arrive whole is left out.
 */
export async function newestCloudSaves(title: string): Promise<Uint8Array[][]> {
    const index = await fetchCloudIndex('trx');
    const found: Uint8Array[][] = [];
    for (const profile of index?.profiles ?? []) {
        if (profile.title !== title) continue;
        const files = Object.values(profile.saves).flatMap((saves) => Object.values(saves.files));
        if (files.length === 0) continue;
        const newest = files.sort((a, b) => b.mtime - a.mtime).slice(0, NEWEST_SAVES);
        found.push((await Promise.all(newest.map((file) => fetchSave('trx', file)))).filter((save) => save !== null));
    }
    return found;
}

// ---------------------------------------------------- what the menus show

/** The cloud's entry for a TRCustoms level, if the player added it before. */
export function cloudLevelFor(kind: EngineKind, levelId: number): CloudLevel | undefined {
    return useCloud.getState().known[kind]?.levels.find((level) => level.source.kind === 'trcustoms' && level.source.levelId === levelId);
}
