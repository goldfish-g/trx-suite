// The moves a builder gave Lara in a level made for the original Tomb Raider II or III,
// which TRX's own set of animations would replace.
import { describe, expect, it } from 'vitest';
import { keepLaraMoves, mergeMoves, mergeSet, ORIGINAL_MOVES, readLevelMoves, readTrxMoves, type Move } from '../../../converter/client/src/converter/laramoves.ts';
import { keepLaraLooks, lookPrint } from '../../../converter/client/src/converter/laralook.ts';
import { readLevelObjects } from '../../../converter/client/src/converter/level.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';
import { LARA_ANIMATIONS as TR2_SET } from '../../../converter/client/src/templates/base/lara_tr2.ts';
import { LARA_ANIMATIONS as TR3_SET } from '../../../converter/client/src/templates/base/lara_tr3.ts';
import { changed, level } from './movelevel.ts';

const mod = 'custom-moves';
const RUN = 0, RUN_START = 6, STAND = 11, JUMP = 16, BACK_JUMP = 74, IDLE = 103, PUSH = 197;

const trxMoves = (game: 2 | 3): Move[] => readTrxMoves(Uint8Array.from(atob(game === 2 ? TR2_SET : TR3_SET), (c) => c.charCodeAt(0)))!.moves;

/** What Lara can do in the original, as far as the converter compares it: TRX's set without what TRX adds. */
function originalMoves(game: 2 | 3): Move[] {
    const count = ORIGINAL_MOVES[game]!;
    return trxMoves(game).slice(0, count).map((move) => ({
        ...move,
        pace: [move.pace[0], move.pace[1], 0, 0],
        next: move.next < count ? move.next : STAND,
        changes: move.changes.filter((change) => change.ranges.every((range) => range.move < count)),
    }));
}

const withMove = (moves: Move[], at: number, move: Move) => moves.map((other, i) => (i === at ? move : other));

async function convert(game: 2 | 3, levels: Uint8Array[], upload: MappedFile[] = []) {
    const names = levels.map((_, i) => `level${i + 1}.tr2`);
    const files: MappedFile[] = levels.map((data, i) => ({ path: `games/${mod}/levels/${names[i]}`, data }));
    const flow = { injections: ['lara_animations.bin'], levels: names.map((path) => ({ path })) };
    files.push({ path: `games/${mod}/gameflow.json5`, data: new TextEncoder().encode(JSON.stringify(flow)) });
    const notes = await keepLaraMoves(files, mod, game, upload);
    const made = files.filter((file) => file.path.startsWith(`games/${mod}/injections/`));
    const lists = JSON.parse(new TextDecoder().decode(files.find((file) => file.path.endsWith('gameflow.json5'))!.data)).levels.map(({ injections }: { injections?: string[] }) => injections);
    return { notes, lists, made: made.map((file) => file.path.split('/').pop()), sets: made.map((file) => readTrxMoves(file.data)!.moves) };
}

