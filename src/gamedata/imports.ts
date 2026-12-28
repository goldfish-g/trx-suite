// Brings game data into the library: downloads it when it comes from the
// server or a link, reads the archive, and stores each file where the engine
// expects it. Imports run in the background and survive a reload of the
// page: a download carries on from where it stopped.

import { create } from 'zustand';
import { reportUnplayable } from '../custom/api';
import { CONVERTER_VERSION, convertLevel, UnplayableError, type Converted } from '../custom/convert';
import type { EngineNumber } from '../games/catalog';
import { ArchiveError, DamagedArchiveError, readArchive, type ArchiveEntry } from '../lib/archive';
import { requestCloudSync } from '../lib/changes';
import { newId } from '../lib/db';
import { discardPartial, download, usingParts } from '../lib/download';
import { whenNoGame } from '../lib/gameOpen';
import { askToKeepStorage } from '../lib/room';
import { reportInstall } from '../stats/report';
import { reuniteProfiles } from '../profiles/reunite';
import { didNotFit, STORAGE_FULL } from '../lib/noRoom';
import { planLayout } from './layout';
import {
    deleteGameData,
    deleteGameDataFiles,
    getGameData,
    listGameData,
    putGameData,
    putGameDataFile,
    updateGameData,
} from './store';
import type { GameDataLayout, GameDataRecord, GameDataSource, LackingFile } from './types';

export type ImportPhase = 'downloading' | 'unpacking' | 'converting';

export interface ImportProgress {
    phase: ImportPhase;
    done: number;
    total: number | null;
    /** Why the download is waiting, while it retries. */
    notice: string | null;
    /** While converting, what the converter is doing. */
    step?: string;
}

interface ImportsState {
    progress: Record<string, ImportProgress>;
}

/** The progress of every import running in this page. */
export const useImports = create<ImportsState>(() => ({ progress: {} }));

function report(id: string, progress: ImportProgress | null): void {
    useImports.setState((state) => {
        const next = { ...state.progress };
        if (progress === null) delete next[id];
        else next[id] = progress;
        return { progress: next };
    });
}

export interface NewGameData {
    name: string;
    mod: string;
    engine: EngineNumber;
    layout: GameDataLayout;
    source: GameDataSource;
    /** The size the server gives for a download, to show progress early. */
    sizeBytes?: number;
    /** For the level layout, the level the engine starts. */
    startLevel?: string;
    /** Turn the files into a package of the current TRX first, with the TRX Level Converter. */
    convert?: boolean;
    extendsMod?: string;
}

/** What to import from: files at hand, or the source's address. */
export type ImportInput =
    | { kind: 'archive'; blob: Blob }
    | { kind: 'files'; entries: ArchiveEntry[] }
    | { kind: 'download' };

const running = new Map<string, AbortController>();

function resumeKey(id: string): string {
    return `gamedata:${id}`;
}

/** A file of an original game from the server. A music track takes the extension of the file the server has. */
async function fetchOriginalFile(game: string, kind: string, name: string, path: string, signal?: AbortSignal): Promise<ArchiveEntry> {
    let response: Response;
    let blob: Blob;
    try {
        response = await fetch(`/api/original/${game}/${kind}/${encodeURIComponent(name)}`, { signal });
        blob = await response.blob();
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(`The files of the original game this level uses could not be fetched (${name}). Try again when you are online.`);
    }
    if (!response.ok) {
        throw new Error(`The server could not give a file of the original game this level uses (${name}, ${response.status}). Try again later.`);
    }
    const served = response.headers.get('x-file-name') ?? '';
    return { path: kind === 'music' ? path + served.replace(/^[^.]*/, '') : path, size: blob.size, read: async () => blob };
}

/**
 * The files of the original game a converted level uses and does not bring,
 * fetched from the server, which holds the games, so the level plays without
 * the player owning the original. Each goes where the converter asked, in the
 * level's own directory. A level plays without a piece of music or a film,
 * so it comes in without one that cannot be had now (fetchLacking).
 */
