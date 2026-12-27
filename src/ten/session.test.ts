import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pullSavesForSession } from '../cloud/sync';
import { UnplayableError } from '../custom/convert';
import type { SessionStage } from '../engine/session';
import type { TenProfile } from '../profiles/types';
import { runTenSession } from './session';

const engine = { callMain: vi.fn(), _TENWebGetFrameCount: () => 1, _TENWebGetFrameStat: () => 1 };
let onEngineExit: () => void;
let gameflow = '';

vi.mock('../cloud/sync', () => ({ pullSavesForSession: vi.fn() }));
vi.mock('../cloud/pushing', () => ({ createPushing: () => ({ now: async () => {}, soon: () => {} }) }));
vi.mock('../gamedata/store', () => ({
    getGameData: async () => ({ engineKind: 'ten', status: 'ready', filesIn: 'g', mod: 'custom-t-7' }),
    listGameDataFiles: async () => [{ path: 'Scripts/Gameflow.lua', blob: new Blob([gameflow]) }],
}));
vi.mock('../lib/room', () => ({ askToKeepStorageAgain: async () => {}, makeRoom: async () => {} }));
vi.mock('../profiles/store', () => ({ markProfilePlayed: async () => {}, noteStorageMod: async () => {}, profileStoragePath: () => '/profiles/ten-p1/custom-t-7', updateProfile: async () => {} }));
vi.mock('../stats/report', () => ({ playedLabel: () => ({}), startPlayClock: () => () => {} }));
vi.mock('./escape', () => ({ passEscapeOn: () => () => {} }));
vi.mock('./files', () => ({ TenGameFiles: class { placeStart = async () => {}; } }));
vi.mock('./storage', () => ({ openTenStorage: async () => ({ keepNow: async () => false }) }));
vi.mock('./engine', () => ({
    loadTenEngine: async () => ({
        version: '2.0.2',
        cacheForNextStart: () => {},
        create: async (options: { onEngineExit: () => void }) => {
            onEngineExit = options.onEngineExit;
            return engine;
        },
    }),
}));

/** Plays until the game shows its first picture, and leaves. What the player saw on the way. */
async function play(resume?: string): Promise<SessionStage[]> {
    const stages: SessionStage[] = [];
    await runTenSession({
        profile: { id: 'ten-p1', mod: 'custom-t-7', gamedataId: 'g', saved: true } as TenProfile,
        resume,
        canvas: new EventTarget() as HTMLCanvasElement,
        signal: new AbortController().signal,
        onStage: (stage) => {
            stages.push(stage);
            if (stage.kind === 'gate') stage.pass();
            if (stage.kind === 'running') onEngineExit();
        },
        onRetry: () => {},
        onSaveNews: () => {},
    });
    return stages;
}
const gates = (stages: SessionStage[]) => stages.flatMap((stage) => (stage.kind === 'gate' ? [stage.newerInCloud] : []));

beforeEach(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    engine.callMain.mockClear();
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
        gameflow += '\nlevel.loadScreenFileFR = "Screens/LoadFR.png"';
        await expect(play()).rejects.toThrow(new UnplayableError('This game only runs in an engine its author changed for it.'));
        expect(engine.callMain).not.toHaveBeenCalled();
    });

    it('shows how much of the saves has come', async () => {
        vi.mocked(pullSavesForSession).mockImplementation(async (_id, _mod, onProgress) => {
            onProgress?.(0.5);
            return false;
        });
        expect(await play()).toContainEqual({ kind: 'cloud', fraction: 0.5 });
    });
});
