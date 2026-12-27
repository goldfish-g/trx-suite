// Runs a profile of a game made with TombEngine: fetches the engine, hands it
// the game's files, and plays until the player leaves. The counterpart of
// engine/session.ts, with the same stages, so both kinds start alike.

import type { SaveNews } from '../engine/keeping';
import type { SessionStage } from '../engine/session';
import { getGameData, listGameDataFiles } from '../gamedata/store';
import type { RetryNotice } from '../lib/download';
import { askToKeepStorageAgain, makeRoom } from '../lib/room';
import { markProfilePlayed, noteStorageMod, profileStoragePath, updateProfile } from '../profiles/store';
import type { TenProfile } from '../profiles/types';
import { playedLabel, startPlayClock } from '../stats/report';
import { isDocument } from './documents';
import { loadTenEngine } from './engine';
import { passEscapeOn } from './escape';
import { TenGameFiles } from './files';
import { openTenStorage, type TenStorage } from './storage';
import type { TombEngineModule } from './types';

/** The game stopped after it had started. */
export class TenGameStoppedError extends Error {
    /** The save to go on from, or null without one. */
    readonly save: string | null;

    constructor(message: string, save: string | null) {
        super(message);
        this.name = 'TenGameStoppedError';
        this.save = save;
    }
}

export interface TenSessionOptions {
    profile: TenProfile;
    /** The save to go on from after the game stopped, 'none' to start again. The game then starts by itself. */
    resume?: string;
    canvas: HTMLCanvasElement;
    signal: AbortSignal;
    onStage(stage: SessionStage): void;
    onRetry(notice: RetryNotice): void;
    /** A save the player made is not on the device, or is after all. */
    onSaveNews(news: SaveNews): void;
}

/** How large each game's 3D scene was drawn last, in percent, to begin with next time. */
const SCALES_KEY = 'trx-suite:ten-scene-scales';
const SCALE_STAT = 24;
const SCALE_EVERY_MS = 5000;

function sceneScales(): Record<string, number> {
    try {
        return JSON.parse(localStorage.getItem(SCALES_KEY) ?? '{}') as Record<string, number>;
    } catch {
        return {};
    }
}

function rememberScale(mod: string, percent: number): void {
    const scales = sceneScales();
    if (percent <= 0 || scales[mod] === percent) return;
    try {
        localStorage.setItem(SCALES_KEY, JSON.stringify({ ...scales, [mod]: percent }));
    } catch {
        // The engine finds it again, then.
    }
}

