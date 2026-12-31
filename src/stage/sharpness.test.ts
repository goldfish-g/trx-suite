import { describe, expect, it } from 'vitest';
import { LENS_FADES, Sharpness, type Kept } from './sharpness';

const FULL = 1.5;
/** A screen shows a frame at its next refresh, 60 times a second. */
const shown = (ms: number) => Math.max(1, Math.ceil(ms / (1000 / 60) - 0.01)) / 60;

/**
 * Draws for so many minutes on a device that takes `cost(share, second, lens)`
 * milliseconds a frame, where `share` is how many of the pixels it draws.
 * Returns each change as [second, ratio], and how many seconds the lens was on and when it last changed.
 */
function draw(minutes: number, cost: (share: number, second: number, lens: boolean) => number, sharpness = new Sharpness(FULL)) {
    const changes: [number, number][] = [];
    const lens = { on: sharpness.lens, seconds: 0, last: 0, first: Infinity };
    for (let second = 0; second < minutes * 60; ) {
        const elapsed = shown(cost((sharpness.ratio / FULL) ** 2, second, sharpness.lens));
        second += elapsed;
        if (sharpness.lens) lens.seconds += elapsed;
        if (sharpness.frame(elapsed)) changes.push([second, sharpness.ratio]);
        if (sharpness.lens !== lens.on) lens.first = Math.min(lens.first, (lens.last = second));
        lens.on = sharpness.lens;
    }
    return { ratio: sharpness.ratio, changes, lens, kept: sharpness.kept };
}
const last = (changes: [number, number][]) => changes.at(-1)?.[0] ?? 0;
const savingPower = 1000 / 30;

