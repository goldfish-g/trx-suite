// Draws a level's fires, smoke and mist (sparks.ts): pictures that always
// face the camera, all of one way of drawing in one go.

import * as THREE from 'three';
import { UNIT } from './build/geometry';
import type { Quad } from './sparks';

const VERTEX = /* glsl */ `
in vec2 corner; // from its place, on the picture
in vec3 spot; // on the tiles
in vec3 colour;
uniform float uFogNear;
uniform float uFogFar;
out vec2 vUv;
flat out float vLayer;
out vec3 vColour;
out float vFog;

void main() {
    vec4 place = modelViewMatrix * vec4(position, 1.0);
    float depth = -place.z;
#ifdef SOLID
    place.xy += corner;
#else
    // The original never draws a spark larger than it is this close: 381 units.
    place.xy += corner * clamp(depth / 0.372, 0.0, 1.0);
#endif
    gl_Position = projectionMatrix * place;
    vUv = spot.xy;
    vLayer = spot.z;
    vFog = smoothstep(uFogNear, uFogFar, length(place.xyz));
#ifdef SOLID
    vColour = colour;
#else
    // Sparks go out between 12 and 20 squares.
    vColour = colour * min(1.0 - vFog, clamp((20.0 - depth) / 8.0, 0.0, 1.0));
#endif
}
`;

const FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uTiles;
uniform vec3 uFogColor;
uniform float uFade;
in vec2 vUv;
flat in float vLayer;
in vec3 vColour;
in float vFog;
out vec4 fragColor;

void main() {
    vec4 texel = texture(uTiles, vec3(vUv, vLayer));
    if (texel.a < 0.5) discard;
#ifdef SOLID
    fragColor = vec4(mix(min(texel.rgb * vColour, vec3(1.0)), uFogColor, vFog) * uFade, 1.0);
#else
    fragColor = vec4(texel.rgb * vColour * uFade, 1.0);
#endif
}
`;

/** Numbers for each corner: place, corner, spot, colour. */
const STRIDE = 11;
const CORNERS = [[-1, 1], [1, 1], [1, -1], [-1, -1]] as const;

/** What it shares with the level's own materials. */
export interface Surroundings {
    tiles: THREE.Texture;
    fade: { value: number };
    fogColour: THREE.Color;
    fogNear: number;
    fogFar: number;
}

export class SparkMesh {
    readonly mesh: THREE.Mesh;
    private readonly geometry = new THREE.BufferGeometry();
    private readonly material: THREE.ShaderMaterial;
    /** Four times each picture, once for each corner; not as instances, which weak graphics chips take one by one. */
    private readonly corners: THREE.InterleavedBuffer;
    private readonly most: number;
    private count = 0;

    constructor(way: Quad['way'], most: number, around: Surroundings) {
        this.most = most;
        const index = new Uint16Array(most * 6);
        for (let i = 0; i < most; i++) index.set([0, 2, 1, 0, 3, 2].map((corner) => i * 4 + corner), i * 6);
        this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
        this.corners = new THREE.InterleavedBuffer(new Float32Array(most * 4 * STRIDE), STRIDE);
        this.corners.setUsage(THREE.DynamicDrawUsage);
        const attribute = (name: string, size: number, offset: number) => this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.corners, size, offset));
        attribute('position', 3, 0);
        attribute('corner', 2, 3);
        attribute('spot', 3, 5);
        attribute('colour', 3, 8);
        // It is everywhere the camera is; its places alone do not tell where.
        this.geometry.boundingSphere = new THREE.Sphere();
        const solid = way === 'solid';
        this.material = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            defines: solid ? { SOLID: '' } : {},
            vertexShader: VERTEX,
            fragmentShader: FRAGMENT,
            uniforms: {
                uTiles: { value: around.tiles },
                uFogColor: { value: around.fogColour },
                uFogNear: { value: around.fogNear },
                uFogFar: { value: around.fogFar },
                uFade: around.fade,
            },
            transparent: !solid,
            blending: solid ? THREE.NoBlending : THREE.CustomBlending,
            blendEquation: way === 'dark' ? THREE.ReverseSubtractEquation : THREE.AddEquation,
            // Only colours go down: the picture itself stays as solid as it is.
            blendEquationAlpha: THREE.AddEquation,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneFactor,
            depthWrite: solid,
        });
        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.matrixAutoUpdate = false;
        this.mesh.frustumCulled = false;
        this.mesh.visible = false;
        // After the level's own glows, black smoke first.
        this.mesh.renderOrder = way === 'glow' ? 1 : way === 'dark' ? 0.9 : 0;
    }

    /** Begins a new picture. */
    begin(): void {
        this.count = 0;
    }

    add(quad: Quad): void {
        if (this.count === this.most) return;
        const numbers = this.corners.array as Float32Array;
        const { picture } = quad;
        const [left, up, right, down] = picture.reach;
        // Sparks lie around their place; TR1's and TR2's pictures say themselves how far they reach.
        const own = quad.way === 'solid';
        const sin = Math.sin(quad.angle);
        const cos = Math.cos(quad.angle);
        let i = this.count++ * 4 * STRIDE;
        for (const [h, v] of CORNERS) {
            const x = own ? (h < 0 ? left : right) : (h * quad.width) / 2;
            const y = own ? -(v > 0 ? up : down) : (v * quad.height) / 2;
            numbers[i++] = quad.x * UNIT;
            numbers[i++] = -quad.y * UNIT;
            numbers[i++] = -quad.z * UNIT;
            numbers[i++] = (own ? x : x * cos - y * sin) * UNIT;
            numbers[i++] = (own ? y : x * sin + y * cos) * UNIT;
            numbers[i++] = h < 0 ? picture.left : picture.right;
            numbers[i++] = v > 0 ? picture.top : picture.bottom;
            numbers[i++] = picture.tile;
            numbers[i++] = quad.r;
            numbers[i++] = quad.g;
            numbers[i++] = quad.b;
        }
    }

    /** Hands the picture over to the graphics card. */
    end(): void {
        this.mesh.visible = this.count > 0;
        if (this.count === 0) return;
        this.geometry.setDrawRange(0, this.count * 6);
        this.corners.clearUpdateRanges();
        this.corners.addUpdateRange(0, this.count * 4 * STRIDE);
        this.corners.needsUpdate = true;
    }

    dispose(): void {
        this.geometry.dispose();
        this.material.dispose();
    }
}