async function fetchOriginalFiles(
    converted: Converted,
    mod: string,
    signal: AbortSignal,
    onProgress: (done: number, total: number) => void,
): Promise<{ entries: ArchiveEntry[]; lacks: LackingFile[] }> {
    const { needs } = converted;
    const entries: ArchiveEntry[] = [];
    const lacks: LackingFile[] = [];
    if (needs.length === 0) return { entries, lacks };
    const game = converted.extendsMod !== null && /^tr[123]$/.test(converted.extendsMod) ? converted.extendsMod : `tr${converted.engine}`;
    let done = 0;
    onProgress(0, needs.length);
    for (const { kind, name, to } of needs) {
        signal.throwIfAborted();
        const path = `games/${mod}/${to}`;
        try {
            entries.push(await fetchOriginalFile(game, kind, name, path, signal));
        } catch (error) {
            if (signal.aborted || (kind !== 'music' && kind !== 'fmv')) throw error;
            lacks.push({ game, kind, name, path });
        }
        onProgress(++done, needs.length);
    }
    return { entries, lacks };
}

/** Fetches the music and films levels came in without (GameDataRecord.lacks), as far as they can be had now. */
export async function fetchLacking(): Promise<void> {
    for (const { id, status, lacks = [] } of await listGameData()) {
        if (status !== 'ready') continue;
        for (const { game, kind, name, path } of lacks) {
            const file = await fetchOriginalFile(game, kind, name, path).catch(() => null);
            if (file === null) continue;
            // The level may be gone by now, or have been fetched again.
            const record = await getGameData(id);
            const left = record?.lacks?.filter((lacking) => lacking.path !== path);
            if (record?.status !== 'ready' || left === undefined || left.length === record.lacks?.length) break;
            await putGameDataFile({ gamedataId: id, path: file.path, blob: await file.read() });
            await updateGameData(id, {
                lacks: left.length > 0 ? left : undefined,
                sizeBytes: record.sizeBytes + file.size,
                fileCount: record.fileCount + 1,
            });
        }
    }
}

function describe(error: unknown, { layout }: GameDataRecord): string {
    if (didNotFit(error)) return `${STORAGE_FULL} This ${layout === 'game' ? 'game' : 'level'} does not fit.`;
    return error instanceof Error ? error.message : String(error);
}

/** Fetches and reads the files, and stores them, which makes the record ready. */
async function bringIn(record: GameDataRecord, input: ImportInput, signal: AbortSignal): Promise<void> {
    const { id, source } = record;
    let entries: ArchiveEntry[];
    if (input.kind === 'files') {
        entries = input.entries;
    } else {
        let blob: Blob;
        if (input.kind === 'archive') {
            blob = input.blob;
        } else {
            if (source.kind === 'upload') {
                throw new Error('The upload was interrupted. Choose the files again.');
            }
            blob = await download(source.url, {
                resumeKey: resumeKey(id),
                expectedSize: record.sizeBytes || undefined,
                signal,
                // What does not fit now would not once it is unpacked.
                needsRoom: true,
                onProgress: ({ received, total }) =>
                    report(id, { phase: 'downloading', done: received, total, notice: null }),
                onRetry: ({ waitMs, reason }) =>
                    report(id, {
                        ...(useImports.getState().progress[id] ?? {
                            phase: 'downloading',
                            done: 0,
                            total: null,
                        }),
                        notice: `Connection lost (${reason}). Trying again in ${Math.ceil(waitMs / 1000)} s…`,
                    }),
            });
        }
        // Unpacking waits while a game plays, so it does not hold up the game.
        await whenNoGame(signal);
        report(id, { phase: 'unpacking', done: 0, total: null, notice: null });
        entries = await readArchive(blob);
    }
    // And so does converting, which takes a processor core the game uses.
    await whenNoGame(signal);

    // Levels made for the original games or an older engine become a
    // package of the current TRX first, which also settles their game.
    let target = record;
    let lacks: LackingFile[] = [];
    if (record.convert === true) {
        const converting = (step: string, done = 0, total: number | null = null) =>
            report(id, { phase: 'converting', done, total, notice: null, step });
        converting('Reading the files');
        const converted = await convertLevel(entries, {
            title: record.name,
            modId: record.mod,
            signal,
            onRead: (done, total) => converting('Reading the files', done, total),
            onStep: (step) => converting(step),
        });
        if (converted.notes.length > 0) console.info(`[convert] ${record.name}:\n${converted.notes.join('\n')}`);
        const original = await fetchOriginalFiles(converted, record.mod, signal, (done, total) =>
            converting("Fetching the original game's files", done, total),
        );
        entries = [...converted.entries, ...original.entries];
        lacks = original.lacks;
        target = { ...record, engine: converted.engine, extendsMod: converted.extendsMod ?? undefined };
    }

    const planned = planLayout(entries, target);
    const total = planned.reduce((sum, file) => sum + file.entry.size, 0);
    let done = 0;
    // From here the files from before make way: going back to them is over.
    if (record.replacing !== undefined) await updateGameData(id, { replacing: { ...record.replacing, filesGone: true } });
    await deleteGameDataFiles(id);
    report(id, { phase: 'unpacking', done, total, notice: null });
    for (const file of planned) {
        signal.throwIfAborted();
        const blob = await file.entry.read();
        await putGameDataFile({ gamedataId: id, path: file.path, blob });
        done += file.entry.size;
        report(id, { phase: 'unpacking', done, total, notice: null });
    }

    await updateGameData(id, {
        status: 'ready',
        error: undefined,
        sizeBytes: total,
        fileCount: planned.length,
        engine: target.engine,
        extendsMod: target.extendsMod,
        lacks: lacks.length > 0 ? lacks : undefined,
        convertedWith: record.convert === true ? CONVERTER_VERSION : undefined,
        replacing: undefined,
        reimportError: undefined,
    });
}

