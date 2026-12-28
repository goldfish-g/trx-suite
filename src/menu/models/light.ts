// The light the ring's items stand in: that of the level flying by behind
// them. From each side comes what the level shows on that side of the
// camera; a warm lamp from the upper right, as over a showcase, and a cool
// one from behind take on its colour. However dark the level, the items stay
// easy to see.

import * as THREE from 'three';

/** Right, left, up, down, back and ahead, red green and blue for each, as FlybyLayer.light has them. */
const SIDES = 6;
/** Before the first level is there. */
const PLAIN = [0.2, 0.19, 0.18, 0.16, 0.16, 0.17, 0.32, 0.31, 0.3, 0.07, 0.06, 0.05, 0.2, 0.19, 0.18, 0.1, 0.11, 0.13];
/** Seconds in which the light goes two thirds of the way to another room's. */
const EASING = 0.7;
/** The light the items get from around them in a black level and in the lightest. */
const DARKEST = 0.17;
const LIGHTEST = 0.46;
/** How much of the level's colour they take on. */
const COLOUR = 0.6;
/** How much of its own colour a lamp keeps. */
const OWN = 0.35;
/** How alike the sides are at least. */
const EVEN = 0.3;

/** One for all materials: the items stand in the same light. */
const tones = { value: Float32Array.from(PLAIN) };

const AROUND = /* glsl */ `
uniform vec3 uTones[6];
/** What comes from a direction of the ring's scene. */
vec3 around(vec3 from) {
    vec3 share = from * from;
    return share.x * (from.x > 0.0 ? uTones[0] : uTones[1])
        + share.y * (from.y > 0.0 ? uTones[2] : uTones[3])
        + share.z * (from.z > 0.0 ? uTones[4] : uTones[5]);
}
`;

const FALLING_IN = /* glsl */ `
#include <lights_fragment_maps>
{
    vec3 facing = inverseTransformDirection(normal, viewMatrix);
    vec3 mirrored = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
    iblIrradiance += PI * around(facing);
    radiance += around(normalize(mix(mirrored, facing, material.roughness * material.roughness)));
#ifdef USE_CLEARCOAT
    clearcoatRadiance += around(mirrored);
#endif
}
`;

/** Lets a material of three.js be lit by the level. */
export function lightByLevel(shader: THREE.WebGLProgramParametersWithUniforms): void {
    shader.uniforms.uTones = tones;
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${AROUND}`)
        .replace('#include <lights_fragment_maps>', FALLING_IN);
}

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The level's light as the items get it: as strong as they need it, its colours a little paler, no side quite black. */
export function toned(light: ArrayLike<number>): { tones: number[]; strength: number; colour: [number, number, number] } {
    const mean = [0, 1, 2].map((c) => {
        let sum = 0;
        for (let side = 0; side < SIDES; side++) sum += light[side * 3 + c]! / SIDES;
        return sum;
    }) as [number, number, number];
    const bright = luminance(...mean);
    const strength = Math.min(1, Math.sqrt(bright / 0.4));
    const gain = (DARKEST + (LIGHTEST - DARKEST) * strength) / Math.max(bright, 1e-4);
    // In the dark a single lamp gives no colour to go by.
    const colour = COLOUR * Math.min(1, bright / 0.004);
    const pale = (r: number, g: number, b: number): [number, number, number] => {
        const grey = luminance(r, g, b);
        return [grey + (r - grey) * colour, grey + (g - grey) * colour, grey + (b - grey) * colour];
    };
    const tones: number[] = [];
    for (let side = 0; side < SIDES; side++) {
        const own = pale(light[side * 3]!, light[side * 3 + 1]!, light[side * 3 + 2]!);
        pale(...mean).forEach((all, c) => tones.push(gain * (own[c]! * (1 - EVEN) + all * EVEN)));
    }
    const hue = pale(...mean).map((c) => (bright > 1e-4 ? c / bright : 1)) as [number, number, number];
    return { tones, strength, colour: hue };
}

const LAMP = new THREE.Color(0xffe0b4);
const BEHIND = new THREE.Color(0x8fb2ff);

export class LevelLight {
    readonly lights: readonly THREE.Object3D[];
    private readonly key = new THREE.DirectionalLight(LAMP, 1.9);
    private readonly rim = new THREE.DirectionalLight(BEHIND, 1.2);
    private readonly colour = new THREE.Color();
    private readonly wanted = new THREE.Color();
    private lit = false;

    constructor() {
        this.key.position.set(3, 5, 7);
        this.rim.position.set(-5, 3, -4);
        this.lights = [this.key, this.rim];
        tones.value.set(PLAIN);
    }

    /** On by `dt` seconds towards the light of the level as the camera has it now. */
    follow(light: ArrayLike<number> | null, dt: number): void {
        if (light === null) return;
        // The first level brings its light with it.
        const step = this.lit ? 1 - Math.exp(-dt / EASING) : 1;
        this.lit = true;
        const { tones: wanted, strength, colour } = toned(light);
        wanted.forEach((value, i) => (tones.value[i]! += (value - tones.value[i]!) * step));
        this.colour.setRGB(...colour);
        this.lamp(this.key, LAMP, 1.5 + 0.7 * strength, step);
        this.lamp(this.rim, BEHIND, 0.9 + 0.7 * strength, step);
    }

    private lamp(lamp: THREE.DirectionalLight, own: THREE.Color, intensity: number, step: number): void {
        lamp.color.lerp(this.wanted.copy(this.colour).multiply(own).lerp(own, OWN), step);
        lamp.intensity += (intensity - lamp.intensity) * step;
    }
}
