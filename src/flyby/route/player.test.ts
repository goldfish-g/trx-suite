import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { loadFlight, type StoredTake } from '../stored';
import { createPlayer, takeAt } from './player';

/** Straight ahead from x, at an even pace, one place every half second. */
const take = (x: number, places: number): StoredTake => ({
    e: Array.from({ length: places }, (_, i) => [x + i * 100, 0, 0]).flat(),
    d: Array.from({ length: places }, () => [1571, 0]).flat(),
    k: 0.5,
});

describe('a flight of several takes', () => {
    const one = createPlayer(loadFlight(take(0, 21)), 1);
    const two = createPlayer(loadFlight([take(0, 21), take(50000, 41)]), 1);
    const at = (time: number) => {
        const position = new THREE.Vector3();
        two.sample(time, position, new THREE.Vector3());
        return position.x;
    };

    it('lasts as long as its takes together', () => {
        expect(one.cuts).toBeUndefined();
        expect(two.cuts).toHaveLength(1);
        expect(two.cuts![0]).toBeCloseTo(one.duration);
        expect(two.duration).toBeCloseTo(one.duration + createPlayer(loadFlight(take(0, 41)), 1).duration);
    });

    it('goes on at the start of the next take at the cut', () => {
        const [cut] = two.cuts!;
        const before = new THREE.Vector3();
        one.sample(one.duration - 0.01, before, new THREE.Vector3());
        expect(at(cut! - 0.01)).toBeCloseTo(before.x);
        const start = new THREE.Vector3();
        createPlayer(loadFlight(take(50000, 41)), 1).sample(0, start, new THREE.Vector3());
        expect(at(cut!)).toBeCloseTo(start.x);
    });

    it('knows which take is on', () => {
        expect([0, 9, 10, 24, 25, 40].map((time) => takeAt([10, 25], time))).toEqual([0, 0, 1, 1, 2, 2]);
        expect(takeAt([], 5)).toBe(0);
    });
});
