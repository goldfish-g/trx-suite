// The artifacts' shared material language.
//
// Every artifact is built from a handful of presets (gold, brass, bronze,
// steel, obsidian, lapis, meteoric rock, glow) so the eight read as one set:
// warm metals, deep stones, and a single emissive accent each, all with the
// ring's matte finish (matte.ts).
//
// Each material can be "petrified" for the locked state: a shader patch blends
// the albedo (after maps and vertex colours) towards a dark, smooth stone, and
// the glow fades, so a locked artifact reads as an old carved
// statue of itself. Only uniforms change, so locking never rebuilds geometry
// or recompiles.

import * as THREE from 'three';
import { matte, type Matte } from './matte';

/** The stone every locked artifact turns into (sRGB, converted to linear). */
const STONE_TINT = new THREE.Color('#3f3b36');

const PETRIFY_COMMON = /* glsl */ `
uniform float uLock;
uniform vec3 uStone;
`;

// Blend the albedo towards stone. The source luminance is kept (compressed) so
// a gold collar on a black body still separates as light-on-dark stone.
const PETRIFY_FRAGMENT = /* glsl */ `
if (uLock > 0.0) {
    float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 stone = uStone * (0.5 + 0.9 * sqrt(lum));
    diffuseColor.rgb = mix(diffuseColor.rgb, stone, uLock);
}
`;

function patchPetrify(shader: THREE.WebGLProgramParametersWithUniforms, lock: { value: number }): void {
    shader.uniforms.uLock = lock;
    shader.uniforms.uStone = { value: STONE_TINT };
    shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PETRIFY_COMMON}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${PETRIFY_FRAGMENT}`);
}

/**
 * A material that can turn to stone. `pulse` is the artifact's animated glow
 * multiplier; `apply` combines it with the locked/selected blend factors once
 * per frame.
 */
export class ArtifactMaterial {
    readonly material: THREE.MeshLambertMaterial;
    /** Animated multiplier on the emissive glow (1 = designed strength). */
    pulse = 1;
    private readonly emissiveIntensity: number;
    private readonly lock = { value: 0 };

    constructor(options: Matte) {
        this.material = matte(options, 'artifact-petrify', (shader) => patchPetrify(shader, this.lock));
        this.emissiveIntensity = this.material.emissiveIntensity;
    }

    /** `lock` and `select` are smoothed blend factors in [0, 1]. */
    apply(lock: number, select: number): void {
        this.material.emissiveIntensity = this.emissiveIntensity * this.pulse * (1 + 0.7 * select) * (1 - lock) ** 2;
        this.lock.value = lock;
    }

    dispose(): void {
        this.material.dispose();
    }
}

// ---------------------------------------------------------------------------
// Presets. Colours are sRGB hex; three converts them to linear.

interface PresetOptions {
    color?: THREE.ColorRepresentation;
    vertexColors?: boolean;
    flatShading?: boolean;
}

/** A preset: its own colour unless another is asked for. */
const plain = (color: THREE.ColorRepresentation, o: PresetOptions): ArtifactMaterial => new ArtifactMaterial({ color, ...o });

/** Yellow gold: the family's signature metal. */
export const gold = (o: PresetOptions = {}): ArtifactMaterial => plain('#b87a1e', o);

/** Slightly paler brass for instruments. */
export const brass = (o: PresetOptions = {}): ArtifactMaterial => plain('#b8904f', o);

/** Old bronze; meant to be used with vertex colours that add verdigris. */
export const bronze = (o: PresetOptions = {}): ArtifactMaterial => plain('#c4bcb4', { vertexColors: true, ...o });

/** Bright, slightly cool blade steel. */
export const steel = (o: PresetOptions = {}): ArtifactMaterial => plain('#9da5b0', o);

/** Black volcanic stone. */
export const obsidian = (o: PresetOptions = {}): ArtifactMaterial => plain('#3c3b45', o);

/** Black basalt for plinths: dark and quiet, so the piece on it stands out. */
export const basalt = (o: PresetOptions = {}): ArtifactMaterial => plain('#1d1a18', o);

/** Lapis lazuli. */
export const lapis = (o: PresetOptions = {}): ArtifactMaterial => plain('#182f85', o);

/** Turquoise inlay. */
export const turquoise = (o: PresetOptions = {}): ArtifactMaterial => plain('#169c92', o);

/** Dark iron-rich meteoric rock, faceted. */
export const rock = (o: PresetOptions = {}): ArtifactMaterial => plain('#352f2a', { flatShading: true, ...o });

/** Dyed leather / silk cord for grips. */
export const leather = (o: PresetOptions = {}): ArtifactMaterial => plain('#6b1a17', o);

/**
 * A self-lit accent: a dark tinted base with a strong emissive term so it stays
 * luminous under ACES without bloom. `intensity` is the designed peak.
 */
export function glow(color: THREE.ColorRepresentation, intensity: number, o: PresetOptions = {}): ArtifactMaterial {
    const emissive = new THREE.Color(color);
    return new ArtifactMaterial({ color: emissive.clone().multiplyScalar(0.35), emissive, emissiveIntensity: intensity, ...o });
}

/** A cut gemstone with an inner fire. */
export function gem(color: THREE.ColorRepresentation, intensity: number, o: PresetOptions = {}): ArtifactMaterial {
    const emissive = new THREE.Color(color);
    return new ArtifactMaterial({ color: emissive.clone().multiplyScalar(0.6), emissive, emissiveIntensity: intensity, flatShading: true, ...o });
}
