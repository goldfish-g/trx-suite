// Injections that edit a mesh by the numbers of its vertices and faces, on a
// level whose builder has another mesh there: TRX stops at an edit past the
// end of a mesh, so the level goes without it, and only that one.
import { unzlibSync, zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { translateLegacy } from '../../../converter/client/src/converter/legacy.ts';
import { fitMeshEdits } from '../../../converter/client/src/converter/meshedits.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const mod = 'custom-meshes';
const path = (rel: string): string => `games/${mod}/${rel}`;
const LARA = 0;
const STATIC = 2;

/** Little-endian numbers, each as [bytes, value]. */
function bytes(...values: (['s16' | 's32', number] | Uint8Array)[]): Uint8Array {
    const out: number[] = [];
    for (const value of values) {
        if (value instanceof Uint8Array) out.push(...value);
        else for (let i = 0; i < (value[0] === 's16' ? 2 : 4); i++) out.push((value[1] >> (i * 8)) & 255);
    }
    return Uint8Array.from(out);
}
const s16 = (value: number): ['s16', number] => ['s16', value];
const s32 = (value: number): ['s32', number] => ['s32', value];
const zeros = (n: number) => new Uint8Array(n);

/** A TR1 level with nothing but objects, by id, and static objects, by id; each mesh is [vertices, textured quads]. */
function level(objects: Record<number, [number, number][]>, statics: Record<number, [number, number]> = {}): Uint8Array {
    const meshes: Uint8Array[] = [];
    const add = ([vertices, quads]: [number, number]): number => meshes.push(bytes(
        zeros(10), s16(vertices), zeros(vertices * 6), s16(vertices), zeros(vertices * 6), s16(quads), zeros(quads * 10), s16(0), s16(0), s16(0),
    )) - 1;
    const objectRecords = Object.entries(objects).map(([id, sizes]) => bytes(s32(+id), s16(sizes.length), s16(sizes.map(add)[0]), zeros(10)));
    const staticRecords = Object.entries(statics).map(([id, size]) => bytes(s32(+id), s16(add(size)), zeros(26)));
    const data = bytes(...meshes);
    let at = 0;
    const pointers = meshes.map((mesh) => s32((at += mesh.length) - mesh.length));
    return bytes(
        s32(0x20), s32(0), s32(0), s16(0), s32(0), // pages, rooms, floor data
        s32(data.length / 2), data, s32(pointers.length), ...pointers,
        zeros(6 * 4), // animations and frames
        s32(objectRecords.length), ...objectRecords, s32(staticRecords.length), ...staticRecords,
    );
}

type Edit = { type?: number; id: number; mesh: number; vertices?: number[]; faces?: number[]; effects?: number[] };

const edits = (list: Edit[], version: number): Uint8Array => bytes(...list.flatMap(({ type = 0, id, mesh, vertices = [], faces, effects = [] }) => [
    s32(type), s32(id), ...(type === 0 && version < 5 ? [zeros(16)] : []), s16(mesh), zeros(6), s32(0),
    s32(faces ? 1 : 0), ...(faces ? [s32(0), s32(LARA), ...(version < 5 ? [zeros(16)] : []), s16(0), s32(0), s16(1), s32(faces.length), ...faces.map(s16)] : []),
    s32(vertices.length), ...vertices.flatMap((n) => [s16(n), s16(1), s16(2), s16(3)]),
    ...(version >= 9 ? [s32(effects.length), ...effects.flatMap((n) => [s32(0), s16(n), s16(4), Uint8Array.of(1)])] : []),
]));

/** An injection with mesh edits, and the objects it brings itself. */
function injection(list: Edit[], { version = 4, brings = [] as number[], trxi = false } = {}): Uint8Array {
    const v = trxi ? 12 : version;
    const block = (type: number, count: number, data: Uint8Array) => bytes(s32(type), s32(count), s32(data.length), data);
    const chunk = (type: number, data: Uint8Array) => bytes(s32(type), ...(trxi ? [s32(1)] : []), s32(1), s32(data.length), data);
    const payload = bytes(
        ...(trxi ? [s32(1), s32(4), s32(1), s32(4), s32(1)] : [s32(0), s32(0)]), // tests
        s32(2),
        chunk(4, block(13, brings.length, bytes(...brings.flatMap((id) => [s32(0), s32(id), ...(v < 5 ? [zeros(16)] : []), s16(1), zeros(12)])))),
        chunk(6, block(19, list.length, edits(list, v))),
    );
    const packed = zlibSync(payload);
    return bytes(s32(trxi ? 0x49585254 : 0x4a585254), s32(trxi ? 1 : version), s32(0), s32(payload.length), s32(packed.length), packed);
}

const payloadOf = (data: Uint8Array): Uint8Array => unzlibSync(data.subarray(20));

function fit(flow: object, others: Record<string, Uint8Array>) {
    const files: MappedFile[] = [{ path: path('gameflow.json5'), data: new TextEncoder().encode(JSON.stringify(flow)) }, ...Object.entries(others).map(([rel, data]) => ({ path: path(rel), data }))];
    const notes = fitMeshEdits(files, mod);
    return { flow: JSON.parse(new TextDecoder().decode(files[0].data)), notes, file: (rel: string) => files.find((f) => f.path === path(rel))?.data, count: files.length };
}

describe('mesh edits', () => {
    it('go from the level whose mesh has no such vertex, and stay in the others', () => {
        const backpack = injection([{ id: LARA, mesh: 1, vertices: [3, 26, 27] }]);
        const { flow, notes, file } = fit({
            injections: ['backpack.bin', 'font.bin'],
            levels: [{ path: 'jungle.phd' }, { path: 'Manor Pool.phd', injections: ['pool.bin'] }],
        }, {
            'levels/jungle.phd': level({ [LARA]: [[8, 2], [30, 2]] }),
            'levels/Manor Pool.phd': level({ [LARA]: [[8, 2], [26, 2]] }),
            'injections/backpack.bin': backpack,
        });
        expect(flow.injections).toEqual(['backpack.bin', 'font.bin']);
        expect(flow.levels[0]).toEqual({ path: 'jungle.phd' });
        expect(flow.levels[1]).toEqual({ path: 'Manor Pool.phd', inherit_injections: false, injections: ['backpack_manor_pool.bin', 'font.bin', 'pool.bin'] });
        expect(file('injections/backpack.bin')).toBe(backpack);
        expect(payloadOf(file('injections/backpack_manor_pool.bin')!)).toEqual(payloadOf(injection([{ id: LARA, mesh: 1, vertices: [3] }])));
        expect(notes).toEqual(["Left out 2 mesh edits of the game's injections for Manor Pool.phd, whose meshes have no place for them."]);
    });

    it('go for faces, static objects and meshes that are not there', () => {
        for (const options of [{ version: 9 }, { trxi: true }]) {
            const { file } = fit({ levels: [{ path: 'a.phd', injections: ['mine.bin'] }] }, {
                'levels/a.phd': level({ [LARA]: [[8, 2]] }, { 5: [4, 1] }),
                'injections/mine.bin': injection([
                    { id: LARA, mesh: 0, faces: [0, 1, 2], effects: [1, 2] },
                    { id: LARA, mesh: 1, vertices: [0] },
                    { type: STATIC, id: 5, mesh: 0, vertices: [3, 4] },
                ], options),
            });
            expect(payloadOf(file('injections/mine_a.bin')!)).toEqual(payloadOf(injection([
                { id: LARA, mesh: 0, faces: [0, 1], effects: [1] },
                { type: STATIC, id: 5, mesh: 0, vertices: [3] },
            ], options)));
        }
    });

    it('stay where they fit, where TRX passes over them, and on an object an injection brings', () => {
        const flow = { injections: ['mine.bin'], title: { path: ['title.phd', 'a.phd'] }, levels: [{ path: 'a.phd' }, { type: 'dummy' }] };
        const { flow: after, notes, count } = fit(flow, {
            'levels/a.phd': level({ [LARA]: [[8, 2]], 7: [[1, 0]] }),
            'injections/mine.bin': injection([{ id: LARA, mesh: 0, vertices: [7] }, { id: 3, mesh: 9, vertices: [99] }, { id: 7, mesh: 0, vertices: [40] }], { brings: [7] }),
        });
        expect(after).toEqual(flow);
        expect(notes).toEqual([]);
        expect(count).toBe(3);
    });

    it('of a level in a TR1X game come before the meshes TRX adds for Lara, which they were not made for', async () => {
        const play = (name: string, rest = {}) => ({ file: `data/${name}.phd`, type: 'normal', sequence: [{ type: 'loop_game' }], ...rest });
        const named = (...names: string[]) => names.map((name) => `data/injections/${name}.bin`);
        const { mapped } = processFiles([
            { path: 'cfg/TR1X_gameflow.json5', data: new TextEncoder().encode(JSON.stringify({
                injections: named('backpack', 'mine'),
                levels: [play('subway', { injections: named('backpack', 'braid') }), play('valley', { injections: named('sounds') }), play('caves')],
            })) },
            ...['subway', 'valley', 'caves'].map((name) => ({ path: `data/${name}.phd`, data: level({ [LARA]: [[30, 2]] }) })),
            ...['backpack', 'braid'].map((name) => ({ path: `data/injections/${name}.bin`, data: injection([{ id: LARA, mesh: 0, vertices: [name.length] }]) })),
            ...['mine', 'sounds'].map((name) => ({ path: `data/injections/${name}.bin`, data: new TextEncoder().encode(`TRXJ${name}`) })),
        ], mod);
        const result = await translateLegacy(mapped, mod, 1, 'Test');
        const { injections, levels } = JSON.parse(new TextDecoder().decode(result!.files.find((f) => f.path === path('gameflow.json5'))!.data));
        const lara = ['lara_guns.bin', 'lara_extra.bin', 'lara_outfits.bin'];
        expect(injections).toEqual(['backpack.bin', 'mine.bin', ...lara]);
        expect(levels[0]).toMatchObject({ inherit_injections: false, injections: ['backpack.bin', 'mine.bin', 'braid.bin', ...lara] });
        expect(levels[1].injections).toEqual(['sounds.bin']);
        for (const other of levels.slice(1)) expect(other.inherit_injections).toBeUndefined();
    });
});
