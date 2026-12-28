// The special moves a builder gave Lara, such as the scene a level begins with,
// which TRX's own list of them would replace.
import { describe, expect, it } from 'vitest';
import { processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { readTrxMoves, type Move } from '../../../converter/client/src/converter/laramoves.ts';
import { keepSpecialMoves, LARA_EXTRA } from '../../../converter/client/src/converter/specialmoves.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';
import { LARA_SPECIAL_MOVES as TR2_SET } from '../../../converter/client/src/templates/base/lara_extra_tr2.ts';
import { LARA_SPECIAL_MOVES as TR3_SET } from '../../../converter/client/src/templates/base/lara_extra_tr3.ts';
import { changed, level } from './movelevel.ts';

const mod = 'custom-scene';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const trxMoves = (game: 2 | 3): Move[] => readTrxMoves(Uint8Array.from(atob(game === 2 ? TR2_SET : TR3_SET), (c) => c.charCodeAt(0)))!.moves;

/** The special moves of a level by the original's numbers, each made from one of TRX's, with the way to them from the first. */
function moves(game: 2 | 3, own: [number, Move][]): Move[] {
    const [start] = trxMoves(game);
    return [{ ...start!, changes: own.map(([goal], i) => ({ goal, ranges: [{ from: 0, to: 1, move: i + 1, frame: 0 }] })) }, ...own.map(([state, move]) => ({ ...move, state }))];
}

async function convert(game: 2 | 3, levels: (Uint8Array | null)[], original = true, start: number | null = null) {
    const names = levels.map((_, i) => `level${i + 1}.tr2`);
    const files: MappedFile[] = levels.flatMap((data, i) => (data ? [{ path: `games/${mod}/levels/${names[i]}`, data }] : []));
    files.push({ path: `games/${mod}/gameflow.json5`, data: encoder.encode(JSON.stringify({ injections: ['lara_extra.bin'], levels: names.map((path) => ({ path, sequence: [...(start === null ? [] : [{ type: 'set_lara_start_anim', anim: start }]), { type: 'loop_game' }] })) })) });
    const notes = await keepSpecialMoves(files, mod, game, original);
    const made = files.filter((file) => file.path.startsWith(`games/${mod}/injections/`));
    const flow = JSON.parse(decoder.decode(files.find((file) => file.path.endsWith('gameflow.json5'))!.data));
    return { notes, lists: flow.levels.map(({ injections }: { injections?: string[] }) => injections), sets: made.map((file) => readTrxMoves(file.data)!.moves), starts: flow.levels.map(({ sequence }: { sequence: { anim?: number }[] }) => sequence.find(({ anim }) => anim !== undefined)?.anim), made: made.map((file) => new DataView(readTrxMoves(file.data)!.object.buffer)) };
}

const differ = (game: 2 | 3, set: Move[]) => set.flatMap((move, i) => (JSON.stringify(move) === JSON.stringify(trxMoves(game)[i]) ? [] : [i]));

describe('the special moves a builder gave Lara', () => {
    it('take the places TRX has for them (TRCustoms 3341, 3481)', async () => {
        const scene = { ...changed(trxMoves(2)[8]!, 355), commands: [[5, 59, 36]] };
        const plain = moves(2, [[3, trxMoves(2)[10]!], [8, trxMoves(2)[8]!]]);
        const { notes, lists, sets, made } = await convert(2, [level(2, moves(2, [[3, trxMoves(2)[10]!], [8, scene]]), LARA_EXTRA[2]), level(2, plain, LARA_EXTRA[2])]);
        expect(notes).toEqual(['Kept the special moves the builder gave Lara in level1.tr2.']);
        expect(lists).toEqual([['lara_extra_level1.bin'], undefined]);
        expect(differ(2, sets[0]!)).toEqual([8]);
        // Its record says that it brings the object, and no meshes for it.
        const [record] = made;
        expect([record!.getInt32(16, true), record!.getInt16(20, true)]).toEqual([LARA_EXTRA[2], 0]);
        expect(sets[0]![8]!).toMatchObject({ last: scene.last, state: 8, next: 0, nextFrame: 0, commands: scene.commands });
    });

    it('serve both killers the original has one number for (TRCustoms 3025)', async () => {
        const { sets } = await convert(3, [level(3, moves(3, [[2, changed(trxMoves(3)[17]!, 40)]]), LARA_EXTRA[3])]);
        expect(differ(3, sets[0]!)).toEqual([17, 21]);
        expect(sets[0]!.map((move) => move.state)).toEqual(trxMoves(3).map((move) => move.state));
    });

    it('bring along what they go on into', async () => {
        const [scene, rest] = [changed(trxMoves(2)[8]!, 30), changed(trxMoves(2)[14]!, 30)];
        const own = moves(2, [[8, { ...scene, next: 2, nextFrame: 5 }], [0, rest]]);
        const { sets } = await convert(2, [level(2, own, LARA_EXTRA[2])]);
        const count = trxMoves(2).length;
        expect(sets[0]).toHaveLength(count + 1);
        expect(sets[0]![8]!).toMatchObject({ next: count, nextFrame: 5 });
        expect(sets[0]![count]!).toMatchObject({ state: 0, last: rest.last, next: 0 });
    });

    it('are numbered as in TRX already where a game was made with it', async () => {
        const own = level(2, moves(2, [[8, changed(trxMoves(2)[8]!, 355)]]), LARA_EXTRA[2]);
        expect(await convert(2, [own], false)).toMatchObject({ notes: [], lists: [undefined] });
    });
});

describe('the move a level begins with', () => {
    const scene = (state: number) => ({ ...changed(trxMoves(2)[8]!, 355), state });

    it('has another number in TRX, but for the scene (TRCustoms 2551, 3642)', async () => {
        const house = level(2, moves(2, [[9, trxMoves(2)[15]!]]), LARA_EXTRA[2]);
        // The second level is the original's, which does not come with the game.
        expect((await convert(2, [house, null], true, 9)).starts).toEqual([15, 15]);
        expect((await convert(3, [level(3, moves(3, [[8, trxMoves(3)[8]!]]), LARA_EXTRA[3]), null], true, 8)).starts).toEqual([8, 20]);
        expect((await convert(2, [house], false, 15)).starts).toEqual([15]);
    });

    it('is the one the level goes to for that number, whatever it calls it (TRCustoms 3719)', async () => {
        const own = moves(3, [[8, scene(8)]]).map((move, i) => (i === 1 ? { ...move, state: 2 } : move));
        const { starts, sets } = await convert(3, [level(3, own, LARA_EXTRA[3])], true, 8);
        expect(starts).toEqual([8]);
        expect(differ(3, sets[0]!)).toEqual([8]);
        expect(sets[0]![8]!).toMatchObject({ state: 8, last: scene(8).last });
    });

    it('is a scene where TRX has no place for its number', async () => {
        const { starts, sets } = await convert(2, [level(2, moves(2, [[14, scene(14)]]), LARA_EXTRA[2])], true, 14);
        expect(starts).toEqual([8]);
        expect(differ(2, sets[0]!)).toEqual([8]);
    });

    it('is none where the level has nothing under that number (TRCustoms 3753)', async () => {
        const { starts, notes } = await convert(3, [level(3, moves(3, [[3, trxMoves(3)[10]!]]), LARA_EXTRA[3])], true, 13);
        expect(starts).toEqual([undefined]);
        expect(notes).toEqual([]);
    });
});

describe('the special moves of a game made with TRX 1.0 to 1.4', () => {
    const lists = async (own: string[], packed: string[]) => {
        const version = Uint8Array.from([0x4d, 0x5a, 0, 0, ...[...'ProductVersion\0'].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0, ...[...'TRX 1.3.1'].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0, 0, 0]);
        const flow = { engine: 'tr2', injections: own, levels: [{ path: 'data/end.tr2', sequence: [{ type: 'loop_game' }] }] };
        const { mapped } = processFiles([
            { path: 'TRX.exe', data: version },
            { path: 'cfg/tr2/gameflow.json5', data: encoder.encode(JSON.stringify(flow)) },
            { path: 'data/end.tr2', data: level(2, trxMoves(2)) },
            ...packed.map((name) => ({ path: `data/injections/${name}`, data: Uint8Array.of(1) })),
        ], mod);
        const out = await setupCustomGameflow(mapped, mod, 2, false, 'Test');
        return JSON.parse(decoder.decode(out.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data)).injections as string[];
    };

    it('are the level\'s where the author packed TRX\'s file but left it out of the list (TRCustoms 3986)', async () => {
        expect(await lists(['data/injections/font.bin'], ['font.bin', 'lara_extra.bin'])).not.toContain('lara_extra.bin');
        expect(await lists(['data/injections/font.bin'], ['font.bin'])).toContain('lara_extra.bin');
        expect(await lists(['data/injections/font.bin', 'data/injections/lara_extra.bin'], ['font.bin', 'lara_extra.bin'])).toContain('lara_extra.bin');
    });
});
