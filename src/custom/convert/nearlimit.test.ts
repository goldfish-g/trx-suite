// The engines for Tomb Raider I do not agree on how near to the camera they
// still draw. A pillar between it and Lara is open in one and fills the screen
// in another, so a game keeps what the engine it came with did.
import { describe, expect, it } from 'vitest';
import { keepNearLimit } from '../../../converter/client/src/converter/nearlimit.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const mod = 'custom-1';
const file = (path: string, content: string | Uint8Array = ''): MappedFile => ({ path, data: typeof content === 'string' ? encoder.encode(content) : content });
const wide = (text: string): number[] => [...text].flatMap((c) => [c.charCodeAt(0), 0]);
/** An engine's program, which states its version as Windows programs do. */
const engine = (name: string, version: string): MappedFile => file(name, Uint8Array.from([...wide('MZ\0ProductVersion\0'), ...wide(`${version}\0`)]));

const FLOW = file('Game/cfg/TR1X_gameflow.json5', '{}');
const TOMBATI = file('Game/tombati.exe', 'MZ');
/** The changes it makes to the program stand in it like this. */
const GLRAGE = file('Game/glrage.dll', 'MZ patches\0\0' + '0A\0\0' + '7F\0\0' + 'patch.draw_distance_override');

/** The limit the game flow has afterwards. */
function limit(gameVersion: number, upload: MappedFile[], flow: object = { levels: [] }): unknown {
    const own = file(`games/${mod}/gameflow.json5`, JSON.stringify(flow));
    const notes = keepNearLimit([own], mod, gameVersion, upload);
    const after = JSON.parse(new TextDecoder().decode(own.data)) as { near_limit?: number };
    expect(notes).toHaveLength(after.near_limit === undefined ? 0 : 1);
    return after.near_limit;
}

describe('how near to the camera a Tomb Raider I game draws', () => {
    it('is as far as with GLRage where the game comes with TombATI and that', () => {
        expect(limit(1, [TOMBATI, GLRAGE])).toBe(127);
        // The program without it draws nearer than TRX, which nobody can see.
        expect(limit(1, [TOMBATI])).toBeUndefined();
        expect(limit(1, [TOMBATI, file('Game/glrage.dll', 'MZ patches')])).toBeUndefined();
        expect(limit(1, [file('Game/tomb.exe', 'MZ'), GLRAGE])).toBeUndefined();
    });

    it('is the same with Tomb1Main and with TR1X before 4.7 (TRCustoms 3639)', () => {
        for (const [name, version] of [['Tomb1Main.exe', '2.0'], ['Tomb1Main.exe', '2.7-37-g71cc715'], ['Tomb1Main.exe', 'T1M 2.16'], ['TR1X.exe', 'TR1X 3.1.1'], ['TR1X.exe', 'TR1X 4.6.1']]) {
            expect(limit(1, [FLOW, engine(`Game/${name}`, version!)]), version).toBe(127);
        }
    });

    it('is TRX\'s own with everything later, and where nothing says what the game came with', () => {
        for (const version of ['TR1X 4.7', 'TR1X 4.15.1', 'TRX 1.0', 'TRX 1.13']) {
            expect(limit(1, [FLOW, engine('Game/TR1X.exe', version)]), version).toBeUndefined();
        }
        expect(limit(1, [FLOW, engine('Game/TRX.exe', '1.5')])).toBeUndefined();
        expect(limit(1, [FLOW, file('Game/TR1X.exe', 'MZ')])).toBeUndefined();
        expect(limit(1, [FLOW])).toBeUndefined();
        expect(limit(1, [file('Game/level1.phd')])).toBeUndefined();
        // An old program beside a later engine is not the one it is played with. Beside the game flow alone it is (TRCustoms 3346).
        expect(limit(1, [FLOW, TOMBATI, GLRAGE, engine('Game/TR1X.exe', 'TR1X 4.8')])).toBeUndefined();
        expect(limit(1, [FLOW, TOMBATI, GLRAGE])).toBe(127);
    });

    it('was never different in Tomb Raider II and III', () => {
        expect(limit(2, [engine('Game/TR2X.exe', 'TR2X 0.5'), FLOW])).toBeUndefined();
        expect(limit(3, [TOMBATI, GLRAGE])).toBeUndefined();
    });
});
