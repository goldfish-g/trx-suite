// The artifacts' shared material language.
//
// Every artifact is built from a handful of presets (gold, brass, bronze,
// steel, obsidian, lapis, meteoric rock, glow) so the eight read as one set:
// old warm metals, stones with little polish left, and a single emissive
// accent each, all in the light of the level behind them (light.ts).
//
// Each material can be "petrified" for the locked state: a shader patch blends
// the albedo (after maps and vertex colours) towards a dark, grainy, weathered
// stone, while the CPU side lerps metalness/roughness/clearcoat and fades the
// glow, so a locked artifact reads as an old carved statue of itself.
// Only uniforms change, so locking never rebuilds geometry or recompiles.

import * as THREE from 'three';
import { GRAIN, withPlace } from './grain';
import { lightByLevel } from './light';

/** Parameters that are interpolated between the lit and the petrified look. */
interface Look {
    metalness: number;
    roughness: number;
    clearcoat: number;
}

/** The weathered stone every locked artifact turns into (sRGB, converted to linear). */
const STONE_TINT = new THREE.Color('#3f3b36');

const PETRIFY_COMMON = /* glsl */ `
uniform float uLock;
uniform vec3 uStone;
${GRAIN}`;

// Blend the albedo towards stone. The source luminance is kept (compressed) so
// a gold collar on a black body still separates as light-on-dark stone, and a
// two-octave grain sells the carved-stone surface.
const PETRIFY_FRAGMENT = /* glsl */ `
if (uLock > 0.0) {
    float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    float grain = artifactGrain();
    vec3 stone = uStone * (0.5 + 0.9 * sqrt(lum)) * (0.78 + 0.44 * grain);
    diffuseColor.rgb = mix(diffuseColor.rgb, stone, uLock);
}
`;

function patchPetrify(material: THREE.MeshStandardMaterial, lock: { value: number }): void {
    const stone = { value: STONE_TINT };
    material.onBeforeCompile = (shader) => {
        lightByLevel(shader);
        shader.uniforms.uLock = lock;
        shader.uniforms.uStone = stone;
        shader.vertexShader = withPlace(shader.vertexShader);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${PETRIFY_COMMON}`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${PETRIFY_FRAGMENT}`)
            .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + 0.3 * (artifactGrain() - 0.5), 0.05, 1.0);');
    };
    // Every artifact material shares the same patch, so they can share programs.
    material.customProgramCacheKey = () => 'artifact-petrify-v2';
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A material plus the two looks it moves between. `pulse` is the artifact's
 * animated glow multiplier; `apply` combines it with the locked/selected
 * blend factors once per frame.
 */
export class ArtifactMaterial {
    readonly material: THREE.MeshStandardMaterial;
    /** Animated multiplier on the emissive glow (1 = designed strength). */
    pulse = 1;
    private readonly lit: Look;
    private readonly stone: Look;
    private readonly emissiveIntensity: number;
    private readonly lock = { value: 0 };

    constructor(material: THREE.MeshStandardMaterial, stone: Partial<Look> = {}) {
        this.material = material;
        const clearcoat = material instanceof THREE.MeshPhysicalMaterial ? material.clearcoat : 0;
        this.lit = {
            metalness: material.metalness,
            roughness: material.roughness,
            clearcoat,
        };
        this.stone = {
            metalness: 0,
            roughness: 0.9,
            // Never cross zero: three.js recompiles when clearcoat toggles on/off.
            clearcoat: clearcoat > 0 ? 0.02 : 0,
            ...stone,
        };
        this.emissiveIntensity = material.emissiveIntensity;
        patchPetrify(material, this.lock);
    }

    /** `lock` and `select` are smoothed blend factors in [0, 1]. */
    apply(lock: number, select: number): void {
        const m = this.material;
        m.metalness = lerp(this.lit.metalness, this.stone.metalness, lock);
        m.roughness = lerp(this.lit.roughness, this.stone.roughness, lock);
        if (m instanceof THREE.MeshPhysicalMaterial && this.lit.clearcoat > 0) {
            m.clearcoat = lerp(this.lit.clearcoat, this.stone.clearcoat, lock);
        }
        m.emissiveIntensity = this.emissiveIntensity * this.pulse * (1 + 0.7 * select) * (1 - lock) ** 2;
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
    roughness?: number;
    vertexColors?: boolean;
    flatShading?: boolean;
}

/** Old yellow gold: the family's signature metal. */
export function gold(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#e2a548',
            metalness: 1,
            roughness: o.roughness ?? 0.48,
            vertexColors: o.vertexColors ?? false,
            flatShading: o.flatShading ?? false,
        }),
    );
}

