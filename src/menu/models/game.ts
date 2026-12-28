// The ring's artifacts made from the games themselves: an object cut out of
// a level (shared/ring/extract.ts), with its own texels, made of what they
// show: worn gold and bronze, stone, leather, paper. A locked game's object
// turns to stone.

import * as THREE from 'three';
import type { RingModelFile } from '../../../shared/api.ts';
import type { ObjectModel } from '../../../shared/ring/extract.ts';
import { GRAIN, withPlace } from './grain';
import { lightByLevel } from './light';
import type { Artifact } from './types';

/** How an object sits on the ring, and what it is made of. */
export interface Look {
    /** Turns, in degrees, applied in x, y, z order: how the object stands. */
    turn?: [number, number, number];
    /** How much its golden parts are metal, 0–1. */
    metal?: number;
    /** Its black parts are a blade. */
    blade?: boolean;
    /** How rough the metal is, and all the rest: 1 has no shine at all. */
    worn?: number;
    rough?: number;
    /** How much of the paint's colour has faded, 0–1. */
    faded?: number;
    /** How much the texture glows by itself, 0–1. */
    glow?: number;
    /** Size against the others, 1 by default. */
    scale?: number;
}

/**
 * What each texel is made of, by its colour: the games painted gold yellow
 * and brown, blades black, and leather, gems and paper in other colours.
 * Where a texel is darker than those around it lies a groove, which holds
 * dirt and takes no shine.
 */
const MADE_OF = /* glsl */ `
#include <map_fragment>
vec3 paint = diffuseColor.rgb;
float paintLight = dot(paint, vec3(0.299, 0.587, 0.114));
float paintMost = max(paint.r, max(paint.g, paint.b));
float paintLeast = min(paint.r, min(paint.g, paint.b));
float vivid = (paintMost - paintLeast) / max(paintMost, 0.001);
float golden = smoothstep(0.35, 0.7, vivid) * smoothstep(0.25, 0.5, paint.g / max(paint.r, 0.001)) * step(paint.b, paint.g) * step(paint.g, paint.r * 1.15);
float black = uBlade * (1.0 - smoothstep(0.03, 0.09, paintMost));
float metal = uMetal * max(golden, black);
float nearby = dot(texture2D(map, vMapUv, 2.0).rgb, vec3(0.299, 0.587, 0.114));
float groove = 1.0 - smoothstep(0.35, 0.95, paintLight / max(nearby, 0.001));
float grain = artifactGrain();
diffuseColor.rgb = mix(paint, vec3(paintLight), uFaded);
// The games painted metal as dark as it looks in a dim room.
diffuseColor.rgb = mix(diffuseColor.rgb, 0.75 * sqrt(paint), 0.5 * metal);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.205, 0.215), black);
diffuseColor.rgb *= mix(0.55 + 0.9 * grain, 0.8 + 0.4 * grain, metal) * (1.0 - 0.45 * groove);
`;

/** How deep the painted grooves and the grain are, in the ring's units. */
const PAINT_DEPTH = 0.022;
const GRAIN_DEPTH = 0.02;

function stoneMaterial(look: Look, texture: THREE.Texture, stone: { value: number }): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
        map: texture,
        alphaTest: 0.5,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: texture,
        emissiveIntensity: look.glow ?? 0,
    });
    material.onBeforeCompile = (shader) => {
        lightByLevel(shader);
        shader.uniforms.uStone = stone;
        shader.uniforms.uMetal = { value: look.metal ?? 0 };
        shader.uniforms.uBlade = { value: look.blade ? 1 : 0 };
        shader.uniforms.uFaded = { value: look.faded ?? 0 };
        shader.uniforms.uRough = { value: new THREE.Vector2(look.rough ?? 0.85, look.worn ?? 0.5) };
        shader.vertexShader = withPlace(shader.vertexShader);
        shader.fragmentShader = `uniform float uStone;\nuniform float uMetal;\nuniform float uBlade;\nuniform float uFaded;\nuniform vec2 uRough;\n${shader.fragmentShader}`
            .replace('#include <common>', `#include <common>\n${GRAIN}`)
            .replace(
                '#include <map_fragment>',
                `${MADE_OF}
                float stoneLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04 + stoneLuma * 0.42) * vec3(0.86, 0.81, 0.74), uStone);`,
            )
            .replace(
                '#include <metalnessmap_fragment>',
                `#include <metalnessmap_fragment>
                metalnessFactor = metal * (1.0 - 0.7 * groove) * (1.0 - uStone);`,
            )
            .replace(
                '#include <roughnessmap_fragment>',
                `#include <roughnessmap_fragment>
                roughnessFactor = mix(uRough.x, uRough.y, metal) + 0.3 * (grain - 0.5) + 0.3 * groove;
                roughnessFactor = clamp(mix(roughnessFactor, 0.92, uStone), 0.2, 1.0);`,
            )
            .replace(
                '#include <normal_fragment_maps>',
                `#include <normal_fragment_maps>
                float relief = ${PAINT_DEPTH.toFixed(3)} * dot(texture2D(map, vMapUv, 1.0).rgb, vec3(0.333)) + mix(${GRAIN_DEPTH.toFixed(3)}, ${(GRAIN_DEPTH / 3).toFixed(4)}, metal) * grain;
                normal = artifactRelief(-vViewPosition, normal, relief, faceDirection);`,
            );
    };
    // One program for every stone-capable material, apart from plain ones.
    material.customProgramCacheKey = () => 'ring-stone';
    return material;
}

