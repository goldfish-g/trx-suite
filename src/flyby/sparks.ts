// The fires, smoke and mist of a level the menu flies through, frame by
// frame, by the rules of the original programs, 30 frames a second: TR1 and
// TR2 show one picture after another, TR3 and TR4 let glowing sparks rise.
// Where they are is in build/emitters.ts; SparkMesh.ts draws them.

import type { Emitter, LevelFires, Picture } from './build/emitters';

/** The breeze that moves smoke, in file units a frame. */
export interface Breeze {
    x: number;
    z: number;
}

/** Sparks only show up to here, so nothing burns farther away. */
const REACH = 20 * 1024;
/** How many sparks fly at once at most; no level of the games comes near it. */
export const MOST_SPARKS = 768;
/** TR4 keeps one fire of this many sparks, and shows it wherever something burns. */
export const SHARED_SPARKS = 20;
/** As many of those as the original shows at once. */
export const MOST_SHARED_FIRES = 32;
/** The angles of a spark: 4096 to a turn. */
const TURN = 4096;

/** The 16 places on a square where small flames come up, from its middle. */
const SPOTS = [9, 24, 40, 55].flatMap((z) => [9, 24, 40, 55].map((x) => [x * 16 - 512, z * 16 - 512] as const));

interface Spark {
    /** Frames it still has, 0 for a free place, and how many it had. */
    life: number;
    lives: number;
    /** Its colour goes from the first to the second in the first frames, and to black in the last ones. */
    from: readonly [number, number, number];
    to: readonly [number, number, number];
    fadeIn: number;
    fadeOut: number;
    x: number;
    y: number;
    z: number;
    /** Speed, 32 to a file unit a frame; what the frame adds to its fall, and the fastest it gets. */
    vx: number;
    vy: number;
    vz: number;
    lift: number;
    fastest: number;
    /** Every frame it loses this power of ½ of its speed to the sides and up; 0 for none. */
    slows: number;
    sinks: number;
    angle: number;
    spin: number;
    /** Width and height at the start and at the end, in file units. */
    size: readonly [number, number, number, number];
    /** The wind moves it. */
    blown: boolean;
    /** It darkens what is behind it. */
    black: boolean;
    /** It has just begun. */
    fresh: boolean;
    /** As it shows now, then as it did a frame ago. */
    now: Look;
    before: Look;
}

interface Look {
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    angle: number;
    r: number;
    g: number;
    b: number;
}

/** What to draw: a picture that faces the camera, around a place in file units. */
export interface Quad extends Look {
    picture: Picture;
    /** 'glow' adds its light, 'dark' takes light away, 'solid' covers what is behind it. */
    way: 'glow' | 'dark' | 'solid';
}

/** The light a fire throws, as a lamp's (clock.ts), and where it is now. */
export interface FireLight {
    x: number;
    y: number;
    z: number;
    r: number;
    g: number;
    b: number;
    reach: number;
}

const DARK: readonly [number, number, number] = [0, 0, 0];

function look(): Look {
    return { x: 0, y: 0, z: 0, width: 0, height: 0, angle: 0, r: 0, g: 0, b: 0 };
}

function grey(level: number): readonly [number, number, number] {
    return [level, level, level];
}

/** A number of sparks and how each goes on from frame to frame. */
class Pool {
    readonly sparks: Spark[] = [];
    private readonly most: number;
    /** So many places, from the first, are only filled by name. */
    private readonly kept: number;
    private next = 0;
    /** TR4 takes a spark away once it is nearly black. */
    private readonly early: boolean;

    constructor(most: number, early: boolean, kept = 0) {
        this.most = most;
        this.kept = kept;
        this.early = early;
    }

    clear(): void {
        for (const spark of this.sparks) spark.life = 0;
    }

    /** Starts a spark in a free place, or in that of the one nearest its end. */
    add(start: Partial<Spark> & Pick<Spark, 'life' | 'from' | 'to' | 'size'>, place = this.free()): void {
        const old = this.sparks[place];
        this.sparks[place] = {
            fadeIn: 1, fadeOut: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, lift: 0, fastest: 0, slows: 0, sinks: 0, angle: 0, spin: 0,
            blown: false, black: false, ...start, lives: start.life, fresh: true, now: old?.now ?? look(), before: old?.before ?? look(),
        };
    }

