import { describe, expect, it } from 'vitest';
import { WALL } from '../../shared/level/types.ts';
import type { RoomVisibility } from './build/geometry';
import { levelWeather, MOST_DROPS, OpenAir, Place, Weather, type Drop } from './weather';

const SQUARE = 1024;

/** A room of open squares with a wall around them, floor and ceiling in file units. */
function room(x: number, z: number, squares: number, floor: number, ceiling: number, kind: 'open' | 'closed' | 'water'): RoomVisibility {
    const size = squares + 2;
    const inside = (k: number): boolean => {
        const i = Math.floor(k / size);
        const j = k % size;
        return i > 0 && j > 0 && i < size - 1 && j < size - 1;
    };
    return {
        index: 0,
        water: kind === 'water',
        open: kind === 'open',
        x: x - SQUARE,
        z: z - SQUARE,
        sectorsX: size,
        sectorsZ: size,
        floors: Int32Array.from({ length: size * size }, (_, k) => (inside(k) ? floor : WALL)),
        ceilings: Int32Array.from({ length: size * size }, (_, k) => (inside(k) ? ceiling : WALL)),
        portals: [],
    } as unknown as RoomVisibility;
}

/** Numbers that look random and are the same in every run. */
function numbers(seed = 1): () => number {
    let s = seed;
    return () => {
        s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
        return s / 0x80000000;
    };
}

function falling(weather: Weather, part = 1): Drop[] {
    const all: Drop[] = [];
    weather.each(part, (drop) => all.push({ ...drop }));
    return all;
}

const C = 32 * SQUARE;
const yard = (kind: 'open' | 'closed' | 'water'): OpenAir => new OpenAir([room(0, 0, 64, 0, -16 * SQUARE, kind)]);

describe('levelWeather', () => {
    it('knows the levels with rain and snow, however their files are written', () => {
        expect(levelWeather('tr3', 'JUNGLE.TR2')).toBe('rain');
        expect(levelWeather('tr3', 'antarc.tr2')).toBe('snow');
        expect(levelWeather('tr2', 'SKIDOO.TR2')).toBe('snow');
        expect(levelWeather('tr3-la', 'SCOTLAND.TR2')).toBe('rain');
    });

    it('leaves every other level dry, also one of the same name in another game', () => {
        expect(levelWeather('tr3', 'house.tr2')).toBeNull();
        expect(levelWeather('tr2', 'jungle.tr2')).toBeNull();
        expect(levelWeather('nobody', 'jungle.tr2')).toBeNull();
    });
});

describe('OpenAir', () => {
    it('tells open rooms from closed ones, water and solid ground', () => {
        const air = new OpenAir([
            room(0, 0, 4, 0, -4096, 'open'),
            room(0, 0, 4, 2048, 0, 'water'),
            room(8192, 0, 4, 0, -4096, 'closed'),
        ]);
        expect(air.at(2000, -100, 2000)).toBe(Place.Open);
        expect(air.at(2000, 100, 2000)).toBe(Place.Water);
        expect(air.at(2000, 3000, 2000)).toBe(Place.None);
        expect(air.at(2000, -5000, 2000)).toBe(Place.None);
        expect(air.at(9000, -100, 2000)).toBe(Place.Closed);
        expect(air.at(-500, -100, 2000)).toBe(Place.None);
        expect(air.at(6000, -100, 2000)).toBe(Place.None);
    });
});

describe('Weather', () => {
    it('starts 16 a frame at most, and never has more than 256', () => {
        const weather = new Weather('rain', yard('open'), numbers());
        weather.step(C, -4096, C, false);
        expect(falling(weather)).toHaveLength(16);
        weather.step(C, -4096, C, false);
        expect(falling(weather)).toHaveLength(32);
        for (let i = 0; i < 300; i++) {
            weather.step(C, -4096, C, false);
            expect(falling(weather).length).toBeLessThanOrEqual(MOST_DROPS);
        }
        // As dense as the original: a drop lives 21 to 28 frames.
        expect(falling(weather).length).toBeGreaterThan(200);
    });

    it('stays out of closed rooms and from under water', () => {
        for (const kind of ['rain', 'snow'] as const) {
            for (const place of ['closed', 'water'] as const) {
                const weather = new Weather(kind, yard(place), numbers());
                for (let i = 0; i < 60; i++) weather.step(C, -4096, C, false);
                expect(falling(weather)).toHaveLength(0);
            }
        }
    });

    it('does not come through a roof or a floor', () => {
        // The camera stands under a roof, next to the open.
        const air = new OpenAir([
            room(0, 0, 64, -4096, -16 * SQUARE, 'open'),
            room(0, 0, 64, 0, -3072, 'closed'),
        ]);
        for (const kind of ['rain', 'snow'] as const) {
            const weather = new Weather(kind, air, numbers());
            for (let i = 0; i < 200; i++) {
                weather.step(C, -3500, C, false);
                for (const drop of falling(weather)) expect(drop.y).toBeLessThanOrEqual(-4096 + 23 * 8);
            }
        }
    });

    it('ends at the surface of water', () => {
        const air = new OpenAir([room(0, 0, 64, 0, -8192, 'open'), room(0, 0, 64, 4096, 0, 'water')]);
        const weather = new Weather('rain', air, numbers());
        for (let i = 0; i < 200; i++) {
            weather.step(C, -1024, C, false);
            for (const drop of falling(weather)) expect(drop.y).toBeLessThanOrEqual(23 * 8);
        }
    });

    it('lets drops fall as fast as the original does, with a streak as long as one frame of it', () => {
        const weather = new Weather('rain', yard('open'), numbers());
        weather.step(C, -8192, C, false);
        const before = falling(weather, 0);
        const after = falling(weather, 1);
        after.forEach((drop, i) => {
            const fell = drop.y - before[i]!.y;
            expect(fell).toBeGreaterThanOrEqual(16 * 8);
            expect(fell).toBeLessThanOrEqual(23 * 8);
            expect(drop.dy).toBe(-fell);
        });
    });

    it('lets snow sink slowly, come up and go out softly', () => {
        const weather = new Weather('snow', yard('open'), numbers());
        for (let i = 0; i < 120; i++) weather.step(C, -8192, C, false);
        const before = falling(weather, 0);
        const lights = falling(weather, 1).map((flake, i) => {
            const fell = flake.y - before[i]!.y;
            expect(fell).toBeGreaterThanOrEqual(0);
            expect(fell).toBeLessThanOrEqual(62);
            // The heavier a flake, the faster it falls and the bigger it is.
            expect(flake.size).toBeGreaterThan(9);
            expect(flake.size).toBeLessThan(37);
            return flake.light;
        });
        expect(Math.max(...lights)).toBeCloseTo(120 / 255);
        expect(Math.min(...lights)).toBeLessThan(0.1);
    });

    it('stays within reach of the camera', () => {
        for (const kind of ['rain', 'snow'] as const) {
            const weather = new Weather(kind, yard('open'), numbers());
            for (let i = 0; i < 200; i++) {
                const x = C + i * 100;
                weather.step(x, -8192, C, false);
                if (kind === 'rain') for (const drop of falling(weather)) expect(Math.abs(drop.x - x)).toBeLessThan(6200);
            }
        }
    });

    it('is gone at once when the camera starts elsewhere', () => {
        const weather = new Weather('snow', yard('open'), numbers());
        for (let i = 0; i < 30; i++) weather.step(C, -4096, C, false);
        weather.clear();
        expect(falling(weather)).toHaveLength(0);
    });
});
