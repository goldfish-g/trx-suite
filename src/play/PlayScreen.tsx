import { useEffect, useRef, useState, type RefObject } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { UnplayableError } from '../custom/convert';
import { checkBrowserSupport, runSession, type SessionStage } from '../engine/session';
import type { SaveNews } from '../engine/keeping';
import { EngineStoppedError } from '../engine/stopped';
import { redownloadGameData } from '../gamedata/imports';
import { DamagedGameDataError, getGameData } from '../gamedata/store';
import { KEYS, pushLayer } from '../input/controller';
import type { RetryNotice } from '../lib/download';
import { isOutOfMemory, OUT_OF_MEMORY } from '../lib/memory';
import { getProfile } from '../profiles/store';
import { runTenSession, TenGameStoppedError } from '../ten/session';
import { formatBytes } from '../ui/format';
import { GameText } from '../ui/GameText';
import { ProgressBar } from '../ui/ProgressBar';
import { Prompt, PromptBar } from '../ui/Prompt';
import { useStorageFullNote } from '../ui/StorageFull';
import { letFirefoxForgetGame } from './leftGames';
import { onMac, releaseMacKeys } from './macKeys';
import { gameHost, leaveGame, reloadOutdatedHost } from './pages';
import { SAVE_NOTE_MS, SAVING_AFTER_MS, SaveNote } from './SaveNote';

/** A way out of an error, beside trying again. */
interface Repair {
    label: string;
    run(): void;
}

type ScreenState = SessionStage | { kind: 'loading' } | { kind: 'error'; heading?: string; message: string; repair?: Repair; /** Trying again cannot help. */ final?: boolean };

/**
 * What to tell the player about a game whose stored files read back damaged,
 * and the way to mend them: downloading it again, which keeps its profiles
 * and saves, for a game that came from a download.
 */
async function damagedFiles(error: DamagedGameDataError): Promise<{ message: string; repair?: Repair }> {
    console.error(error);
    const record = await getGameData(error.gamedataId);
    const what = `The files of ${record?.name ?? 'this game'} came back damaged from this browser's storage, where an earlier version of Tombs Nexus put them.`;
    if (record === undefined || record.source.kind === 'upload') {
        return { message: `${what} In the menu, remove the game's files from this device and add them again. Profiles and saves stay.` };
    }
    return {
        message: `${what} Downloading the game again mends them. Profiles and saves stay.`,
        repair: {
            label: 'Download again',
            run: () => {
                const host = gameHost();
                if (host !== null) host.redownload(record.id);
                else void redownloadGameData(record.id).then(leaveGame);
            },
        },
    };
}

const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

/**
 * Fills the screen on phones and tablets, sideways when the device allows:
 * the whole app's page, which this game's frame covers, or else the frame.
 */
async function enterFullscreen(): Promise<void> {
    const host = gameHost();
    if (host !== null) {
        try {
            await host.enterFullscreen();
            return;
        } catch {
            // The frame on its own, then.
        }
    }
    try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        await (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape');
    } catch {
        // The game plays the same in a window.
    }
}

/** Back to the menu (see pages.ts). */
function leave(): void {
    leaveGame();
}

/** Starts the game from the gate, full screen on a phone. */
function start(pass: () => void): void {
    if (isTouchDevice()) void enterFullscreen();
    pass();
}