    private free(): number {
        const { sparks, kept } = this;
        const others = sparks.length - kept;
        let best = kept;
        for (let i = 0; i < others; i++) {
            const at = kept + ((this.next + i) % others);
            if (sparks[at]!.life <= 0) {
                this.next = at - kept + 1;
                return at;
            }
            if (sparks[at]!.life < sparks[best]!.life) best = at;
        }
        if (sparks.length < this.most) return sparks.length;
        this.next = best - kept + 1;
        return best;
    }

    /** One frame on. */
    step(wind: Breeze): void {
        for (const spark of this.sparks) {
            if (spark.life <= 0 || --spark.life === 0) continue;
            const { now, before } = spark;
            Object.assign(before, now);
            const lived = spark.lives - spark.life;
            const { from, to } = spark;
            if (lived < spark.fadeIn) {
                const part = lived / spark.fadeIn;
                now.r = from[0] + (to[0] - from[0]) * part;
                now.g = from[1] + (to[1] - from[1]) * part;
                now.b = from[2] + (to[2] - from[2]) * part;
            } else {
                const part = Math.min(1, spark.life / spark.fadeOut);
                now.r = to[0] * part;
                now.g = to[1] * part;
                now.b = to[2] * part;
                if (this.early && part < 1 && Math.max(now.r, now.g, now.b) < 8) {
                    spark.life = 0;
                    continue;
                }
            }
            spark.angle += spark.spin;
            spark.vy += spark.lift;
            if (spark.fastest !== 0 && Math.abs(spark.vy) > Math.abs(spark.fastest * 32)) spark.vy = Math.sign(spark.vy) * Math.abs(spark.fastest * 32);
            if (spark.slows > 0) {
                spark.vx -= spark.vx >> spark.slows;
                spark.vz -= spark.vz >> spark.slows;
            }
            if (spark.sinks > 0) spark.vy -= spark.vy >> spark.sinks;
            spark.x += (spark.vx >> 5) + (spark.blown ? wind.x >> 1 : 0);
            spark.y += spark.vy >> 5;
            spark.z += (spark.vz >> 5) + (spark.blown ? wind.z >> 1 : 0);
            const part = lived / spark.lives;
            const { size } = spark;
            now.x = spark.x;
            now.y = spark.y;
            now.z = spark.z;
            now.angle = (spark.angle / TURN) * Math.PI * 2;
            now.width = size[0] + (size[2] - size[0]) * part;
            now.height = size[1] + (size[3] - size[1]) * part;
            if (spark.fresh) Object.assign(before, now);
            spark.fresh = false;
        }
    }
}

/** What a fire remembers from one frame to the next. */
interface State {
    /** TR3's flames to the side: frames left of a burst, then of the rest after it. TR4's jets: frames left of the rest, then of a burst. */
    burst: number;
    rest: number;
    /** TR4's jets: how high the fire at their foot burns, of 256, and how far they shoot. */
    fire: number;
    reach: number;
    /** Where on the square small flames come up now, and for how long. */
    spot: number;
    stays: number;
}

export class Fires {
    /** The light of each emitter, or null for one that throws none. */
    readonly lights: (FireLight | null)[];
    private readonly fires: LevelFires;
    private readonly engine: number;
    private readonly random: () => number;
    private readonly sparks: Pool;
    /** TR4's one fire that burns wherever there is one. */
    private readonly shared: Pool | null;
    private readonly states: State[];
    private frame = 0;
    /** TR1 and TR2: where each splash fell, two numbers each, for as many frames back as they have pictures. */
    private readonly fallen: Float32Array;

