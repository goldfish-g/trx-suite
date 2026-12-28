import { describe, expect, it } from 'vitest';
import type { Item, Level, MoveableDef } from '../../../shared/level/types.ts';
import { isLeftOut, shownObject } from './objects';

const item = (objectId: number, flags = 0): Item => ({ objectId, room: 0, x: 0, y: 0, z: 0, angle: 0, shade: null, dims: 0, flags, code: 0 });
const model = (objectId: number): MoveableDef => ({ objectId, meshCount: 1, firstMesh: 0, meshTree: 0, frame: 0, animation: 0 });
const level = (engine: number, ...ids: number[]) => ({ engine, moveables: new Map(ids.map((id) => [id, model(id)])) }) as unknown as Level;

describe('what the background shows of a level', () => {
    it.each([
        ['TR1', 1, { wolf: 7, bear: 8, trex: 18, natla: 34, crystal: 83, shotgun: 85, medipack: 94, key: 129 }],
        ['TR2', 2, { dog: 15, shark: 25, tiger: 28, monk: 53, winston: 265, shotgun: 136, flares: 152, key: 193 }],
        ['TR3', 3, { tribesman: 20, tiger: 28, monkey: 71, trex: 287, winston: 360, shotgun: 161, medipack: 172, crystal: 180, key: 224 }],
        ['TR4', 4, { skeleton: 35, guide: 37, crocodile: 51, horseman: 42, sentryGun: 162, puzzle: 175, key: 205, shotgun: 351, medipack: 368 }],
    ])('has nobody and nothing to pick up in %s', (_, engine, things) => {
        for (const [name, id] of Object.entries(things)) {
            expect(isLeftOut(engine, id), name).toBe(true);
            expect(shownObject(level(engine, id), item(id)), name).toBeNull();
        }
    });

    it.each([
        ['TR1', 1, { mummy: 24, doorway: 57, statueOfACentaur: 161 }],
        ['TR2', 2, { boat: 13, boulder: 70, door: 106 }],
        ['TR3', 3, { quad: 14, shiva: 70, animating: 350 }],
        ['TR4', 4, { jeep: 32, statueOfHorus: 345, animating: 435 }],
    ])('keeps what belongs to the place in %s', (_, engine, things) => {
        for (const [name, id] of Object.entries(things)) expect(shownObject(level(engine, id), item(id))?.objectId, name).toBe(id);
    });

    it('leaves out what a level keeps in such a kind that is alive or flies', () => {
        expect(shownObject({ ...level(3, 352), fileName: 'scotland.tr2' }, item(352))).toBeNull();
        expect(shownObject({ ...level(3, 352), fileName: 'compound.tr2' }, item(352))?.objectId).toBe(352);
        expect(shownObject({ ...level(4, 435), fileName: 'bikebit.tr4' }, item(435))).toBeNull();
    });

    it('shows a jade warrior of TR2 as the statue it is until it wakes', () => {
        expect(shownObject(level(2, 41, 42), item(41))?.objectId).toBe(42);
        expect(shownObject(level(2, 43, 44), item(43))?.objectId).toBe(44);
    });

    it('leaves out Lara, the sky and what waits unseen', () => {
        expect(shownObject(level(3, 0), item(0))).toBeNull();
        expect(shownObject(level(3, 355), item(355))).toBeNull();
        expect(shownObject(level(3, 14), item(14, 0x0100))).toBeNull();
        expect(shownObject(level(4, 32), item(32, 0x0100))?.objectId).toBe(32);
    });
});