describe('the moves a builder gave Lara', () => {
    it('are read from a level as they are written', () => {
        for (const game of [2, 3] as const) {
            const read = readLevelMoves(level(game, originalMoves(game)))!;
            expect(read.game).toBe(game);
            const shape = (moves: Move[]) => moves.map(({ pictures, ...rest }) => ({ ...rest, pictures: pictures.slice(0, Math.floor(rest.last / rest.rate) + 1).map((picture) => [...picture.slice(0, 9)]) }));
            expect(shape(read.moves)).toEqual(shape(originalMoves(game)));
        }
    });

    it.each([2, 3] as const)('come back in Tomb Raider %i, with all TRX adds around them (TRCustoms 3638, 3719)', async (game) => {
        const own = originalMoves(game);
        const push = { ...changed(own[PUSH]!, 40), commands: [[3], [5, 30, 25], [6, 50, 0]] };
        const { notes, lists, made, sets } = await convert(game, [level(game, withMove(own, PUSH, push)), level(game, own)]);
        expect(notes).toEqual(['Kept the moves the builder gave Lara in level1.tr2.']);
        expect(made).toEqual(['lara_moves_level1.bin']);
        expect(lists).toEqual([['lara_moves_level1.bin'], undefined]);
        const trx = trxMoves(game);
        expect(sets[0]).toHaveLength(trx.length);
        const { last, commands, pictures, state, next } = sets[0]![PUSH]!;
        expect({ last, commands, state, next }).toEqual({ last: push.last, commands: push.commands, state: trx[PUSH]!.state, next: STAND });
        expect(pictures.length).toBeGreaterThan(push.last / push.rate);
        expect(new Set(pictures.map((picture) => picture[10 + 8 * 3]))).toEqual(new Set([0x4000]));
        expect(sets[0]!.filter((_, i) => i !== PUSH)).toEqual(trx.filter((_, i) => i !== PUSH));
    });

    it('are none where Lara moves as in the original, or a tool stored her moves another way', async () => {
        const own = originalMoves(3);
        const twice = { ...own[PUSH]!, rate: 2, pictures: Array.from({ length: Math.floor(own[PUSH]!.last / 2) + 1 }, (_, i) => own[PUSH]!.pictures[Math.min(own[PUSH]!.pictures.length - 1, Math.round(i / 2))]!) };
        for (const moves of [own, withMove(own, PUSH, twice)]) {
            expect(await convert(3, [level(3, moves)])).toMatchObject({ notes: [], made: [], lists: [undefined] });
        }
    });

    it.each([2, 3] as const)('come in as a whole set in Tomb Raider %i, with TRX\'s own around them (TRCustoms 3656, 3612)', async (game) => {
        const own = originalMoves(game);
        const set = [RUN, RUN_START, JUMP, BACK_JUMP].reduce((moves, i) => withMove(moves, i, changed(own[i]!)), own);
        const { made, sets } = await convert(game, [level(game, set)]);
        expect(made).toEqual(['lara_moves_level1.bin']);
        const trx = trxMoves(game);
        const differ = sets[0]!.flatMap((move, i) => (JSON.stringify(move) === JSON.stringify(trx[i]) ? [] : [i]));
        expect(differ).toEqual([RUN, RUN_START, JUMP, BACK_JUMP]);
        // Sprinting, crouching and what else TRX adds starts from them as before.
        for (const i of differ) expect(sets[0]![i]!.changes).toEqual(trx[i]!.changes);
    });

    it('stay TRX\'s where they would do harm', () => {
        const trx = trxMoves(2);
        const own = originalMoves(2);
        const kept = (i: number, move: Move) => mergeSet(2, withMove(withMove(own, RUN_START, changed(own[RUN_START]!)), i, move), trx).taken;
        const jump = changed(own[JUMP]!);
        expect(kept(JUMP, jump)).toEqual([RUN_START, JUMP]);
        // A jump of another height, a place used for another move, and a move cut down to a picture.
        const lower = jump.commands.map(([kind, up, ahead]) => (kind === 2 ? [kind, up! + 1, ahead!] : [kind!, ...[up!, ahead!].filter((value) => value !== undefined)]));
        expect(lower).not.toEqual(jump.commands);
        expect(kept(JUMP, { ...jump, commands: lower })).toEqual([RUN_START]);
        expect(kept(JUMP, { ...jump, state: 1 })).toEqual([RUN_START]);
        expect(kept(BACK_JUMP, { ...changed(own[BACK_JUMP]!), last: 0 })).toEqual([RUN_START]);
        // A pose that none of the moves around it comes from or goes to.
        const pictures = own[RUN]!.pictures.map((picture) => picture.map((value, j) => (j >= 10 && (j - 10) % 3 === 0 ? value + 0x4000 : value)));
        expect(kept(RUN, { ...own[RUN]!, pictures })).toEqual([RUN_START]);
    });

    it('lead on to TRX\'s moves in each round of a longer run (TRCustoms 3704)', () => {
        const trx = trxMoves(2);
        const own = originalMoves(2);
        const run = { ...changed(own[RUN]!, own[RUN]!.last + 1), changes: [] };
        const { moves, taken } = mergeMoves(2, withMove(own, RUN, run), trx);
        expect(taken).toEqual([RUN]);
        const length = trx[RUN]!.last + 1;
        expect(moves[RUN]!.last + 1).toBe(length * 2);
        trx[RUN]!.changes.forEach(({ ranges }, i) => {
            expect(moves[RUN]!.changes[i]!.ranges).toEqual([...ranges, ...ranges.map((range) => ({ ...range, from: range.from + length, to: range.to + length }))]);
        });
    });

    it('end in a move, not past its end', () => {
        const own = originalMoves(2);
        const { moves } = mergeMoves(2, withMove(own, PUSH, { ...changed(own[PUSH]!, 11), next: STAND, nextFrame: 1 }), trxMoves(2));
        expect(moves[PUSH]!).toMatchObject({ next: STAND, nextFrame: moves[STAND]!.last });
    });

    it('share a file between levels where they are the same, links and all (TRCustoms 2168)', async () => {
        const own = originalMoves(3);
        const moves = withMove(own, PUSH, changed(own[PUSH]!, 11));
        const joined = withMove(moves, STAND, { ...own[STAND]!, next: PUSH });
        const { lists, sets } = await convert(3, [level(3, moves), level(3, moves), level(3, joined)]);
        expect(lists).toEqual([['lara_moves_level1.bin'], ['lara_moves_level1.bin'], ['lara_moves_level3.bin']]);
        expect(sets.map((set) => set[STAND]!.next)).toEqual([own[STAND]!.next, PUSH]);
    });

    it('open the ways TRX adds at the same part of them', () => {
        const trx = trxMoves(2);
        const own = originalMoves(2);
        const { moves, taken } = mergeMoves(2, withMove(own, IDLE, changed(own[IDLE]!, own[IDLE]!.last)), trx);
        expect(taken).toEqual([IDLE]);
        const { last } = trx[IDLE]!;
        const added = (move: Move) => move.changes.flatMap((change) => change.ranges.filter((range) => range.move >= own.length));
        expect(added(trx[IDLE]!).length).toBeGreaterThan(0);
        expect(added(moves[IDLE]!)).toEqual(added(trx[IDLE]!).map((range) => ({ ...range, to: range.to < last ? range.to * 2 : range.to + last })));
    });

    it('are up to the author in a game made with TRX', async () => {
        const own = originalMoves(3);
        const upload = [{ path: 'cfg/tr3/gameflow.json5', data: Uint8Array.of() }];
        expect(await convert(3, [level(3, withMove(own, PUSH, changed(own[PUSH]!)))], upload)).toMatchObject({ notes: [], made: [] });
    });
});

