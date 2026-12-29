// Whether a level file is the one a save was made in. Nothing else tells two
// levels from files apart: many builders gave their level the name of an
// original's, so its name proves nothing, and the game loads a save of
// another level as far as it goes, for the next save to replace it. But a
// save lists the items of its level, each with its kind and its place.

import { parseLevel } from '../../shared/level/parse.ts';
import type { Item } from '../../shared/level/types.ts';

/** An item as a save lists it: its number in the level, its kind and its place. */
export interface SavedItem {
    index: number;
    objectId: number;
    x: number;
    z: number;
}

const MAGIC = 'TRXS';
const HEADER_BYTES = 16;
const LARA = 0;

/** A document in BSON, in the few types the game writes; an array has its positions as keys. */
function readDocument(view: DataView, start: number): Record<string, unknown> {
    const text = (from: number, to: number) => new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + from, to - from));
    const out: Record<string, unknown> = {};
    let at = start + 4;
    for (;;) {
        const type = view.getUint8(at++);
        if (type === 0) return out;
        const nameAt = at;
        while (view.getUint8(at) !== 0) at++;
        const name = text(nameAt, at++);
        const size = () => view.getInt32(at, true);
        if (type === 0x01) {
            out[name] = view.getFloat64(at, true);
            at += 8;
        } else if (type === 0x02) {
            out[name] = text(at + 4, at + 3 + size());
            at += 4 + size();
        } else if (type === 0x03 || type === 0x04) {
            out[name] = readDocument(view, at);
            at += size();
        } else if (type === 0x08) {
            out[name] = view.getUint8(at++) === 1;
        } else if (type === 0x0a) {
            out[name] = null;
        } else if (type === 0x10) {
            out[name] = view.getInt32(at, true);
            at += 4;
        } else if (type === 0x12) {
            out[name] = Number(view.getBigInt64(at, true));
            at += 8;
        } else {
            throw new Error(`A save with a value of type ${type}.`);
        }
    }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The items a save lists, or null for one without any, such as the save at the end of a level, or no save at all. */
export async function readSavedItems(save: Uint8Array): Promise<SavedItem[] | null> {
    try {
        if (new TextDecoder().decode(save.subarray(0, 4)) !== MAGIC) return null;
        const compressed = new DataView(save.buffer, save.byteOffset, save.byteLength).getInt32(8, true);
        const packed = save.slice(HEADER_BYTES, HEADER_BYTES + compressed);
        const data = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
        const { items } = readDocument(new DataView(data), 0);
        if (!isObject(items)) return null;
        return Object.values(items).flatMap((item) =>
            isObject(item) && isObject(item.pos)
                ? [{ index: Number(item.index), objectId: Number(item.object_id), x: Number(item.pos.x), z: Number(item.pos.z) }]
                : [],
        );
    } catch {
        return null;
    }
}

/**
 * Whether a save's items are those of a level. Enemies walk and Lara does,
 * but doors, switches, pickups and traps stay, so a good part of them must
 * be the same thing in the same place; in another level hardly one is. Items
 * the game made itself come after the level's. A bare level with nobody but
 * Lara fits a save with nobody but her.
 */
export function areItemsOf(saved: readonly SavedItem[], items: readonly Pick<Item, 'objectId' | 'x' | 'z'>[]): boolean {
    const isLara = ({ objectId }: { objectId: number }) => objectId === LARA;
    if (items.length > 0 && items.every(isLara)) return saved.length > 0 && saved.every(isLara);
    const own = saved.filter(({ index, objectId }) => index < items.length && objectId !== LARA);
    const same = own.filter(({ index, objectId, x, z }) => {
        const item = items[index]!;
        return item.objectId === objectId && item.x === x && item.z === z;
    });
    return same.length > 0 && same.length >= own.length / 4;
}

/**
 * Whether every one of the profiles made its saves in this level file. Each
 * comes with its saves, of which the first that lists items counts. A
 * profile whose saves prove nothing speaks against it.
 */
export async function areSavesOf(profiles: readonly (readonly Uint8Array[])[], level: Uint8Array, fileName: string): Promise<boolean> {
    const items = await parseLevel(level, fileName).then((parsed) => parsed.items, () => null);
    if (items === null) return false;
    for (const saves of profiles) {
        const listed = (await Promise.all(saves.map(readSavedItems))).find((saved) => saved !== null);
        if (listed === undefined || !areItemsOf(listed, items)) return false;
    }
    return profiles.length > 0;
}