/** Plays a profile, and resolves once the player has left the game. */
export async function runTenSession({ profile, resume, canvas, signal, onStage, onRetry, onSaveNews }: TenSessionOptions): Promise<void> {
    const own = await getGameData(profile.gamedataId);
    const stored = own?.engineKind === 'ten' && own.status === 'ready' && own.filesIn !== undefined ? await listGameDataFiles(own.filesIn) : [];
    const kept = stored.filter((file) => !isDocument(file.path));
    if (own === undefined || kept.length === 0) throw new Error('The game data for this profile is not ready. Check the library.');

    onStage({ kind: 'engine', received: 0, total: null });
    const loaded = await loadTenEngine({
        signal,
        onRetry,
        onProgress: ({ received, total }) => onStage({ kind: 'engine', received, total }),
    });
    signal.throwIfAborted();

    onStage({ kind: 'starting' });
    let engine: TombEngineModule | null = null;
    let storage: TenStorage | null = null;
    // Whether the engine runs the game, past which its end is the player leaving, or a fault.
    let playing = false;
    let end!: () => void;
    let fail!: (error: unknown) => void;
    const ended = new Promise<void>((resolve, reject) => {
        end = resolve;
        fail = reject;
    });
    // Heard as soon as it fails, though it is awaited only once the game runs.
    ended.catch(() => {});
    const stopped = (message: string) => {
        console.error(`[engine] ${message}`);
        fail(playing ? new TenGameStoppedError(message, storage?.newestSave() ?? null) : new Error(message));
    };

    const gameRoot = `/games/${own.mod}`;
    const files = new TenGameFiles(() => engine!.FS, gameRoot, kept, fail);
    engine = await Promise.race([
        loaded.create({
            canvas,
            locateFile: (name) => name,
            instantiateWasm: (imports, done) => void loaded.instantiate(imports).then(({ instance, module }) => done(instance, module), fail),
            getPreloadedPackage: () => loaded.data,
            tenWebVideoUrl: files.videoUrl,
            tenWebFetchFile: files.fetch,
            tenWebReleaseFile: files.release,
            tenWebFirstSceneScale: sceneScales()[own.mod] ?? 0,
            print: (text) => console.log(text),
            printErr: (text) => {
                console.warn(text);
                // One of its threads fell, the one the game runs in among them: nothing moves after that.
                if (text.startsWith('worker sent an error!')) stopped('The engine stopped working.');
            },
            onAbort: () => stopped('The engine stopped working.'),
            onEngineError: (message) => stopped(message),
            onEngineExit: end,
        }),
        // It only ever fails here; the engine has nothing to end yet.
        ended.then(() => Promise.reject(new Error('The engine ended before it started.'))),
    ]);
    signal.throwIfAborted();

    const started = engine;
    // The browser takes the graphics away where memory runs short; the engine cannot go on without.
    const onLost = () => stopped('The browser took away the graphics.');
    canvas.addEventListener('webglcontextlost', onLost);
    const onHide = () => {
        if (document.visibilityState === 'hidden') void storage?.keepNow();
    };
    document.addEventListener('visibilitychange', onHide);
    let stopClock = null as (() => void) | null;
    let stopEscape = null as (() => void) | null;
    let scaleTimer: ReturnType<typeof setInterval> | undefined;
    try {
        const mod = profile.mod;
        await noteStorageMod(profile.id, mod);
        storage = await openTenStorage(started, {
            profileId: profile.id,
            path: profileStoragePath(profile.id, mod),
            gameRoot,
            onSaved: () => {
                if (profile.saved !== true) void updateProfile(profile.id, { saved: true });
            },
            makeRoom: () => makeRoom(`/ten-engines/${loaded.version}/`),
            onSaveNews,
        });
        await files.placeStart(signal, (done, total) => onStage({ kind: 'files', done, total }));
        await updateProfile(profile.id, { engineVersion: loaded.version });
        await markProfilePlayed(profile.id);
        if (resume === undefined) {
            await Promise.race([ended, new Promise<void>((resolve) => onStage({ kind: 'gate', pass: resolve }))]);
        }
        signal.throwIfAborted();
        onStage({ kind: 'starting' });
        playing = true;
        started.callMain(['-gamedir', gameRoot, ...(resume !== undefined && /^\d+$/.test(resume) ? ['-load', resume] : [])]);
        await Promise.race([ended, firstFrame(started, signal)]);
        onStage({ kind: 'running' });
        stopClock = startPlayClock(playedLabel(own, mod));
        stopEscape = passEscapeOn(() => started._TENWebGetFrameCount());
        void askToKeepStorageAgain();
        loaded.cacheForNextStart();
        scaleTimer = setInterval(() => rememberScale(own.mod, Math.round(started._TENWebGetFrameStat(SCALE_STAT) * 100)), SCALE_EVERY_MS);
        await ended;
    } finally {
        canvas.removeEventListener('webglcontextlost', onLost);
        document.removeEventListener('visibilitychange', onHide);
        clearInterval(scaleTimer);
        stopClock?.();
        stopEscape?.();
        // What stopped may still be heard.
        void started.SDL3?.audioContext?.suspend().catch(() => {});
        await storage?.keepNow();
    }
}

/** Resolves once the game shows its first picture. */
function firstFrame(engine: TombEngineModule, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const look = () => {
            if (signal.aborted || engine._TENWebGetFrameCount() > 0) resolve();
            else requestAnimationFrame(look);
        };
        look();
    });
}