async function run(record: GameDataRecord, input: ImportInput, signal: AbortSignal): Promise<void> {
    const { id } = record;
    try {
        try {
            await bringIn(record, input, signal);
        } catch (error) {
            // A download can arrive damaged, and resuming it again would keep
            // the bad bytes. So it starts over, once.
            if (!(error instanceof DamagedArchiveError) || input.kind !== 'download' || signal.aborted) throw error;
            console.warn(`[imports] ${record.name}: ${error.message} Downloading it again.`);
            await discardPartial(resumeKey(id));
            await bringIn(record, input, signal);
        }
        await reuniteProfiles().catch((error: unknown) => console.warn('[profiles] finding their game failed:', error));
        await discardPartial(resumeKey(id));
        // Fetching one again is no new install.
        if (record.replacing === undefined) reportInstall(record);
        // A custom level for the cloud to list, or a game whose profiles the cloud keeps.
        requestCloudSync();
        // Firefox asks the player, who may take their time or never answer: nothing waits for it.
        void askToKeepStorage();
    } catch (error) {
        if (signal.aborted) return;
        console.error(`[imports] ${record.name}:`, error);
        // So the lists can tell others before they download it too.
        if (error instanceof UnplayableError && record.source.kind === 'trcustoms') {
            void reportUnplayable(record.source.levelId, record.source.fileId).catch(() => {});
        }
        // Fetching a level that played again: it stays as it was while its files do.
        const fresh = await getGameData(id).catch(() => undefined);
        if (fresh?.replacing !== undefined && fresh.replacing.filesGone !== true) {
            await discardPartial(resumeKey(id)).catch(() => {});
            await updateGameData(id, {
                status: 'ready',
                error: undefined,
                source: fresh.replacing.source,
                sizeBytes: fresh.replacing.sizeBytes,
                replacing: undefined,
                reimportError: describe(error, record),
            });
            return;
        }
        await deleteGameDataFiles(id).catch(() => {});
        // An archive that cannot be read is no use to a retry, which then downloads afresh.
        // One there is no room for would only keep the room it takes.
        if (error instanceof ArchiveError || didNotFit(error)) await discardPartial(resumeKey(id)).catch(() => {});
        await updateGameData(id, { status: 'failed', error: describe(error, record) });
    } finally {
        running.delete(id);
        report(id, null);
    }
}

function start(record: GameDataRecord, input: ImportInput): void {
    const controller = new AbortController();
    running.set(record.id, controller);
    report(record.id, {
        phase: input.kind === 'download' ? 'downloading' : 'unpacking',
        done: 0,
        total: input.kind === 'download' ? record.sizeBytes || null : null,
        notice: null,
    });
    void usingParts(resumeKey(record.id), () => run(record, input, controller.signal));
}