    constructor(engine: number, fires: LevelFires, random: () => number = Math.random) {
        this.engine = engine;
        this.fires = fires;
        this.random = random;
        this.sparks = new Pool(MOST_SPARKS, engine === 4);
        this.shared = engine === 4 && fires.emitters.some(({ kind }) => kind === 'fire' || kind === 'jet') ? new Pool(SHARED_SPARKS, true, 1) : null;
        this.states = fires.emitters.map(() => ({ burst: 0, rest: 0, fire: 256, reach: 0, spot: this.below(64), stays: 0 }));
        fires.emitters.forEach((emitter, i) => {
            if (emitter.kind === 'jet') this.states[i]!.rest = 90 + this.below(64);
        });
        this.lights = fires.emitters.map((emitter) => (emitter.lights > 0 ? { x: emitter.x, y: emitter.y, z: emitter.z, r: 0, g: 0, b: 0, reach: 1 } : null));
        this.fallen = new Float32Array(fires.emitters.length * fires.splashes.length * 2);
    }

    private below(n: number): number {
        return Math.floor(this.random() * n);
    }

    /** Somewhere up to `n` file units to either side of nothing. */
    private around(n: number): number {
        return this.below(n * 2) - n;
    }

    /** Takes all sparks away, for a camera that starts somewhere else. */
    clear(): void {
        this.sparks.clear();
        this.shared?.clear();
    }

    /** One frame on, for a camera at this place, in file units. */
    step(x: number, z: number, wind: Breeze): void {
        this.frame++;
        if (this.shared !== null) this.feed(this.shared);
        this.fires.emitters.forEach((emitter, i) => {
            const state = this.states[i]!;
            this.keep(emitter, state, i, Math.abs(emitter.x - x) <= REACH && Math.abs(emitter.z - z) <= REACH);
            const light = this.lights[i];
            if (light !== null && light !== undefined) this.shine(emitter, state, light);
        });
        this.sparks.step(wind);
        this.shared?.step(wind);
    }

    /** What an emitter does in a frame; far from the camera it only keeps time. */
    private keep(emitter: Emitter, state: State, index: number, near: boolean): void {
        const { x, y, z } = emitter;
        const { frame } = this;
        const [sin, cos] = direction(emitter.angle);
        switch (emitter.kind) {
            case 'flame':
            case 'fire':
                return;
            case 'splash': {
                const { splashes } = this.fires;
                const at = (index * splashes.length + (frame % splashes.length)) * 2;
                this.fallen[at] = this.around(512);
                this.fallen[at + 1] = this.around(512);
                return;
            }
            case 'big':
                if (!near) return;
                if (frame % 4 === 0) {
                    this.flame(x, y, z, 128, true);
                    this.flameSmoke(x, y, z);
                }
                this.glow(x, y, z, 96 + this.below(16));
                return;
            case 'small': {
                if (!near) return;
                const [fx, fz] = [x + 288 * sin, z + 288 * cos];
                this.glow(fx, y - 192, fz, 32 + this.below(16));
                if (frame % 8 < 2) {
                    this.flame(fx, y - 224, fz, 64, false);
                    this.flameSmoke(fx, y, fz);
                }
                return;
            }
            case 'grate':
            case 'spread': {
                if (state.stays > 0) state.stays--;
                else {
                    state.stays = 8 + this.below(4);
                    const spot = this.below(64);
                    state.spot = spot === state.spot ? (spot + 13) % 64 : spot;
                }
                const [dx, dz] = SPOTS[frame % 2 === 0 ? state.spot & 7 : (state.spot >> 3) + 8]!;
                if (near) this.lick(x + dx, y, z + dz);
                return;
            }
            case 'side':
                this.sideways(emitter, state, sin, cos, near);
                return;
            case 'jet':
                this.jet(emitter, state, sin, cos, near);
                return;
            case 'mist':
                if (near && frame % 4 === 0) this.mist(x, y, z, sin, cos);
                return;
            default:
                if (near && frame % (emitter.kind === 'steam' ? 8 : 4) === 0) this.smoke(emitter);
        }
    }

    /** Half of all sparks turn. */
    private spinning(least: number, more: number): { angle: number; spin: number } {
        return { angle: this.below(TURN), spin: (least + this.below(more)) * (this.below(2) === 0 ? 1 : -1) };
    }

    private hot(): Pick<Spark, 'from' | 'to'> {
        return { from: [255, 48 + this.below(32), 48], to: [192 + this.below(64), 128 + this.below(64), 32] };
    }

