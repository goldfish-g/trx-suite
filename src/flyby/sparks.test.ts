import { describe, expect, it } from 'vitest';
import type { Emitter, EmitterKind, LevelFires } from './build/emitters';
import { Fires, MOST_SPARKS, SHARED_SPARKS, type Quad } from './sparks';

/** Numbers that look random and are the same in every run. */
function numbers(seed = 1): () => number {
    let s = seed;
    return () => {
        s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
        return s / 0x80000000;
    };
}

const CALM = { x: 0, z: 0 };
const picture = (tile: number) => ({ tile, left: 0, top: 0, right: 1, bottom: 1, reach: [-10, -80, 10, 5] as const });
const emitter = (kind: EmitterKind, changes: Partial<Emitter> = {}): Emitter => ({ kind, room: 0, x: 0, y: 0, z: 0, angle: 0, open: false, size: 0, lights: 0, shade: [1, 1, 1], ...changes });
const level = (...emitters: Emitter[]): LevelFires => ({ emitters, pictures: [0, 1, 2, 3].map(picture), splashes: [10, 11, 12].map(picture), rest: 60 });

function drawn(fires: Fires, part = 1, sees = (_: number) => true): Quad[] {
    const all: Quad[] = [];
    fires.each(part, sees, (quad) => all.push({ ...quad }));
    return all;
}

function after(fires: Fires, frames: number, wind = CALM, x = 0): Fires {
    for (let i = 0; i < frames; i++) fires.step(x, 0, wind);
    return fires;
}

describe('TR1’s and TR2’s fires', () => {
    it('show the next picture in every frame, and start over', () => {
        const fires = new Fires(1, level(emitter('flame', { x: 7, y: -8, z: 9 })), numbers());
        const seen = Array.from({ length: 6 }, () => drawn(after(fires, 1))[0]!);
        expect(seen.map((quad) => quad.picture.tile)).toEqual([1, 2, 3, 0, 1, 2]);
        expect(seen[0]).toMatchObject({ x: 7, y: -8, z: 9, way: 'solid', r: 1 });
    });

    it('let a splash fall near the foot of the waterfall in every frame, and end after its last picture', () => {
        const fires = after(new Fires(2, level(emitter('splash', { x: 10000, shade: [0.5, 0.6, 0.7] })), numbers()), 20);
        const before = drawn(fires);
        const now = drawn(after(fires, 1));
        expect(now.map((quad) => quad.picture.tile)).toEqual([11, 12]);
        // The one that showed its second picture shows its third at the same place.
        expect([now[1]!.x, now[1]!.z]).toEqual([before[0]!.x, before[0]!.z]);
        expect([now[0]!.x, now[0]!.z]).not.toEqual([before[0]!.x, before[0]!.z]);
        for (const quad of now) {
            expect(Math.abs(quad.x - 10000)).toBeLessThanOrEqual(512);
            expect(quad).toMatchObject({ r: 0.5, g: 0.6, b: 0.7 });
        }
    });

    it('are only drawn in rooms the camera sees', () => {
        const fires = after(new Fires(1, level(emitter('flame'), emitter('flame', { room: 5 })), numbers()), 1);
        expect(drawn(fires, 1, (room) => room === 5)).toHaveLength(1);
    });
});

describe('TR3’s fires', () => {
    it('have a still heart, flames that rise and shrink, and smoke above', () => {
        const fires = after(new Fires(3, level(emitter('big')), numbers()), 200);
        const all = drawn(fires);
        // One heart, 10 or 11 flames and 14 to 18 puffs of smoke.
        expect(all.length).toBeGreaterThanOrEqual(24);
        expect(all.length).toBeLessThanOrEqual(31);
        expect(all.filter((quad) => quad.y === 0 && quad.width >= 384 && quad.width <= 444)).not.toHaveLength(0);
        expect(Math.min(...all.map((quad) => quad.y))).toBeLessThan(-512);
        expect(all.every((quad) => quad.way === 'glow' && quad.r <= 1)).toBe(true);
    });

    it('show a softer picture the darker a spark is', () => {
        const fires = after(new Fires(3, level(emitter('big')), numbers()), 200);
        for (const quad of drawn(fires)) {
            const brightest = Math.max(quad.r, quad.g, quad.b) * 255;
            expect(quad.picture.tile).toBe(brightest < 16 ? 3 : brightest < 64 ? 2 : brightest < 96 ? 1 : 0);
        }
    });

    it('burn on a torch in front of it', () => {
        const fires = after(new Fires(3, level(emitter('small', { angle: 0x4000, y: 1000 })), numbers()), 60);
        const heart = drawn(fires).find((quad) => quad.y === 808)!;
        expect(Math.abs(heart.x - 288)).toBeLessThanOrEqual(4);
        expect(heart.width).toBeLessThanOrEqual(47 * 4);
    });

    it('shoot to the side in bursts, against the way they face', () => {
        const fires = new Fires(3, level(emitter('side')), numbers());
        const far = Array.from({ length: 400 }, () => Math.min(0, ...drawn(after(fires, 1)).map((quad) => quad.z)));
        const burst = far.map((z) => z < -1000);
        // A rest of 60 frames, then a burst of 64, in turn.
        const starts = burst.flatMap((on, i) => (on && !burst[i - 1] ? [i] : []));
        expect(starts.length).toBe(3);
        expect(starts[1]! - starts[0]!).toBeGreaterThan(115);
        expect(starts[1]! - starts[0]!).toBeLessThan(135);
        expect(Math.min(...far)).toBeGreaterThan(-4096);
    });

    it('go out far from the camera', () => {
        const fires = after(new Fires(3, level(emitter('big')), numbers()), 100);
        expect(drawn(after(fires, 80, CALM, 21 * 1024))).toEqual([]);
    });

    it('light what is around them, never the same twice', () => {
        const fires = after(new Fires(3, level(emitter('white'), emitter('big', { lights: 2528, x: 100 })), numbers()), 1);
        expect(fires.lights[0]).toBeNull();
        const light = fires.lights[1]!;
        const first = { ...light };
        expect(first.reach).toBe(2048);
        expect(first.r).toBeGreaterThanOrEqual(192 / 255);
        expect(first.b).toBe(0);
        expect(first.x).toBeGreaterThanOrEqual(100);
        expect(first.x).toBeLessThanOrEqual(580);
        after(fires, 1);
        expect({ ...light }).not.toEqual(first);
    });
});