/** Adds game data to the library and starts bringing in its files. */
export async function importGameData(meta: NewGameData, input: ImportInput): Promise<GameDataRecord> {
    const record: GameDataRecord = {
        id: newId(),
        name: meta.name,
        mod: meta.mod,
        engine: meta.engine,
        layout: meta.layout,
        source: meta.source,
        status: 'importing',
        sizeBytes: meta.sizeBytes ?? 0,
        fileCount: 0,
        startLevel: meta.startLevel,
        convert: meta.convert,
        extendsMod: meta.extendsMod,
        createdAt: new Date().toISOString(),
    };
    await putGameData(record);
    start(record, input);
    return record;
}

/** Tries a failed or stalled download again, from where it stopped. */
export async function retryImport(id: string): Promise<void> {
    if (running.has(id)) return;
    const record = await getGameData(id);
    if (record === undefined || record.source.kind === 'upload') return;
    await updateGameData(id, { status: 'importing', error: undefined });
    start({ ...record, status: 'importing' }, { kind: 'download' });
}

/**
 * Fetches a record's files again, into the same record, so the profiles that
 * play it keep their saves: to convert it again after a fix to the
 * converter, or to bring in a newer version of its archive (`next`). Its
 * files stay until the new ones are ready to take their place, and if the
 * download or the conversion fails, they are kept.
 */
export async function redownloadGameData(id: string, next?: { source: GameDataSource; sizeBytes: number }): Promise<void> {
    if (running.has(id)) return;
    const record = await getGameData(id);
    if (record === undefined || record.source.kind === 'upload' || record.status === 'importing') return;
    const patch: Partial<GameDataRecord> = {
        status: 'importing',
        error: undefined,
        reimportError: undefined,
        source: next?.source ?? record.source,
        // The size of the archive, which the record no longer knows once unpacked.
        sizeBytes: next?.sizeBytes ?? 0,
        // A failed record has no files to go back to.
        replacing: record.status === 'ready' ? { source: record.source, sizeBytes: record.sizeBytes } : undefined,
    };
    await discardPartial(resumeKey(id));
    await updateGameData(id, patch);
    start({ ...record, ...patch }, { kind: 'download' });
}

/**
 * Stops fetching a record's files again. The record keeps the files from
 * before where they are still whole; where they had already made way, it is
 * left failed, to try again. Either way it stays, with its profiles.
 */
export async function cancelRedownload(id: string): Promise<void> {
    running.get(id)?.abort(new DOMException('The download was stopped.', 'AbortError'));
    running.delete(id);
    report(id, null);
    await discardPartial(resumeKey(id));
    const record = await getGameData(id);
    if (record?.replacing === undefined) return;
    if (record.replacing.filesGone !== true) {
        await updateGameData(id, { status: 'ready', source: record.replacing.source, sizeBytes: record.replacing.sizeBytes, replacing: undefined });
    } else {
        await updateGameData(id, { status: 'failed', error: 'Downloading it again was stopped. Try again to finish.', replacing: undefined });
    }
}

/** Removes game data, stopping its import first if one is running. */
export async function removeGameData(id: string): Promise<void> {
    running.get(id)?.abort(new DOMException('The import was cancelled.', 'AbortError'));
    running.delete(id);
    report(id, null);
    await discardPartial(resumeKey(id));
    await deleteGameData(id);
}

export function isImportRunning(id: string): boolean {
    return running.has(id);
}

let resumed = false;

/**
 * Picks up the imports a reload of the page cut short. Downloads carry on;
 * uploads cannot, as the page no longer has the files. The music a level came
 * in without is asked for again too, now and when the device is back online.
 */
export async function resumeInterruptedImports(): Promise<void> {
    // Once per page: the menu shows again after each game, and imports it started run on.
    if (resumed) return;
    resumed = true;
    for (const record of await listGameData()) {
        if (record.status !== 'importing' || running.has(record.id)) continue;
        if (record.source.kind === 'upload') {
            await updateGameData(record.id, {
                status: 'failed',
                error: 'The upload was interrupted. Choose the files again.',
            });
        } else {
            start(record, { kind: 'download' });
        }
    }
    const lacking = () => void fetchLacking().catch((error: unknown) => console.warn('[imports] fetching what levels lack failed:', error));
    window.addEventListener('online', lacking);
    lacking();
}