    /** Gas burns blue at first. */
    private gas(): Pick<Spark, 'from' | 'to'> {
        const start = 48 + this.below(32);
        return { from: [start, start, 192 + this.below(64)], to: [192 + this.below(64), 128 + this.below(64), 32] };
    }

    /** TR3: the still heart of a fire, another one every frame. */
    private glow(x: number, y: number, z: number, size: number): void {
        const colour = [192 + this.below(64), 128 + this.below(64), 64] as const;
        const wide = size * 4;
        this.sparks.add({ life: 2, from: colour, to: colour, x: x + this.around(4), y, z: z + this.around(4), size: [wide, wide, wide, wide] });
    }

    /** TR3: a flame that rises and shrinks. */
    private flame(x: number, y: number, z: number, size: number, big: boolean): void {
        const wide = (size + this.below(32)) * 4;
        this.sparks.add({
            ...this.hot(),
            life: 40 + this.below(8), fadeIn: 20 + this.below(4), fadeOut: 8,
            x: x + this.around(16), y, z: z + this.around(16),
            vx: this.around(128), vy: -16 - this.below(16), vz: this.around(128),
            lift: -16 - this.below(32), fastest: -16 - this.below(8), slows: big ? 5 : 3, sinks: big ? 0 : 3,
            ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
            size: [wide, wide, wide / 16, wide / 16],
        });
    }

    /** TR3: the thin smoke over a flame. */
    private flameSmoke(x: number, y: number, z: number): void {
        const wide = (64 + this.below(64)) * 8;
        this.sparks.add({
            life: 57 + this.below(16), from: DARK, to: grey(32), fadeIn: 32 + this.below(8), fadeOut: 16,
            x: x + this.around(8), y: y - 256 - this.below(128), z: z + this.around(8),
            vx: this.around(128), vy: -16 - this.below(16), vz: this.around(128),
            lift: -16 - this.below(16), fastest: -8 - this.below(8), slows: 4,
            ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
            size: [wide / 4, wide / 4, wide, wide],
        });
    }

    /** A small flame that shoots up out of the ground. */
    private lick(x: number, y: number, z: number): void {
        const wide = (32 + this.below(32)) * 4;
        const times = this.engine === 4 ? { life: 28 + this.below(4), fadeIn: 8 + this.below(4), fadeOut: 16 } : { life: 16 + this.below(4), fadeIn: 5 + this.below(4), fadeOut: 6 };
        this.sparks.add({
            ...this.gas(), ...times,
            x: x + this.around(8), y, z: z + this.around(8),
            vx: this.around(16), vy: -1024 - this.below(512), vz: this.around(16), slows: 4, sinks: 4,
            ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
            size: [wide, wide, wide / 4, wide / 4],
        });
    }

    /** TR3's flames to the side: a burst that swells and dies down, then only now and then a small flame. */
    private sideways({ x, y, z }: Emitter, state: State, sin: number, cos: number, near: boolean): void {
        const off = 512 + this.below(256);
        const shoots = near && this.frame % 2 === 1;
        if (state.rest > 0) {
            state.rest--;
            if (shoots) this.shoot(x + off * sin, y, z + off * cos, sin, cos, this.below(8) === 0 ? 1 : 0, true);
        } else if (state.burst > 0) {
            const { burst } = state;
            if (shoots) this.shoot(x + off * sin, y, z + off * cos, sin, cos, burst > 112 ? (129 - burst) >> 1 : burst < 18 ? (burst >> 1) + 1 : 9, false);
            state.burst -= 2;
        } else {
            state.burst = 128;
            state.rest = this.fires.rest;
        }
    }

    private shoot(x: number, y: number, z: number, sin: number, cos: number, speed: number, small: boolean): void {
        const fast = 2 * (small ? speed * 128 + this.below(32) : speed * 256 + this.below(512));
        const wide = (small ? (128 + this.below(32)) >> 2 : 128 + this.below(32)) * 8;
        this.sparks.add({
            ...this.gas(),
            life: 28 + this.below(8), fadeIn: 12 + this.below(4), fadeOut: 8,
            x: x + this.around(16), y: y + this.around(16), z: z + this.around(16),
            // Against the way it faces: it stands at the far end.
            vx: this.around(64) - Math.round(fast * sin), vy: -6 - this.below(8), vz: this.around(64) - Math.round(fast * cos),
            lift: -8 - this.below(16), fastest: -8 - this.below(8), slows: 4,
            size: [wide / 2, wide / 2, wide, wide],
        });
    }