describe('how sharp the menu is drawn', () => {
    it('stays at its best on a quick device', () => {
        expect(draw(60, () => 5).changes).toEqual([]);
    });

    it('comes back for a phone that saves power, and stays', () => {
        const { ratio, changes } = draw(60, () => savingPower);
        expect(ratio).toBe(FULL);
        expect(last(changes)).toBeLessThan(11);
    });

    it('goes down only once for a phone that saves power now and then', () => {
        const { ratio, changes } = draw(60, (_, second) => (second % 240 > 120 ? savingPower : 5));
        expect(ratio).toBe(FULL);
        expect(last(changes)).toBeLessThan(120 + 11);
    });

    it('settles where a slow device draws smoothly', () => {
        const slow = (share: number) => 50 * share;
        const { ratio, changes } = draw(180, slow);
        expect(shown(slow((ratio / FULL) ** 2))).toBeCloseTo(1 / 60);
        expect(ratio).toBeGreaterThan(0.6);
        expect(last(changes)).toBeLessThan(90);
    });

    it('stays at the fewest pixels where even they are drawn slowly', () => {
        const { ratio, changes } = draw(60, (share) => 40 + 180 * share);
        expect(ratio).toBe(0.6);
        expect(changes.length).toBe(5);
    });

    it('goes down again for a level too heavy for a phone that saves power', () => {
        const { ratio, changes } = draw(60, (share, second) => Math.max(savingPower, second > 60 ? 90 * share : 0));
        expect(ratio).toBeLessThan(1);
        expect(last(changes)).toBeLessThan(90);
    });

    it('gives back what a slow start took', () => {
        const { ratio } = draw(3, (_, second) => (second < 4 ? 60 : 5));
        expect(ratio).toBe(FULL);
    });

    it('draws through the lens where that comes easily', () => {
        expect(draw(60, (_, __, lens) => (lens ? 14 : 5)).lens).toMatchObject({ on: true, last: 0 });
    });

    it('gives up the lens before a single pixel, soon and for good', () => {
        const { ratio, lens } = draw(60, (_, __, on) => (on ? 25 : 12));
        expect(ratio).toBe(FULL);
        expect(lens.on).toBe(false);
        expect(lens.first).toBeLessThan(1.2);
        expect(lens.seconds).toBeLessThan(2.5);
    });

    it('gives up the lens for a frame missed every now and then, too', () => {
        let frame = 0;
        const { ratio, lens } = draw(60, (_, __, on) => (on && frame++ % 6 === 0 ? 25 : 12));
        expect(ratio).toBe(FULL);
        expect(lens.on).toBe(false);
        expect(lens.seconds).toBeLessThan(20);
    });

    it('takes the lens back after a slow start, and for a phone that saves power', () => {
        expect(draw(3, (_, second) => (second < 4 ? 60 : 5)).lens.on).toBe(true);
        expect(draw(3, () => savingPower).lens.on).toBe(true);
    });

    it('leaves the lens off where pixels had to go', () => {
        expect(draw(60, (share) => 50 * share).lens.on).toBe(false);
    });

    it('gives up the lens at once where it brings ten frames a second', () => {
        expect(draw(1, (_, __, on) => (on ? 100 : 15)).lens.first).toBeLessThan(1.5);
    });

    it('draws fewer pixels where every fifth frame is late', () => {
        let frame = 0;
        const { ratio, changes } = draw(10, (share) => (share > 0.7 && frame++ % 5 === 0 ? 25 : 12));
        expect(ratio).toBeLessThan(FULL);
        expect(changes[0]![0]).toBeLessThan(30);
    });

    it('begins where a slow device settled, and tries the lens there twice in all', () => {
        const slow = (share: number, _: number, on: boolean) => (on ? 100 : 20 * share);
        const first = draw(10, slow);
        const second = draw(10, slow, new Sharpness(FULL, first.kept));
        const third = draw(10, slow, new Sharpness(FULL, second.kept));
        expect(second.ratio).toBe(first.ratio);
        expect(third.lens).toMatchObject({ on: false, seconds: 0 });
        expect(third.changes.length).toBeLessThanOrEqual(2);
    });

    it('gives a quick device all of it back after one bad day', () => {
        const bad = draw(1, () => 60);
        expect(bad.kept).toMatchObject({ ratio: 0.6 });
        const good = draw(3, () => 5, new Sharpness(FULL, bad.kept));
        expect(good.ratio).toBe(FULL);
        expect(good.lens.on).toBe(true);
        expect(good.kept.lensFailed).toBe(0);
    });

    it('tries the lens once more the next day, also after it failed twice', () => {
        const heavy = (_: number, __: number, on: boolean) => (on ? 100 : 12);
        const visit = (kept: Kept | undefined, now: number, cost: (...args: Parameters<typeof heavy>) => number, minutes = 5) => draw(minutes, cost, new Sharpness(FULL, kept, now));
        const day = 5 * LENS_FADES;
        const first = visit(undefined, day, heavy);
        const again = visit(first.kept, day + 60_000, heavy);
        expect(again.kept.lensFailed).toBe(2);
        expect(visit(again.kept, day + 120_000, heavy).lens.seconds).toBe(0);
        // The device was only busy: from the next day on it has the lens again.
        const next = visit(again.kept, day + LENS_FADES + 60_000, () => 5);
        expect(next.lens.on).toBe(true);
        expect(next.kept).toMatchObject({ ratio: null, lensFailed: 0 });
        expect(visit(next.kept, day + LENS_FADES + 120_000, () => 5).lens).toMatchObject({ on: true, last: 0 });
        // It is too slow for it: a short try a day, and no more.
        const slow = visit(again.kept, day + LENS_FADES + 60_000, heavy);
        expect(slow.lens.seconds).toBeGreaterThan(0);
        expect(slow.lens.seconds).toBeLessThan(2);
        expect(visit(slow.kept, day + LENS_FADES + 120_000, heavy).lens.seconds).toBe(0);
        // A clock that was set back does not keep the lens away.
        expect(visit(again.kept, 0, () => 5).lens.on).toBe(true);
    });

    it('gives a quick device everything back after several bad days in a row', () => {
        let kept: Kept | undefined;
        for (let day = 1; day <= 7; day++)
            for (let visit = 0; visit < 3; visit++) kept = draw(2, () => 60, new Sharpness(FULL, kept, (day * 24 + visit) * 3600 * 1000)).kept;
        expect(kept!.ratio).toBe(0.6);
        const good = draw(2, () => 5, new Sharpness(FULL, kept, (7 * 24 + 5) * 3600 * 1000));
        expect(good.ratio).toBe(FULL);
        expect(good.lens.on).toBe(true);
        expect(good.kept).toMatchObject({ ratio: null, lensFailed: 0 });
    });

    it('does not keep what went wrong while the page was loading', () => {
        const busy = (_: number, second: number) => (second < 4 ? 60 : 5);
        const first = new Sharpness(FULL);
        const short = draw(4 / 60, busy, first);
        expect(short.lens.on).toBe(false);
        expect(short.kept).toMatchObject({ ratio: null, lensFailed: 0 });
        expect(new Sharpness(FULL, short.kept).lens).toBe(true);
        // The same when another level is fetched later on.
        const later = new Sharpness(FULL);
        draw(1, () => 5, later);
        later.loading();
        expect(draw(4 / 60, busy, later).kept).toMatchObject({ ratio: null, lensFailed: 0 });
        // But not once it had time enough.
        const slow = new Sharpness(FULL);
        draw(1, () => 5, slow);
        expect(draw(4 / 60, busy, slow).kept.lensFailed).toBe(1);
    });

    it('begins with everything on another screen, after one with fewer pixels', () => {
        const small = new Sharpness(1);
        draw(1, () => 5, small);
        expect(new Sharpness(FULL, small.kept)).toMatchObject({ ratio: FULL, lens: true });
    });

    it('settles on a device that swings between two paces, however long they last', () => {
        for (const slow of [0.5, 1, 2, 3, 5, 8, 13, 30])
            for (const quick of [0.5, 1, 2, 5, 11, 13, 30, 60]) {
                const swing = (cost: (share: number) => number) => draw(90, (share, second) => (second % (slow + quick) < slow ? cost(share) : 5));
                const where = `${slow} s slow, ${quick} s quick`;
                const pacing = swing(() => savingPower);
                expect(last(pacing.changes), where).toBeLessThan(60 * 60);
                const weak = swing((share) => 70 * share);
                expect(last(weak.changes), where).toBeLessThan(60 * 60);
            }
    });

    it('settles whatever the pace does', () => {
        let seed = 7;
        const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        for (let run = 0; run < 60; run++) {
            let until = 0;
            let fixed = 0;
            let pixels = 0;
            const { changes } = draw(120, (share, second) => {
                if (second >= until) {
                    until = second + random() ** 3 * 120;
                    fixed = random() * 45;
                    pixels = random() < 0.5 ? 0 : random() * 120;
                }
                return fixed + pixels * share;
            });
            expect(changes.length).toBeLessThan(60);
        }
    });
});