export function PlayScreen() {
    const { profileId } = useParams<{ profileId: string }>();
    const [search] = useSearchParams();
    // Another game the player switched to in the engine, which this page plays instead of the profile's own.
    const mod = search.get('mod') ?? undefined;
    // Going on after a TombEngine game stopped (ten/session.ts).
    const resume = search.get('resume') ?? undefined;
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [state, setState] = useState<ScreenState>({ kind: 'loading' });
    const [notice, setNotice] = useState<string | null>(null);
    const [saveNews, setSaveNews] = useState<{ kind: SaveNews } | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        // The step the game was at, for an error to say where it happened.
        let step: SessionStage | { kind: 'loading' } = { kind: 'loading' };
        // Until when the player has to read that a save is not kept.
        let readUntil = 0;
        // What the player last heard of a save on the device.
        let heard: SaveNews | null = null;
        const tell = (kind: SaveNews) => {
            if (controller.signal.aborted) return;
            if (kind !== 'cloudFull') {
                heard = kind;
                readUntil = kind === 'kept' ? 0 : Date.now() + SAVE_NOTE_MS;
            }
            setSaveNews({ kind });
        };
        let slow: ReturnType<typeof setTimeout> | undefined;
        /** The game is over and its saves are safe, or lost. */
        const leaveOnceRead = async () => {
            clearTimeout(slow);
            setSaving(false);
            // Never less than 0: a browser takes the time as 32 bits, which can make a negative one days long.
            await new Promise((resolve) => setTimeout(resolve, Math.max(0, readUntil - Date.now())));
            leave();
        };
        const fail = (message: string) => {
            if (!controller.signal.aborted) setState({ kind: 'error', message });
        };
        (async () => {
            // The page above, left open across an update, becomes this build first.
            if (reloadOutdatedHost()) return;
            const unsupported = checkBrowserSupport();
            if (unsupported !== null) return fail(unsupported);
            letFirefoxForgetGame();
            const profile = profileId === undefined ? undefined : await getProfile(profileId);
            if (profile === undefined) return fail('This profile does not exist any more.');
            document.title = `${profile.name} · Tombs Nexus`;
            gameHost()?.setTitle(document.title);
            const common = {
                canvas: canvasRef.current!,
                signal: controller.signal,
                onStage: (stage: SessionStage) => {
                    step = stage;
                    setNotice(null);
                    setState(stage);
                },
                onRetry: ({ waitMs, reason }: RetryNotice) =>
                    setNotice(`Connection lost (${reason}). Trying again in ${Math.ceil(waitMs / 1000)} s…`),
                onSaveNews: tell,
                onSaving: (kept: Promise<boolean>) => {
                    // The game's picture is gone and the menu is not there yet.
                    slow = setTimeout(() => setSaving(true), SAVING_AFTER_MS);
                    // A save that is still not kept is lost now: the player hears it again, unless it is on the screen.
                    void kept.then((safe) => {
                        if (!safe && heard !== null && heard !== 'kept' && Date.now() >= readUntil) tell(heard);
                    });
                },
            };
            if (profile.engineKind === 'ten') {
                await runTenSession({ ...common, profile, resume });
                await leaveOnceRead();
                return;
            }
            await runSession({
                ...common,
                profile,
                mod,
                // A fresh frame, with a fresh engine, for each game, as for each session.
                onSwitchMod: (next) => {
                    const url = next === profile.mod ? `/play/${profile.id}` : `/play/${profile.id}?mod=${encodeURIComponent(next)}`;
                    const host = gameHost();
                    if (host !== null) host.switchTo(url);
                    else location.replace(url);
                },
            });
            await leaveOnceRead();
        })().catch(async (error: unknown) => {
            if (controller.signal.aborted) return;
            if (error instanceof DamagedGameDataError) {
                const { message, repair } = await damagedFiles(error);
                if (!controller.signal.aborted) setState({ kind: 'error', message, repair });
                return;
            }
            console.error(error);
            if (error instanceof TenGameStoppedError) {
                const { message, save } = error;
                const repair = { label: save === null ? 'Start again' : 'Go on', run: () => location.replace(`${location.pathname}?resume=${save ?? 'none'}`) };
                setState({ kind: 'error', heading: 'The game stopped', message, repair });
                return;
            }
            if (!(error instanceof Error)) return fail(String(error));
            if (isOutOfMemory(error)) return setState({ kind: 'error', heading: step.kind === 'running' ? 'The game stopped' : undefined, message: OUT_OF_MEMORY });
            if (error instanceof EngineStoppedError) return fail(error.message);
            if (error instanceof UnplayableError) return setState({ kind: 'error', message: error.message, final: true });
            // The kind of error and the step tell more than a browser's message alone.
            fail(`${error.message} (${error.name}, at "${describeStage(step).heading}")`);
        });
        return () => controller.abort();
    }, [profileId, mod, resume]);

    // The engine hears keys only while the canvas has focus, which nothing
    // gives it once the start button goes. Focus it whenever the game runs,
    // and take it back if a key lands anywhere else, but for the field
    // TombEngine shows while a game asks for text, which is beside it.
    const running = state.kind === 'running';
    useEffect(() => {
        if (!running) return;
        const canvas = canvasRef.current!;
        const focus = () => {
            const focused = document.activeElement;
            if (focused !== canvas && focused?.closest('#tenWebTextEntry') == null) canvas.focus({ preventScroll: true });
        };
        focus();
        window.addEventListener('keydown', focus, true);
        window.addEventListener('focus', focus);
        return () => {
            // The engine keeps the pointer to itself while it runs, which would leave none for the buttons shown after it.
            document.exitPointerLock?.();
            window.removeEventListener('keydown', focus, true);
            window.removeEventListener('focus', focus);
        };
    }, [running]);

    // It would hold some keys down for good on a Mac.
    useEffect(() => (running && onMac() ? releaseMacKeys(canvasRef.current!) : undefined), [running]);

    // Until the game runs, the overlay is a layer of prompts: (A) starts, (B)
    // goes back to the menu. Once it runs, every key and button is the engine's.
    const overlayRef = useRef<HTMLDivElement>(null);
    const pass = state.kind === 'gate' ? state.pass : null;
    useEffect(() => {
        if (running) return;
        return pushLayer({
            root: () => overlayRef.current,
            keepFocus: false,
            onAction: (action) => {
                if (action === 'back') {
                    leave();
                    return true;
                }
                // Any button starts the game, as a tap does.
                if (pass !== null) {
                    start(pass);
                    return true;
                }
                return false;
            },
        });
    }, [running, pass]);
    // Keys that are no menu action start it too.
    useEffect(() => {
        if (pass === null) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key] !== undefined) return;
            start(pass);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [pass]);

    return (
        <div className="play">
            <canvas
                ref={canvasRef}
                id="canvas"
                className="play__canvas"
                tabIndex={-1}
                onContextMenu={(event) => event.preventDefault()}
            />
            <Overlay state={state} notice={notice} rootRef={overlayRef} />
            <SaveNote news={saveNews} saving={saving && running} />
        </div>
    );
}