    /** TR4's jets: some shoot all the time, others rest over a small fire and then shoot for a while. */
    private jet(emitter: Emitter, state: State, sin: number, cos: number, near: boolean): void {
        const way = emitter.size & 7;
        const steady = 256 + ((3072 * this.frame) & 0x1c00);
        if (way === 2 || way === 7) {
            state.fire = 0;
            state.reach = 8192;
            if (near) this.shootFar(emitter, sin, cos, steady, false);
            return;
        }
        if (state.rest > 0) {
            state.reach -= Math.ceil(state.reach / 4);
            state.fire = Math.min(256, state.fire + 8);
            if (--state.rest === 0) state.burst = 150 + this.below(64);
        } else {
            if (--state.burst === 0) state.rest = emitter.size >> 3 === 0 ? 60 + this.below(64) : 30 * (emitter.size >> 3) + this.below(32);
            state.fire = Math.max(0, state.fire - 8);
            state.reach = Math.min(8192, state.reach + 512);
        }
        if (near && state.reach > 0) this.shootFar(emitter, sin, cos, state.reach < 8192 ? state.reach : steady, way === 1);
    }

    private shootFar({ x, y, z }: Emitter, sin: number, cos: number, reach: number, up: boolean): void {
        const far = Math.max(512, reach + this.below(512));
        const wide = (16 + this.below(16) + (far >> 6)) * 4;
        const along = far - (far >> 2);
        this.sparks.add({
            ...this.gas(),
            life: 16 + this.below(8) + (far >> 9), fadeIn: 8, fadeOut: 8,
            x: x + this.around(16), y: y + this.around(16) - (up ? 0 : 64), z: z + this.around(16),
            vx: up || Math.abs(sin) < 0.5 ? this.around(128) : -Math.sign(sin) * along,
            vy: up ? -far : this.around(128),
            vz: up || Math.abs(cos) < 0.5 ? this.around(128) : -Math.sign(cos) * along,
            lift: up ? -16 - this.below(32) : -((far >> 9) + this.below(far >> 8)),
            slows: 3, sinks: 3,
            size: [wide / 2, wide / 2, up ? wide * 1.25 : wide, up ? wide * 1.25 : wide],
        });
    }

    /** The spray at the foot of a waterfall: four puffs side by side. */
    private mist(x: number, y: number, z: number, sin: number, cos: number): void {
        const out = this.engine === 4 ? 136 : 544;
        for (const across of [576, 203, -203, -576]) {
            const side = across + this.around(16);
            const wide = (12 + this.below(8)) * 64;
            this.sparks.add({
                life: 6 + this.below(4), from: grey(128), to: grey(192), fadeIn: 2, fadeOut: 4,
                x: x + out * sin + side * cos + this.around(8), y: y + this.around(8), z: z + out * cos - side * sin + this.around(8),
                ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
                size: [wide / 2, wide / 2, wide, wide],
            });
        }
    }

    /** Smoke and steam that rise by themselves. */
    private smoke({ kind, x, y, z, open }: Emitter): void {
        const steam = kind === 'steam';
        const black = kind === 'black';
        const half = steam ? 1 : 0;
        const common = { from: DARK, vx: this.around(128), vy: (-16 - this.below(16)) >> half, vz: this.around(128), blown: open, black };
        if (this.engine === 4) {
            const wide = (128 + this.below(32)) * 4;
            this.sparks.add({
                ...common, ...this.spinning(8, 8),
                life: 28 + this.below(8) + (steam ? 16 : 0), to: grey(black ? 96 : steam ? 32 : 64), fadeIn: 8 + this.below(4), fadeOut: 16,
                x: x + this.around(32), y: y + this.around(32), z: z + this.around(32),
                lift: (-8 - this.below(16)) >> half, fastest: (-8 - this.below(8)) >> half, slows: 3,
                size: [wide / 4, wide / 4, wide, wide],
            });
            return;
        }
        const wide = (128 + this.below(32)) * 8;
        const high = wide + (32 + this.below(32)) * 8;
        this.sparks.add({
            ...common, ...(this.below(2) === 0 ? {} : this.spinning(4, 8)),
            life: 96 + this.below(16), to: grey(steam ? 24 : 32), fadeIn: 16 + this.below(8), fadeOut: 64,
            x: x + this.around(8), y: y + this.around(8), z: z + this.around(8),
            lift: (-8 - this.below(8)) >> half, fastest: (-4 - this.below(8)) >> half, slows: 4,
            size: [wide / 4, high / 16, wide, high],
        });
    }

