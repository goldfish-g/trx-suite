import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pullSavesForSession } from '../cloud/sync';
import { UnplayableError } from '../custom/convert';
import type { SessionStage } from '../engine/session';
import type { TenProfile } from '../profiles/types';
import { runTenSession } from './session';

const engine = { callMain: vi.fn(), _TENWebGetFrameCount: () => 1, _TENWebGetFrameStat: () => 1, _TENWebWasMemoryRefused: () => refused };
/** Whether the browser refused the engine memory. */
let refused = 0;
let onEngineExit: () => void;
let onEngineError: (message: string) => void;
let onAbort: () => void;
let onFileFailed: (error: unknown) => void;
let gameflow = '';
/** Whether the saves are on the device in the end. */
let keeping: Promise<boolean>;
const push = vi.fn(async () => {});

vi.mock('../cloud/sync', () => ({ pullSavesForSession: vi.fn() }));
vi.mock('../cloud/pushing', () => ({ createPushing: () => ({ now: () => push(), soon: () => {} }) }));
vi.mock('../gamedata/store', () => ({
    getGameData: async () => ({ engineKind: 'ten', status: 'ready', filesIn: 'g', mod: 'custom-t-7' }),
    listGameDataFiles: async () => [{ path: 'Scripts/Gameflow.lua', blob: new Blob([gameflow]) }],
}));
vi.mock('../lib/room', () => ({ askToKeepStorageAgain: async () => {}, makeRoom: async () => {} }));
vi.mock('../profiles/store', () => ({ markProfilePlayed: async () => {}, noteStorageMod: async () => {}, profileStoragePath: () => '/profiles/ten-p1/custom-t-7', updateProfile: async () => {} }));
vi.mock('../stats/report', () => ({ playedLabel: () => ({}), startPlayClock: () => () => {} }));
vi.mock('./escape', () => ({ passEscapeOn: () => () => {} }));
vi.mock('./files', () => ({
    TenGameFiles: class {
        constructor(...[, , , onFailed]: [unknown, unknown, unknown, (error: unknown) => void]) {
            onFileFailed = onFailed;
        }
        placeStart = async () => {};
    },
}));
vi.mock('./storage', () => ({ openTenStorage: async () => ({ keepNow: () => keeping, newestSave: () => null }) }));
vi.mock('./engine', () => ({
    loadTenEngine: async () => ({
        version: '2.0.2',
        cacheForNextStart: () => {},
        create: async (options: { onEngineExit: () => void; onEngineError: (message: string) => void; onAbort: () => void }) => {
            ({ onEngineExit, onEngineError, onAbort } = options);
            return engine;
        },
    }),
}));

/** Plays until the game shows its first picture, and leaves, or ends otherwise. What the player saw on the way. */
async function play(resume?: string, onSaving: (kept: Promise<boolean>) => void = () => {}, end = () => onEngineExit()): Promise<SessionStage[]> {
    const stages: SessionStage[] = [];
    await runTenSession({
        profile: { id: 'ten-p1', mod: 'custom-t-7', gamedataId: 'g', saved: true } as TenProfile,
        resume,
        canvas: new EventTarget() as HTMLCanvasElement,
        signal: new AbortController().signal,
        onStage: (stage) => {
            stages.push(stage);
            if (stage.kind === 'gate') stage.pass();
            if (stage.kind === 'running') end();
        },
        onRetry: () => {},
        onSaveNews: () => {},
        onSaving,
    });
    return stages;
}
const gates = (stages: SessionStage[]) => stages.flatMap((stage) => (stage.kind === 'gate' ? [stage.newerInCloud] : []));

beforeEach(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    engine.callMain.mockClear();
    push.mockClear();
    refused = 0;
    keeping = Promise.resolve(false);
    gameflow = 'level.loadScreenFile = "Screens/Load.png"';
});

describe('a game made with TombEngine', () => {
    it.each([true, false])('tells before the start whether newer saves are still in the cloud: %s', async (newer) => {
        vi.mocked(pullSavesForSession).mockResolvedValue(newer);
        expect(gates(await play())).toEqual([newer]);
    });

    it('goes on by itself after it stopped, but for newer saves in the cloud', async () => {
        vi.mocked(pullSavesForSession).mockResolvedValue(false);
        expect(gates(await play('3'))).toEqual([]);
        vi.mocked(pullSavesForSession).mockResolvedValue(true);
        expect(gates(await play('3'))).toEqual([true]);
        expect(engine.callMain.mock.lastCall?.[0]).toEqual(expect.arrayContaining(['-load', '3']));
    });

    it('says why it does not start when it needs its own engine, and fetches none', async () => {
        gameflow += '\nlocal level = Level.new()\nlevel.loadScreenFileFR = "Screens/LoadFR.png"';
        await expect(play()).rejects.toThrow(new UnplayableError('This game only runs in an engine its author changed for it.'));
        expect(engine.callMain).not.toHaveBeenCalled();
    });

    it('says why it does not start when it was made for a newer TombEngine, and fetches none', async () => {
        gameflow += '\nFlow.EnableMultiplayer(true)';
        await expect(play()).rejects.toThrow(new UnplayableError('This game was made for a newer TombEngine than the one in Tombs Nexus.'));
        expect(engine.callMain).not.toHaveBeenCalled();
    });

    it('shows how much of the saves has come', async () => {
        vi.mocked(pullSavesForSession).mockImplementation(async (_id, _mod, onProgress) => {
            onProgress?.(0.5);
            return false;
        });
        expect(await play()).toContainEqual({ kind: 'cloud', fraction: 0.5 });
    });

    it('ends once the saves are on the device, says so meanwhile, and only then sends them to the cloud', async () => {
        vi.mocked(pullSavesForSession).mockResolvedValue(false);
        let keep!: (kept: boolean) => void;
        keeping = new Promise((resolve) => (keep = resolve));
        const saving = vi.fn();
        let over = false;
        const game = play(undefined, saving).then(() => (over = true));
        await vi.waitFor(() => expect(saving).toHaveBeenCalledOnce());
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect([over, push.mock.calls.length]).toEqual([false, 0]);
        keep(true);
        await game;
        expect(push).toHaveBeenCalledOnce();
        expect(await saving.mock.lastCall![0]).toBe(true);
    });

    it('sends nothing to the cloud that is not on the device', async () => {
        vi.mocked(pullSavesForSession).mockResolvedValue(false);
        await play();
        expect(push).not.toHaveBeenCalled();
    });

    it('says that the device ran out of memory when that stopped it', async () => {
        vi.mocked(pullSavesForSession).mockResolvedValue(false);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const memory = expect.objectContaining({ name: 'TenGameStoppedError', message: 'This device ran out of memory.' });
        const none = () => {};
        await expect(play(undefined, none, () => onAbort())).rejects.toEqual(expect.objectContaining({ message: 'The engine stopped working.' }));
        await expect(play(undefined, none, () => onFileFailed(new RangeError('Array buffer allocation failed')))).rejects.toEqual(memory);
        refused = 1;
        await expect(play(undefined, none, () => onAbort())).rejects.toEqual(memory);
    });

    it('does not say that it saves when the game stopped by itself', async () => {
        vi.mocked(pullSavesForSession).mockResolvedValue(false);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const saving = vi.fn();
        await expect(play(undefined, saving, () => onEngineError('It broke.'))).rejects.toThrow('It broke.');
        expect(saving).not.toHaveBeenCalled();
    });
});