/** Slightly paler, more worn brass for instruments. */
export function brass(o: PresetOptions = {}): ArtifactMaterial {
    return gold({ color: '#d9b27a', roughness: 0.52, ...o });
}

/** Old bronze; meant to be used with vertex colours that add verdigris. */
export function bronze(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#ffffff',
            metalness: 0.85,
            roughness: o.roughness ?? 0.6,
            vertexColors: o.vertexColors ?? true,
            flatShading: o.flatShading ?? false,
        }),
    );
}

/** Slightly cool blade steel, no longer bright. */
export function steel(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#d6dbe2',
            metalness: 1,
            roughness: o.roughness ?? 0.42,
            flatShading: o.flatShading ?? false,
            vertexColors: o.vertexColors ?? false,
        }),
    );
}

/** Black volcanic glass, its polish dulled. */
export function obsidian(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshPhysicalMaterial({
            color: o.color ?? '#111014',
            metalness: 0.1,
            roughness: o.roughness ?? 0.55,
            clearcoat: 0.35,
            clearcoatRoughness: 0.35,
            vertexColors: o.vertexColors ?? false,
            flatShading: o.flatShading ?? false,
        }),
    );
}

/** Honed black basalt for plinths: dark and quiet, so the piece on it stands out. */
export function basalt(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#1d1a18',
            metalness: 0,
            roughness: o.roughness ?? 0.7,
            flatShading: o.flatShading ?? false,
        }),
        { roughness: 0.9 },
    );
}

/** Lapis lazuli; `map` carries the blue mottling and pyrite flecks. */
export function lapis(map: THREE.Texture): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshPhysicalMaterial({
            map,
            color: '#ffffff',
            metalness: 0,
            roughness: 0.6,
            clearcoat: 0.25,
            clearcoatRoughness: 0.4,
        }),
    );
}

/** Turquoise inlay. */
export function turquoise(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshPhysicalMaterial({
            color: o.color ?? '#169c92',
            metalness: 0,
            roughness: o.roughness ?? 0.6,
            clearcoat: 0.2,
            clearcoatRoughness: 0.4,
        }),
    );
}

/** Dark iron-rich meteoric rock, faceted. */
export function rock(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#2c2723',
            metalness: 0.6,
            roughness: o.roughness ?? 0.7,
            flatShading: o.flatShading ?? true,
            vertexColors: o.vertexColors ?? false,
        }),
    );
}

/** Dyed leather / silk cord for grips. */
export function leather(o: PresetOptions = {}): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: o.color ?? '#6b1a17',
            metalness: 0,
            roughness: o.roughness ?? 0.8,
            vertexColors: o.vertexColors ?? false,
        }),
    );
}

/**
 * A self-lit accent: a dark tinted base with a strong emissive term so it stays
 * luminous under ACES without bloom. `intensity` is the designed peak.
 */
export function glow(color: THREE.ColorRepresentation, intensity: number, o: PresetOptions = {}): ArtifactMaterial {
    const c = new THREE.Color(color);
    return new ArtifactMaterial(
        new THREE.MeshStandardMaterial({
            color: c.clone().multiplyScalar(0.35),
            emissive: c,
            emissiveIntensity: intensity,
            metalness: 0,
            roughness: o.roughness ?? 0.35,
            flatShading: o.flatShading ?? false,
            vertexColors: o.vertexColors ?? false,
        }),
        { roughness: 0.9 },
    );
}

/** A cut gemstone: glossy, clearcoated, with an inner emissive fire. */
export function gem(color: THREE.ColorRepresentation, intensity: number, o: PresetOptions = {}): ArtifactMaterial {
    const c = new THREE.Color(color);
    return new ArtifactMaterial(
        new THREE.MeshPhysicalMaterial({
            color: c.clone().multiplyScalar(0.6),
            emissive: c,
            emissiveIntensity: intensity,
            metalness: 0,
            roughness: 0.12,
            clearcoat: 1,
            clearcoatRoughness: 0.02,
            flatShading: o.flatShading ?? true,
        }),
    );
}

/** Thin instrument glass; transparent, mostly visible through reflections. */
export function glass(): ArtifactMaterial {
    return new ArtifactMaterial(
        new THREE.MeshPhysicalMaterial({
            color: '#ffffff',
            metalness: 0,
            roughness: 0.04,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
            clearcoat: 1,
            clearcoatRoughness: 0,
        }),
        { roughness: 0.3 },
    );
}