function geometryOf(model: Pick<ObjectModel, 'blendStart'> & { positions: ArrayLike<number>; normals: ArrayLike<number>; uvs: ArrayLike<number>; indices: ArrayLike<number> }, look: Look): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(model.positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(model.normals), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(model.uvs), 2));
    geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(model.indices), 1));
    // Objects that are mostly glow (crystals) are drawn solid, glowing from
    // within, so they keep their shape and can still turn to stone.
    const blendStart = model.blendStart < model.indices.length / 2 ? model.indices.length : model.blendStart;
    geometry.addGroup(0, blendStart, 0);
    geometry.addGroup(blendStart, model.indices.length - blendStart, 1);

    // Centred, turned to stand as it should, and fitted inside a unit sphere.
    geometry.computeBoundingBox();
    const centre = geometry.boundingBox!.getCenter(new THREE.Vector3());
    geometry.translate(-centre.x, -centre.y, -centre.z);
    const [x, y, z] = (look.turn ?? [0, 0, 0]).map(THREE.MathUtils.degToRad) as [number, number, number];
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'XYZ')));
    geometry.computeBoundingBox();
    const again = geometry.boundingBox!.getCenter(new THREE.Vector3());
    geometry.translate(-again.x, -again.y, -again.z);
    const position = geometry.getAttribute('position');
    let radius = 0;
    for (let i = 0; i < position.count; i++) radius = Math.max(radius, Math.hypot(position.getX(i), position.getY(i), position.getZ(i)));
    const scale = radius > 0 ? (0.8 * (look.scale ?? 1)) / radius : 1;
    geometry.scale(scale, scale, scale);
    geometry.computeBoundingSphere();
    return geometry;
}

function configure(texture: THREE.Texture): THREE.Texture {
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
}

function assemble(geometry: THREE.BufferGeometry, texture: THREE.Texture, look: Look): Artifact {
    const stone = { value: 0 };
    const glow = look.glow ?? 0;
    const solid = stoneMaterial(look, texture, stone);
    const shine = new THREE.MeshBasicMaterial({ map: texture, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(geometry, [solid, shine]);
    const object = new THREE.Group();
    object.add(mesh);
    let lockedness: number | null = null;
    return {
        object,
        update(dt, state) {
            const wanted = state.locked ? 1 : 0;
            lockedness = lockedness === null ? wanted : lockedness + (wanted - lockedness) * (1 - Math.exp(-dt * 3));
            stone.value = lockedness;
            solid.emissiveIntensity = glow * (1 - lockedness * 0.9) * (state.selected ? 1 : 0.75);
            shine.opacity = 0.7 * (1 - lockedness);
        },
        dispose() {
            geometry.dispose();
            solid.dispose();
            shine.dispose();
            texture.dispose();
        },
    };
}

/** An artifact from a model the server sent. */
export async function createGameArtifact(file: RingModelFile, look: Look): Promise<Artifact> {
    const image = new Image();
    image.src = file.texture;
    await image.decode();
    return assemble(geometryOf(file, look), configure(new THREE.Texture(image)), look);
}

/** An artifact straight from a parsed level, for previews. */
export function artifactFromModel(model: ObjectModel, look: Look): Artifact {
    const { width, height, pixels } = model.atlas;
    const texture = new THREE.DataTexture(pixels as Uint8Array<ArrayBuffer>, width, height, THREE.RGBAFormat);
    return assemble(geometryOf(model, look), configure(texture), look);
}

/** A plain mesh of the model, for the contact sheet. */
export function modelMesh(model: ObjectModel): THREE.Object3D {
    return artifactFromModel(model, {}).object;
}
