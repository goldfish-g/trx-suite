// What lives in a level, as the route planner sees it: the light its fires
// throw on the walls, and where its fires, smoke and mist are. (Which walls
// are moving water, world.ts marks on the triangles themselves.)

import type { Level } from '../../../shared/level/types.ts';
import { findEmitters, fireLamps, type EmitterKind } from '../build/emitters';
import { brightestLight, lampsAt, type Lamp } from '../build/live';
import { Fires } from '../sparks';

/** A place that burns, smokes or sprays, in file units. */
export interface AlivePlace {
    room: number;
    x: number;
    y: number;
    z: number;
    /** It burns: no smoke, steam or mist. */
    flame: boolean;
}

const SMOKE: ReadonlySet<EmitterKind> = new Set(['splash', 'white', 'black', 'steam', 'mist']);
/** Fires flicker, and jets come and go: their light is averaged over this many frames, ten seconds. */
const FRAMES = 300;
/** Too far from any camera for a fire to make sparks: only its light is wanted. */
const NOWHERE = 1e9;

interface Glow extends Lamp {
    /** 0–1 each, red, green and blue. */
    colour: [number, number, number];
}

export class Alive {
    readonly places: readonly AlivePlace[];
    private readonly lamps: readonly Glow[];
    private readonly brightest: number;
    /** Light falls by the way a corner faces, as in TR4. */
    private readonly faced: boolean;

    constructor(level: Level, flipped: ReadonlySet<number>, none = false) {
        this.brightest = brightestLight(level.engine);
        this.faced = level.engine === 4;
        const found = none ? null : findEmitters(level, flipped);
        this.places = found?.emitters.map(({ kind, room, x, y, z }) => ({ room, x, y, z, flame: !SMOKE.has(kind) })) ?? [];
        const lamps = found === null ? [] : fireLamps(found);
        if (found === null || lamps.length === 0) {
            this.lamps = [];
            return;
        }
        // The fires as the background burns them, with every throw of the
        // dice in the middle, so a level gets the same flights every time.
        const fires = new Fires(level.engine, found, () => 0.5);
        const glows = lamps.map((lamp): Glow => ({ ...lamp, x: 0, y: 0, z: 0, reach: 0, colour: [0, 0, 0] }));
        for (let frame = 0; frame < FRAMES; frame++) {
            fires.step(NOWHERE, NOWHERE, { x: 0, z: 0 });
            for (const glow of glows) {
                const light = fires.lights[glow.emitter!]!;
                glow.x += light.x / FRAMES;
                glow.y += light.y / FRAMES;
                glow.z += light.z / FRAMES;
                glow.reach += light.reach / FRAMES;
                glow.colour[0] += light.r / FRAMES;
                glow.colour[1] += light.g / FRAMES;
                glow.colour[2] += light.b / FRAMES;
            }
        }
        this.lamps = glows;
    }

    /**
     * How bright a corner is that has `light` of its own, with the fires
     * around it, as the background draws it (FlybyLayer.ts). TR4's light
     * falls only on what faces it, so there a corner without a direction
     * (a placed thing) gets none.
     */
    lit(light: number, x: number, y: number, z: number, facing?: { x: number; y: number; z: number }): number {
        if (this.lamps.length === 0 || (this.faced && facing === undefined)) return light;
        const near = lampsAt(this.lamps, x, y, z, this.faced ? facing : undefined);
        const sum = [0, 0, 0];
        for (let i = 0; i < near.length / 2 && near[i]! > 0; i++) {
            const lamp = this.lamps[near[i]! - 1]!;
            const strength = (near[near.length / 2 + i]! / 255) * Math.max(0, 1 - Math.hypot(lamp.x - x, lamp.y - y, lamp.z - z) / lamp.reach);
            for (let c = 0; c < 3; c++) sum[c]! += strength * lamp.colour[c]!;
        }
        const glow = ((Math.min(sum[0]!, 1) + Math.min(sum[1]!, 1) + Math.min(sum[2]!, 1)) / 3) * this.brightest;
        return Math.min(light + glow, Math.max(light, this.brightest));
    }
}