describe("Lara's look in a move", () => {
    const LOOK_1 = 122, LOOK_2 = 123, LOOK_3 = 124;
    const path = `games/${mod}/levels/level1.tr2`;

    /** The script a level gets, whose Lara runs these effects as she pushes a button. */
    function look(effects: number[], others: { slot: number; corners: number }[], { known = others, upload = [] as MappedFile[], files = [] as MappedFile[] } = {}) {
        const own = originalMoves(3);
        const make = (shown: typeof others) => level(3, withMove(own, PUSH, { ...own[PUSH]!, commands: effects.map((effect, i) => [6, i, effect]) }), 0, shown);
        const looks = new Set(known.map((object) => {
            const data = make([object]);
            const read = readLevelObjects(data)!;
            return lookPrint(data, read, read.objects.find(({ id }) => id === object.slot)!)!;
        }));
        files.push({ path, data: make(others) });
        const notes = keepLaraLooks(files, mod, 3, upload, looks);
        const script = files.find((file) => file.path === `games/${mod}/scripts/level1.lua`);
        return { notes, script: script && new TextDecoder().decode(script.data) };
    }

    it('changes with a script (TRCustoms 2271, 2280, 2626)', () => {
        const { notes, script } = look([20], [{ slot: LOOK_3, corners: 5 }]);
        expect(notes).toEqual(["Lara's look changes in one of her moves in level1.tr2, as the builder made it."]);
        expect(script!.match(/on_flip_effect\(.*/g)).toEqual(['on_flip_effect(20, function(_, item_num) run(20, "mesh_swap_3", item_num) end)']);
        // The holstered guns go with the thighs, as in the original.
        expect(script!.match(/holsters_visible = .*/g)).toEqual(['holsters_visible = false', 'holsters_visible = false end']);
        // The fighting face stays only while she shoots, as in the original.
        expect(script).toContain('not shooting then put_on(lara.Mesh.HEAD)');
        // Beside what the level's script did already.
        const before = { path: `games/${mod}/scripts/level1.lua`, data: new TextEncoder().encode('print("before")\n\n') };
        expect(look([20], [{ slot: LOOK_3, corners: 5 }], { files: [before] }).script).toBe('print("before")\n' + script);
    });

    it('changes with one of three objects there (TRCustoms 3857)', () => {
        const { script } = look([18, 19, 20], [{ slot: LOOK_2, corners: 4 }]);
        expect(script!.match(/run\(\d+, [^,]*, item_num\) end/g)).toEqual(['run(18, nil, item_num) end', 'run(19, "mesh_swap_2", item_num) end', 'run(20, nil, item_num) end']);
    });

    it('stays where the builder\'s was not compared, or nothing changes it', () => {
        const others = [{ slot: LOOK_1, corners: 6 }, { slot: LOOK_3, corners: 5 }];
        expect(look([18, 20], others, { known: [others[1]!] })).toEqual({ notes: [], script: undefined });
        expect(look([20], others, { known: [others[1]!] }).script).toBeDefined();
        expect(look([20], [])).toEqual({ notes: [], script: undefined });
        expect(look([0], others)).toEqual({ notes: [], script: undefined });
        // A game made with TRX has it as TRX shows it.
        const upload = [{ path: 'games/own/gameflow.json5', data: new Uint8Array() }];
        expect(look([20], others, { upload })).toEqual({ notes: [], script: undefined });
    });
});