export function Overlay({ state, notice, rootRef }: { state: ScreenState; notice: string | null; rootRef: RefObject<HTMLDivElement | null> }) {
    const waiting = useStorageFullNote();
    switch (state.kind) {
        case 'running':
            return null;
        case 'gate':
            return (
                <div className="play__overlay play__gate" ref={rootRef} onClick={() => start(state.pass)}>
                    <div className="play__panel">
                        <GameText text="Ready" className="play__gate-title" />
                        {state.newerInCloud && <p className="play__error">Newer saves are still in the cloud.</p>}
                        <PromptBar className="play__prompts">
                            <Prompt action="confirm" label="Start" variant="primary" global onPress={() => start(state.pass)} />
                            <Prompt action="back" label="Back to the menu" global onPress={leave} />
                        </PromptBar>
                    </div>
                </div>
            );
        case 'error':
            return (
                <div className="play__overlay" ref={rootRef}>
                    <div className="play__panel">
                        <h1 className="play__heading">
                            <GameText text={state.heading ?? 'The game could not start'} />
                        </h1>
                        <p className="play__error">{state.message}</p>
                        <PromptBar className="play__prompts">
                            {state.repair !== undefined ? (
                                <Prompt action="confirm" label={state.repair.label} variant="primary" global onPress={state.repair.run} />
                            ) : state.final === true ? null : (
                                <Prompt action="confirm" label="Try again" variant="primary" global onPress={() => location.reload()} />
                            )}
                            <Prompt action="back" label="Back to the menu" global onPress={leave} />
                        </PromptBar>
                    </div>
                </div>
            );
        default: {
            const { heading, fraction, detail } = describeStage(state);
            return (
                <div className="play__overlay" ref={rootRef}>
                    <div className="play__panel">
                        <h1 className="play__heading">
                            <GameText text={heading} />
                        </h1>
                        <ProgressBar fraction={fraction} label={waiting ?? notice ?? detail} />
                        <PromptBar className="play__prompts">
                            <Prompt action="back" label="Back to the menu" global onPress={leave} />
                        </PromptBar>
                    </div>
                </div>
            );
        }
    }
}

function describeStage(state: SessionStage | { kind: 'loading' }): {
    heading: string;
    fraction: number | null;
    detail?: string;
} {
    switch (state.kind) {
        case 'engine':
            return {
                heading: 'Downloading the engine',
                fraction: state.total ? state.received / state.total : null,
                detail:
                    state.total !== null
                        ? `${formatBytes(state.received)} of ${formatBytes(state.total)}`
                        : formatBytes(state.received),
            };
        case 'starting':
            return { heading: 'Starting the engine', fraction: null };
        case 'gate':
        case 'running':
            return { heading: 'Playing', fraction: null };
        case 'cloud':
            return { heading: 'Bringing in your saves', fraction: state.fraction ?? null, detail: 'From the cloud' };
        case 'files':
            return {
                heading: 'Loading the game',
                fraction: state.total > 0 ? state.done / state.total : null,
                detail: `${formatBytes(state.done)} of ${formatBytes(state.total)}`,
            };
        default:
            return { heading: 'Opening the profile', fraction: null };
    }
}
