import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { areItemsOf, areSavesOf, readSavedItems, type SavedItem } from './saveMatch';

/** A level file here is the list of its items. */
vi.mock('../../shared/level/parse.ts', () => ({
    parseLevel: async (bytes: Uint8Array) => ({ items: JSON.parse(new TextDecoder().decode(bytes)) as SavedItem[] }),
}));
const fileOf = (items: SavedItem[]) => new TextEncoder().encode(JSON.stringify(items));

/** BSON as the game writes it. */
function bson(value: Record<string, unknown> | unknown[]): Buffer {
    const parts = Object.entries(value).map(([name, entry]) => {
        const head = (type: number) => Buffer.concat([Buffer.from([type]), Buffer.from(`${name}\0`)]);
        const number = Buffer.alloc(typeof entry === 'bigint' || !Number.isInteger(entry) ? 8 : 4);
        if (typeof entry === 'bigint') return Buffer.concat([head(0x12), (number.writeBigInt64LE(entry), number)]);
        if (typeof entry === 'string') {
            const size = Buffer.alloc(4);
            size.writeInt32LE(Buffer.byteLength(entry) + 1);
            return Buffer.concat([head(0x02), size, Buffer.from(`${entry}\0`)]);
        }
        if (typeof entry === 'boolean') return Buffer.concat([head(0x08), Buffer.from([entry ? 1 : 0])]);
        if (entry === null) return head(0x0a);
        if (typeof entry === 'object') return Buffer.concat([head(Array.isArray(entry) ? 0x04 : 0x03), bson(entry as unknown[])]);
        if (Number.isInteger(entry)) return Buffer.concat([head(0x10), (number.writeInt32LE(entry as number), number)]);
        return Buffer.concat([head(0x01), (number.writeDoubleLE(entry as number), number)]);
    });
    const body = Buffer.concat([...parts, Buffer.from([0])]);
    const size = Buffer.alloc(4);
    size.writeInt32LE(body.length + 4);
    return Buffer.concat([size, body]);
}

function save(root: Record<string, unknown>): Uint8Array {
    const data = bson(root);
    const packed = deflateSync(data);
    const header = Buffer.alloc(16);
    header.write('TRXS');
    header.writeInt32LE(packed.length, 8);
    header.writeInt32LE(data.length, 12);
    return new Uint8Array(Buffer.concat([header, packed, Buffer.from('what follows the data')]));
}

const saveOf = (items: SavedItem[]) =>
    save({
        title: 'Caves',
        flag: true,
        nothing: null,
        when: 1_767_000_000_000n,
        speed: 0.5,
        level_item_count: items.length,
        items: items.map(({ index, objectId, x, z }) => ({ index, object_id: objectId, object_key: 'door', pos: { x, y: -256, z }, room_num: 3 })),
    });

const level: SavedItem[] = Array.from({ length: 12 }, (_, index) => ({ index, objectId: index * 3, x: index * 1024 + 512, z: 70_000 - index * 1024 }));
/** Lara, and what walks, are somewhere else by the time of the save. */
const played = level.map((item) => (item.index < 5 ? { ...item, x: item.x + 1700 } : item));

describe('the items a save lists', () => {
    it('are read from what the game wrote', async () => {
        expect(await readSavedItems(saveOf(played))).toEqual(played);
    });

    it('are none in a save from the end of a level, or in no save at all', async () => {
        expect(await readSavedItems(save({ save_counter: 3 }))).toBeNull();
        expect(await readSavedItems(new Uint8Array(40))).toBeNull();
        expect(await readSavedItems(saveOf(played).slice(0, 60))).toBeNull();
    });
});

describe('a save and a level', () => {
    it('belong together while most of the things are where they were', () => {
        expect(areItemsOf(played, level)).toBe(true);
        // The game adds things of its own behind the level's.
        expect(areItemsOf([...played, { index: 12, objectId: 7, x: 1, z: 1 }], level)).toBe(true);
    });

    it('do not when the level only has as many things, or the same ones elsewhere', () => {
        expect(areItemsOf(played, level.map((item) => ({ ...item, z: item.z + 1024 })))).toBe(false);
        expect(areItemsOf(played, level.map((item) => ({ ...item, objectId: item.objectId + 1 })))).toBe(false);
        // Lara alone is in every level.
        expect(areItemsOf(played, [...level.slice(0, 1), ...level.slice(1).map((item) => ({ ...item, x: item.x + 1024 }))])).toBe(false);
    });

    it('belong together when neither has anybody but Lara, as in a level somebody made for practice', () => {
        const lara = level.slice(0, 1);
        expect(areItemsOf([{ ...lara[0]!, x: 9000 }], lara)).toBe(true);
        expect(areItemsOf(played, lara)).toBe(false);
        expect(areItemsOf(lara, level)).toBe(false);
        expect(areItemsOf([], lara)).toBe(false);
    });
});

describe('the profiles of a level in the cloud', () => {
    const other = level.map((item) => ({ ...item, x: item.x + 5120 }));

    it('made their saves in the level file picked', async () => {
        const atTheEnd = save({ save_counter: 9 });
        expect(await areSavesOf([[saveOf(played)], [atTheEnd, saveOf(level)]], fileOf(level), 'level1.phd')).toBe(true);
    });

    it('did not when one of them played another, or says nothing', async () => {
        expect(await areSavesOf([[saveOf(other)]], fileOf(level), 'level1.phd')).toBe(false);
        expect(await areSavesOf([[saveOf(played)], [saveOf(other)]], fileOf(level), 'level1.phd')).toBe(false);
        expect(await areSavesOf([[saveOf(played)], []], fileOf(level), 'level1.phd')).toBe(false);
        expect(await areSavesOf([], fileOf(level), 'level1.phd')).toBe(false);
        expect(await areSavesOf([[saveOf(played)]], new Uint8Array(3), 'level1.phd')).toBe(false);
    });
});