describe('smoke', () => {
    it('drifts with the wind only where its room is open to it', () => {
        const middle = (open: boolean) => {
            const all = drawn(after(new Fires(3, level(emitter('white', { open })), numbers()), 100, { x: 8, z: 0 }));
            return all.reduce((sum, quad) => sum + quad.x, 0) / all.length;
        };
        expect(Math.abs(middle(false))).toBeLessThan(60);
        expect(middle(true)).toBeGreaterThan(120);
    });

    it('takes light away when it is black, four times over in TR3', () => {
        const black = (engine: number) => drawn(after(new Fires(engine, level(emitter('black')), numbers()), 100));
        expect(black(3).every((quad) => quad.way === 'dark')).toBe(true);
        expect(Math.max(...black(3).map((quad) => quad.r))).toBeCloseTo((4 * 32) / 255, 5);
        expect(Math.max(...black(4).map((quad) => quad.r))).toBeCloseTo(96 / 255, 5);
    });

    it('sprays across the foot of a waterfall', () => {
        const mist = drawn(after(new Fires(3, level(emitter('mist')), numbers()), 41));
        expect(mist.length % 4).toBe(0);
        expect(Math.max(...mist.map((quad) => quad.x))).toBeGreaterThan(550);
        expect(Math.min(...mist.map((quad) => quad.x))).toBeLessThan(-550);
        for (const quad of mist) expect(Math.abs(quad.z - 544)).toBeLessThanOrEqual(8);
    });
});

describe('TR4’s fires', () => {
    it('are one fire shown wherever one burns, in three sizes', () => {
        const fires = after(new Fires(4, level(emitter('fire', { size: 2 }), emitter('fire', { size: 1, x: 5000 }), emitter('fire', { size: 0, x: 9000 })), numbers()), 200);
        const all = drawn(fires);
        const each = all.length / 3;
        expect(each).toBeLessThanOrEqual(SHARED_SPARKS);
        expect(each).toBeGreaterThan(14);
        for (let i = 0; i < each; i++) {
            const [big, middle, small] = [all[i]!, all[i + each]!, all[i + 2 * each]!];
            expect(middle.width).toBeCloseTo(big.width / 2, 5);
            expect(small.width).toBeCloseTo(big.width / 4, 5);
            expect(middle.x - 5000).toBeCloseTo(big.x / 2, 5);
            expect(small.r).toBe(big.r);
        }
    });

    it('always keep their heart', () => {
        const fires = new Fires(4, level(emitter('fire', { size: 2 })), numbers());
        for (let i = 0; i < 300; i++) expect(drawn(after(fires, 1)).some((quad) => quad.y === 0 && Math.abs(quad.x) <= 4 && quad.width >= 512)).toBe(true);
    });

    it('shoot jets for a while, then rest over a small fire', () => {
        const fires = new Fires(4, level(emitter('jet', { size: 51, lights: 3840 })), numbers());
        const reach = Array.from({ length: 1000 }, () => (after(fires, 1), fires.lights[0]!.reach / 160));
        const shoots = reach.map((steps) => steps > 12);
        const starts = shoots.flatMap((on, i) => (on && !shoots[i - 1] ? [i] : []));
        expect(starts.length).toBeGreaterThanOrEqual(2);
        // 150 to 213 frames of flames, 180 to 211 of rest.
        expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(330);
        expect(starts[1]! - starts[0]!).toBeLessThanOrEqual(430);
        expect(Math.max(...reach)).toBeLessThanOrEqual(24);
    });

    it('burn in small flames all over a square', () => {
        const all = drawn(after(new Fires(4, level(emitter('spread')), numbers()), 200));
        expect(all.length).toBeGreaterThan(20);
        for (const quad of all) expect(Math.max(Math.abs(quad.x), Math.abs(quad.z))).toBeLessThan(420);
    });
});

describe('the sparks', () => {
    it('move evenly between two frames', () => {
        const fires = after(new Fires(3, level(emitter('white')), numbers()), 101);
        const [last, half, now] = [drawn(fires, 0), drawn(fires, 0.5), drawn(fires, 1)];
        now.forEach((quad, i) => expect(half[i]!.y).toBeCloseTo((last[i]!.y + quad.y) / 2, 5));
        expect(now.some((quad, i) => quad.y !== last[i]!.y)).toBe(true);
    });

    it('are never more than the graphics card is ready for', () => {
        const fires = after(new Fires(3, level(...Array.from({ length: 100 }, () => emitter('big')))), 60);
        expect(drawn(fires).length).toBeLessThanOrEqual(MOST_SPARKS);
        fires.clear();
        expect(drawn(fires)).toEqual([]);
    });
});
