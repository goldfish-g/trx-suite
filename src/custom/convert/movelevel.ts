// A level for the tests of Lara's moves, and a move a builder changed.
import type { Move } from '../../../converter/client/src/converter/laramoves.ts';

/** A level with nothing but Lara and these animations, or her special ones as another object, and objects of 15 meshes with as many corners as said. */
export function level(game: 2 | 3, moves: Move[], object = 0, others: { slot: number; corners: number }[] = []): Uint8Array {
    const parts: Uint8Array[] = [];
    const s32 = (...values: number[]) => parts.push(new Uint8Array(Int32Array.from(values).buffer));
    const s16 = (values: number[]) => parts.push(new Uint8Array(Int16Array.from(values, (value) => (value << 16) >> 16).buffer));
    const starts: number[] = [];
    let start = 0;
    for (const move of moves) {
        starts.push(start);
        start += move.last + 1;
    }
    const changes: number[] = [], ranges: number[] = [], commands: number[] = [], frames: number[] = [];
    const records = new Uint8Array(moves.length * 32);
    const view = new DataView(records.buffer);
    moves.forEach((move, i) => {
        const at = i * 32;
        view.setUint32(at, frames.length * 2, true);
        view.setUint8(at + 4, move.rate);
        view.setUint8(at + 5, 39);
        view.setUint16(at + 6, move.state, true);
        view.setInt32(at + 8, move.pace[0], true);
        view.setInt32(at + 12, move.pace[1], true);
        [starts[i]!, starts[i]! + move.last, move.next, starts[move.next]! + move.nextFrame, move.changes.length, changes.length / 3, move.commands.length, commands.length]
            .forEach((value, j) => view.setInt16(at + 16 + j * 2, value, true));
        for (const { goal, ranges: own } of move.changes) {
            changes.push(goal, own.length, ranges.length / 4);
            for (const range of own) ranges.push(starts[i]! + range.from, starts[i]! + range.to, range.move, starts[range.move]! + range.frame);
        }
        for (const [kind, ...values] of move.commands) commands.push(kind!, ...values.map((value, j) => (j === 0 && kind! >= 5 ? value + starts[i]! : value)));
        for (const picture of move.pictures) {
            frames.push(...picture.slice(0, 9));
            for (let joint = 0; joint < 15; joint++) {
                const [x, y, z] = [0, 1, 2].map((axis) => (picture[10 + joint * 3 + axis]! >> 6) & 1023) as [number, number, number];
                frames.push((x << 4) | (y >> 6), ((y & 63) << 10) | z);
            }
        }
    });
    s32(game === 2 ? 45 : 0xff180038);
    parts.push(new Uint8Array(1792));
    s32(0, 0); // pages
    s16([0]); // rooms
    const meshes = others.flatMap(({ slot, corners }) => Array.from({ length: 15 }, () => [0, 0, 0, 0, 0, corners, ...Array.from({ length: corners * 3 }, (_, i) => slot + i)]));
    s32(0, meshes.flat().length); // floor data
    s16(meshes.flat());
    s32(meshes.length, ...meshes.map((_, i) => meshes.slice(0, i).flat().length * 2));
    s32(moves.length);
    parts.push(records);
    s32(changes.length / 3);
    s16(changes);
    s32(ranges.length / 4);
    s16(ranges);
    s32(commands.length);
    s16(commands);
    s32(0, frames.length);
    s16(frames);
    s32(1 + others.length);
    [{ slot: object }, ...others].forEach(({ slot }, i) => {
        s32(slot);
        s16([15, Math.max(0, i - 1) * 15, 0, 0, 0, 0, i === 0 ? 0 : -1]);
    });
    s32(0);
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

/** A move with Lara's arm turned another way, and this many frames longer. */
export function changed(move: Move, longer = 0): Move {
    const pictures = [...move.pictures, ...Array.from({ length: Math.ceil(longer / move.rate) }, () => move.pictures.at(-1)!)].map((picture) => {
        const own = picture.slice();
        own[10 + 8 * 3] = 0x4000;
        return own;
    });
    return { ...move, last: move.last + longer, pictures };
}
