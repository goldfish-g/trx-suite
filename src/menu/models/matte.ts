// The finish of the ring's items: matte, like painted clay. Nothing glints as
// they turn, so their shapes and colours are all there is to see.
//
// They bring their light with them, that of a bright room with a warm lamp to
// the upper right and a cool one behind, and are as easy to see before a dark
// cave as before a sunset.

import * as THREE from 'three';

/**
 * How the light falls on all of them. x: how far the lamps' light goes round
 * to the sides turned away from them, 0 not at all, 1 all the way. y: how
 * alike all sides are; at 1 there is no shading left. z: how chalky they are,
 * the white that a dull surface scatters over whatever is painted on it.
 * w: how strong the light is.
 */
export const FINISH = { value: new THREE.Vector4(0.3, 0, 0.01, 1) };

const LIGHT = /* glsl */ `
uniform vec4 uFinish;
uniform float uBright;

float lamp(vec3 facing, vec3 from) {
    return max(0.0, (dot(facing, from) + uFinish.x) / (1.0 + uFinish.x));
}

/** What falls on a surface, by where it faces on the ring. */
vec3 falling(vec3 facing) {
    vec3 share = facing * facing;
    float room = share.x * (facing.x > 0.0 ? 0.79 : 0.62)
        + share.y * (facing.y > 0.0 ? 1.65 : 0.7)
        + share.z * (facing.z > 0.0 ? 1.5 : 0.57);
    vec3 light = vec3(room)
        + vec3(0.76, 0.56, 0.35) * lamp(facing, vec3(0.329, 0.549, 0.768))
        + vec3(0.11, 0.18, 0.41) * lamp(facing, vec3(-0.707, 0.424, -0.566));
    return uBright * uFinish.w * mix(light, vec3(1.66, 1.6, 1.52), uFinish.y);
}
`;

export interface Matte extends THREE.MeshLambertMaterialParameters {
    /** Against the others, 1 by default: for what was painted darker than it looks. */
    bright?: number;
}

/** A material without any gloss. `patch` may change its shader further. */
export function matte({ bright = 1, ...options }: Matte, name: string, patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void): THREE.MeshLambertMaterial {
    const material = new THREE.MeshLambertMaterial(options);
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uFinish = FINISH;
        shader.uniforms.uBright = { value: bright };
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${LIGHT}`)
            .replace('#include <lights_fragment_begin>', 'reflectedLight.directDiffuse = mix(diffuseColor.rgb, vec3(1.0), uFinish.z) * falling(inverseTransformDirection(normal, viewMatrix));')
            .replace('#include <lights_fragment_maps>', '')
            .replace('#include <lights_fragment_end>', '');
        patch(shader);
    };
    // Those with the same patch share their programs.
    material.customProgramCacheKey = () => name;
    return material;
}