    /** TR4: keeps the shared fire burning. */
    private feed(pool: Pool): void {
        const { frame } = this;
        const heart = [192 + this.below(64), 96 + this.below(64), 64] as const;
        const wide = (128 + this.below(32)) * 4;
        pool.add({ life: 8, from: heart, to: heart, x: this.around(4), z: this.around(4), size: [wide, wide, wide, wide] }, 0);
        if (frame % 4 === 0) {
            const flame = (128 + this.below(32)) * 4;
            pool.add({
                ...this.hot(),
                life: 32 + this.below(8), fadeIn: 8 + this.below(4), fadeOut: 8,
                x: this.below(32) * 4 - 64, z: this.below(32) * 4 - 64,
                vx: this.around(128) * 2, vy: -16 - this.below(16), vz: this.around(128) * 2,
                lift: -32 - this.below(32), fastest: -16 - this.below(8), slows: 5,
                ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
                size: [flame, flame, flame / 16, flame / 16],
            });
        }
        if (frame % 8 === 0) {
            const smoke = (128 + this.below(128)) * 4;
            pool.add({
                life: 57 + this.below(16), from: DARK, to: grey(32), fadeIn: 32 + this.below(8), fadeOut: 16,
                x: this.around(8), y: -256 - this.below(128), z: this.around(8),
                vx: this.around(128), vy: -16 - this.below(16), vz: this.around(128),
                lift: -16 - this.below(16), fastest: -8 - this.below(8), slows: 4,
                ...(this.below(2) === 0 ? {} : this.spinning(16, 16)),
                size: [smoke / 4, smoke / 4, smoke, smoke],
            });
        }
    }

    /** The light of a fire in this frame: never quite the same, and in TR3 never quite in the same place. */
    private shine(emitter: Emitter, state: State, light: FireLight): void {
        light.r = (192 + this.below(64)) / 255;
        light.g = (96 + this.below(32)) / 255;
        if (this.engine === 4) {
            // How far the original's light reaches: 5/8 of a quarter of a square for each step.
            light.reach = 160 * this.strengthOf(emitter, state);
            return;
        }
        light.x = emitter.x + this.below(16) * 32;
        light.y = emitter.y + this.below(16) * 32;
        light.z = emitter.z + this.below(16) * 32;
        let steps = emitter.kind === 'big' ? 16 : emitter.kind === 'small' ? 12 : 8;
        if (emitter.kind === 'side') {
            const [sin, cos] = direction(emitter.angle);
            const along = state.rest > 0 ? 0 : state.burst < 64 ? 2048 : (128 - state.burst) * 32;
            light.x -= along * sin;
            light.z -= along * cos;
            steps = state.rest > 0 ? 6 : 13;
        }
        light.reach = 128 * steps;
    }

    private strengthOf({ kind, size }: Emitter, state: State): number {
        if (kind === 'jet') {
            const way = size & 7;
            if (way === 2 || way === 7) return 20 + this.below(4);
            return state.reach > 0 ? 16 + (state.reach >> 10) - this.below(2) : 10 - this.below(2);
        }
        return size === 2 ? 16 - this.below(2) : 10;
    }

