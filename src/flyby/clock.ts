// How fast things move in a level the menu flies through, as in the
// original programs, which count time in frames, 30 a second.

import type { LampKind } from './build/live';

export const FRAMES_PER_SECOND = 30;

/** How often the textures of a run have moved up a place. TR3 and TR4 move them twice as fast as TR1 and TR2. */
export function textureStep(engine: number, frame: number): number {
    return Math.floor(frame / (engine >= 3 ? 2.5 : 5));
}

/** How far down its strip a sliding texture is, in texels: `speed` texels a frame, starting over after `period`. */
export function slideOffset(speed: number, period: number, frame: number): number {
    const at = (speed * frame) % period;
    return at < 0 ? at + period : at;
}

/** How far through its swing the water is, 0–1: once in 32 frames in TR1 and TR2, in 64 in TR3 and TR4. */
export function waveTurn(engine: number, frame: number): number {
    const period = engine >= 3 ? 64 : 32;
    return (frame % period) / period;
}

/** How far water distorts a room, in pixels to the side and up, on a picture this many pixels high. */
export function waverPixels(engine: number, height: number): [number, number] {
    if (engine > 3) return [0, 0];
    // Two pixels of the original's 480 (one in TR3, up and down only); on a
    // sharper screen a little more, so it stays visible, but less than its share.
    const scale = Math.sqrt(height / 480);
    return engine === 3 ? [0, scale] : [2 * scale, 2 * scale];
}

/** The light of TR2's rooms that flicker, 0–1: another at every frame. */
export function roomFlicker(random: () => number): number {
    return Math.floor(random() * 32) / 31;
}

/** The light of TR2's rooms that pulse, 0–1: up and down in 32 frames. */
export function roomPulse(frame: number): number {
    return (Math.sin((frame / 32) * Math.PI * 2) + 1) / 2;
}

/** A lamp's light at a moment: its colour, where 1 is the texture's own brightness, and how far it reaches, in file units. */
export interface LampLight {
    r: number;
    g: number;
    b: number;
    reach: number;
}

/** One of TR3's lamps, frame by frame. */
export class LampClock {
    readonly light: LampLight = { r: 0, g: 0, b: 0, reach: 1 };
    private life = 0;
    private readonly kind: Exclude<LampKind, 'fire'>;
    private readonly random: () => number;

    constructor(kind: Exclude<LampKind, 'fire'>, random: () => number) {
        this.kind = kind;
        this.random = random;
    }

    private below(n: number): number {
        return Math.floor(this.random() * n);
    }

    private shine(red: number, green: number, blue: number, falloff: number): void {
        this.light.r = red / 255;
        this.light.g = green / 255;
        this.light.b = blue / 255;
        this.light.reach = falloff * 128;
    }

    /** One frame on. */
    step(): void {
        if (this.kind === 'electric') this.electric();
        else if (this.kind === 'pulse') this.pulse();
        else this.beacon();
    }

    /** A neon tube coming on: sparks, flashes, a dim glow, then its full light, never quite still. */
    private electric(): void {
        let level: number;
        let blue: number;
        if (this.life < 16) {
            level = this.below(8) * 4;
            blue = level + this.below(4);
            this.life++;
        } else if (this.life < 96) {
            level = this.life % 16 !== 0 && this.below(8) !== 0 ? this.below(8) : 24 - this.below(8);
            blue = level + this.below(4);
            this.life++;
        } else if (this.life < 160) {
            level = 12 - this.below(4);
            blue = level + this.below(4);
            this.life = this.life > 128 && this.below(32) === 0 ? 160 : this.life + 1;
        } else {
            level = 31 - this.below(4);
            blue = 31 - this.below(2);
        }
        this.shine(level * 8, level * 8, blue * 8, 16);
    }

    /** An orange light that grows and shrinks. */
    private pulse(): void {
        this.life += 728;
        let falloff = Math.min(31, Math.floor(Math.abs(32 * Math.sin((this.life / 65536) * Math.PI * 2))));
        if (falloff < 8) {
            falloff = 8;
            this.life += 2048;
        }
        this.shine(255, 96, 0, falloff);
    }

    /** A short white flash every 64 frames. */
    private beacon(): void {
        this.life = (this.life + 1) % 64;
        if (this.life < 3) this.shine(255 - this.below(4), 255 - this.below(4), 255 - this.below(32), 16);
        else this.shine(0, 0, 0, 16);
    }
}
