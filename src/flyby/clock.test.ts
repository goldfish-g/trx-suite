import { describe, expect, it } from 'vitest';
import { LampClock, roomFlicker, roomPulse, slideOffset, textureStep, waverPixels, waveTurn } from './clock';
import { seeded } from './prepare';

const SECOND = 30;

describe('the textures', () => {
    it('change 6 times a second in TR1 and TR2, 12 times in TR3 and TR4', () => {
        expect([1, 2, 3, 4].map((engine) => textureStep(engine, 10 * SECOND))).toEqual([60, 60, 120, 120]);
        expect(textureStep(1, 4.9)).toBe(0);
        expect(textureStep(1, 5)).toBe(1);
    });

    it('slide down or up their strip and start over', () => {
        expect(slideOffset(-7, 64, 1)).toBe(57);
        expect(slideOffset(-7, 64, 64)).toBeCloseTo(0);
        expect(slideOffset(2, 32, 15)).toBe(30);
        expect(slideOffset(2, 32, 17)).toBe(2);
        for (let frame = 0; frame < 200; frame += 0.7) {
            expect(slideOffset(-11, 32, frame)).toBeGreaterThanOrEqual(0);
            expect(slideOffset(-11, 32, frame)).toBeLessThan(32);
        }
    });
});

describe('the water', () => {
    it('swings once in 32 frames in TR1 and TR2, in 64 in TR3 and TR4', () => {
        expect([1, 2, 3, 4].map((engine) => waveTurn(engine, 16))).toEqual([0.5, 0.5, 0.25, 0.25]);
        expect(waveTurn(1, 32)).toBe(0);
    });

    it('distorts by the original’s two pixels at its size, and not in TR4', () => {
        expect(waverPixels(1, 480)).toEqual([2, 2]);
        expect(waverPixels(3, 480)).toEqual([0, 1]);
        expect(waverPixels(2, 1920)).toEqual([4, 4]);
        expect(waverPixels(4, 480)).toEqual([0, 0]);
    });
});

describe('the light of TR2’s rooms', () => {
    it('goes up and down once in 32 frames', () => {
        expect(roomPulse(8)).toBeCloseTo(1);
        expect(roomPulse(24)).toBeCloseTo(0);
        expect(roomPulse(40)).toBeCloseTo(1);
    });

    it('flickers between dark and full', () => {
        expect(roomFlicker(() => 0)).toBe(0);
        expect(roomFlicker(() => 0.9999)).toBe(1);
    });
});

describe('TR3’s lamps', () => {
    const run = (kind: 'electric' | 'pulse' | 'beacon', frames: number) => {
        const lamp = new LampClock(kind, seeded(1));
        return Array.from({ length: frames }, () => {
            lamp.step();
            return { ...lamp.light };
        });
    };

    it('an electric one comes on in under six seconds and then stays bright', () => {
        const light = run('electric', 300);
        expect(Math.max(...light.slice(0, 16).map(({ r }) => r))).toBeLessThan(0.9);
        for (const { r, b, reach } of light.slice(161)) {
            expect(r).toBeGreaterThanOrEqual((28 * 8) / 255);
            expect(b).toBeGreaterThanOrEqual((30 * 8) / 255);
            expect(reach).toBe(2048);
        }
    });

    it('a pulsing one grows and shrinks between one and four squares', () => {
        const reaches = run('pulse', 200).map(({ reach }) => reach);
        expect(Math.min(...reaches)).toBe(1024);
        expect(Math.max(...reaches)).toBe(3968);
    });

    it('a beacon flashes for 3 of 64 frames', () => {
        expect(run('beacon', 640).filter(({ r }) => r > 0).length).toBe(30);
    });
});