    /** Hands over everything there is to draw, `part` of the way from the last frame to this one; `sees` tells which rooms the camera sees. */
    each(part: number, sees: (room: number) => boolean, take: (quad: Quad) => void): void {
        const { pictures, splashes, emitters } = this.fires;
        const quad: Quad = { ...look(), picture: pictures[0] ?? splashes[0]!, way: 'solid' };
        if (this.engine <= 2) {
            emitters.forEach((emitter, i) => {
                if (!sees(emitter.room)) return;
                quad.x = emitter.x;
                quad.y = emitter.y;
                quad.z = emitter.z;
                if (emitter.kind === 'flame') {
                    quad.r = quad.g = quad.b = 1;
                    quad.picture = pictures[this.frame % pictures.length]!;
                    take(quad);
                    return;
                }
                [quad.r, quad.g, quad.b] = emitter.shade;
                // A splash shows its second picture first.
                for (let age = 1; age < splashes.length; age++) {
                    const at = (i * splashes.length + ((this.frame + splashes.length - age) % splashes.length)) * 2;
                    quad.x = emitter.x + this.fallen[at]!;
                    quad.z = emitter.z + this.fallen[at + 1]!;
                    quad.picture = splashes[age]!;
                    take(quad);
                }
            });
            return;
        }
        for (const spark of this.sparks.sparks) {
            if (spark.life <= 0) continue;
            between(spark, part, quad);
            quad.way = spark.black ? 'dark' : 'glow';
            // TR3 has softer pictures for what glows little.
            const brightest = Math.max(spark.now.r, spark.now.g, spark.now.b);
            quad.picture = this.pictureOf(this.engine === 3 ? (brightest < 16 ? 3 : brightest < 64 ? 2 : brightest < 96 ? 1 : 0) : 0);
            // It lays black smoke over the picture four times.
            if (spark.black && this.engine === 3) brighten(quad, 4);
            take(quad);
        }
        if (this.shared !== null) this.eachShared(this.shared, part, sees, quad, take);
    }

    private eachShared(pool: Pool, part: number, sees: (room: number) => boolean, quad: Quad, take: (quad: Quad) => void): void {
        quad.way = 'glow';
        let shown = 0;
        this.fires.emitters.forEach(({ kind, room, x, y, z, size }, i) => {
            const fire = kind === 'jet' ? this.states[i]!.fire : 256;
            if ((kind !== 'fire' && kind !== 'jet') || fire === 0 || shown === MOST_SHARED_FIRES || !sees(room)) return;
            shown++;
            const scale = kind === 'jet' ? 1 / 4 : 2 ** (size - 2);
            for (const spark of pool.sparks) {
                if (spark.life <= 0) continue;
                between(spark, part, quad);
                quad.x = x + quad.x * scale;
                quad.y = y + quad.y * scale;
                quad.z = z + quad.z * scale;
                quad.width *= scale;
                quad.height *= scale;
                const brightest = Math.max(spark.now.r, spark.now.g, spark.now.b);
                quad.picture = this.pictureOf(brightest < 24 ? 2 : brightest < 80 ? 1 : 0);
                // The original draws every one of them twice.
                brighten(quad, (2 * fire) / 256);
                take(quad);
            }
        });
    }

    private pictureOf(which: number): Picture {
        const { pictures } = this.fires;
        return pictures[Math.min(which, pictures.length - 1)]!;
    }
}

/** The way an angle of the file points, along x and z. */
function direction(angle: number): [number, number] {
    const turn = (angle / 32768) * Math.PI;
    return [Math.sin(turn), Math.cos(turn)];
}

function brighten(quad: Quad, times: number): void {
    quad.r *= times;
    quad.g *= times;
    quad.b *= times;
}

/** How a spark looks `part` of the way from the last frame to this one. */
function between({ now, before }: Spark, part: number, out: Look): void {
    out.x = before.x + (now.x - before.x) * part;
    out.y = before.y + (now.y - before.y) * part;
    out.z = before.z + (now.z - before.z) * part;
    out.width = before.width + (now.width - before.width) * part;
    out.height = before.height + (now.height - before.height) * part;
    out.angle = before.angle + (now.angle - before.angle) * part;
    out.r = (before.r + (now.r - before.r) * part) / 255;
    out.g = (before.g + (now.g - before.g) * part) / 255;
    out.b = (before.b + (now.b - before.b) * part) / 255;
}
