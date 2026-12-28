// The finish of the ring's items: matte, like painted clay. Nothing glints as
// they turn, so their shapes and pictures are all there is to see.
//
// They bring their light with them, that of a bright room with a warm lamp to
// the upper right and a cool one behind, and are as easy to see before a dark
// cave as before a sunset.

import * as THREE from 'three';

const LIGHT = /* glsl */ `
uniform float uBright;

/** What falls on a surface, by where it faces on the ring. */
vec3 falling(vec3 facing) {
    vec3 share = facing * facing;
    float room = share.x * (facing.x > 0.0 ? 0.79 : 0.62)
        + share.y * (facing.y > 0.0 ? 1.65 : 0.7)
        + share.z * (facing.z > 0.0 ? 1.5 : 0.57);
    return uBright * (vec3(room)
        + vec3(0.76, 0.56, 0.35) * max(0.0, dot(facing, vec3(0.329, 0.549, 0.768)))
        + vec3(0.11, 0.18, 0.41) * max(0.0, dot(facing, vec3(-0.707, 0.424, -0.566))));
}
`;

/** The white that a dull surface scatters over whatever is painted on it. */
const CHALK = 0.02;

export interface Matte extends THREE.MeshLambertMaterialParameters {
    /** Against the others, 1 by default: for what was painted darker than it looks. */
    bright?: number;
}

/** A material without any gloss. `patch` may change its shader further. */
export function matte({ bright = 1, ...options }: Matte, name: string, patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void): THREE.MeshLambertMaterial {
    const material = new THREE.MeshLambertMaterial(options);
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uBright = { value: bright };
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${LIGHT}`)
            .replace('#include <lights_fragment_begin>', `reflectedLight.directDiffuse = mix(diffuseColor.rgb, vec3(1.0), ${CHALK}) * falling(inverseTransformDirection(normal, viewMatrix));`)
            .replace('#include <lights_fragment_maps>', '')
            .replace('#include <lights_fragment_end>', '');
        patch(shader);
    };
    // Those with the same patch share their programs.
    material.customProgramCacheKey = () => name;
    return material;
}
