// Draws a level's rain and snow (weather.ts) in one go: a small square for a
// flake, stretched to a streak for a drop.

import * as THREE from 'three';
import { UNIT } from './build/geometry';
import { MOST_DROPS, type Weather } from './weather';

const RAIN_VERTEX = /* glsl */ `
in vec4 drop; // its lower end, how bright
in vec3 from; // its upper end, from there
uniform vec2 uPixel; // half a drop's width, of the screen
out vec4 vColour;

void main() {
    vec4 low = projectionMatrix * modelViewMatrix * vec4(drop.xyz, 1.0);
    vec4 high = projectionMatrix * modelViewMatrix * vec4(drop.xyz + from, 1.0);
    vec4 at = position.y < 0.0 ? low : high;
    vec2 along = (high.xy / max(high.w, 0.01) - low.xy / max(low.w, 0.01)) / uPixel;
    vec2 across = length(along) > 0.0 ? normalize(vec2(-along.y, along.x)) : vec2(1.0, 0.0);
    at.xy += across * uPixel * position.x * at.w;
    // Behind the camera there is nothing to stretch to.
    gl_Position = min(low.w, high.w) < 0.03 ? vec4(0.0, 0.0, 2.0, 1.0) : at;
    vColour = position.y < 0.0 ? vec4(0.188, 0.251, 0.376, 0.5) : vec4(0.0, 0.0, 0.125, 0.0);
}
`;

const RAIN_FRAGMENT = /* glsl */ `
uniform float uFade;
in vec4 vColour;
out vec4 fragColor;

void main() {
    fragColor = vec4(vColour.rgb * uFade, vColour.a);
}
`;

const SNOW_VERTEX = /* glsl */ `
in vec4 drop; // its middle, how bright
in float size; // its half width
uniform float uAspect;
out vec2 vAt;
flat out float vLight;

// The original keeps a flake between 4 and 16 of 480 lines, and shows about half of that.
const float LEAST = 1.17 / 240.0;
const float MOST = 4.7 / 240.0;

void main() {
    vec4 middle = projectionMatrix * modelViewMatrix * vec4(drop.xyz, 1.0);
    float high = clamp(size * projectionMatrix[1][1] / max(middle.w, 0.01), LEAST, MOST) * middle.w;
    gl_Position = middle + vec4(position.xy * vec2(high / uAspect, high), 0.0, 0.0);
    vAt = position.xy;
    vLight = drop.w;
}
`;

const SNOW_FRAGMENT = /* glsl */ `
uniform float uFade;
in vec2 vAt;
flat in float vLight;
out vec4 fragColor;

void main() {
    fragColor = vec4(vec3(vLight * max(0.0, 1.0 - dot(vAt, vAt)) * uFade), 1.0);
}
`;

const SQUARE = [-1, -1, 1, -1, 1, 1, -1, 1];

export class WeatherMesh {
    readonly mesh: THREE.Mesh;
    private readonly weather: Weather;
    private readonly geometry = new THREE.BufferGeometry();
    private readonly material: THREE.ShaderMaterial;
    /**
     * Four times each drop, once for each corner: its place and light, then
     * for rain the way to its upper end, for snow its half width. Not as
     * instances: weak graphics chips take those one by one.
     */
    private readonly corners: THREE.InterleavedBuffer;

    constructor(weather: Weather, fade: { value: number }) {
        this.weather = weather;
        const rain = weather.kind === 'rain';
        const squares = new Float32Array(MOST_DROPS * SQUARE.length);
        const index = new Uint16Array(MOST_DROPS * 6);
        for (let i = 0; i < MOST_DROPS; i++) {
            squares.set(SQUARE, i * SQUARE.length);
            index.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6);
        }
        this.geometry.setAttribute('position', new THREE.BufferAttribute(squares, 2));
        this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
        const shape = rain ? 3 : 1;
        this.corners = new THREE.InterleavedBuffer(new Float32Array(MOST_DROPS * 4 * (4 + shape)), 4 + shape);
        this.corners.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setAttribute('drop', new THREE.InterleavedBufferAttribute(this.corners, 4, 0));
        this.geometry.setAttribute(rain ? 'from' : 'size', new THREE.InterleavedBufferAttribute(this.corners, shape, 4));
        this.geometry.setDrawRange(0, 0);
        // It is everywhere the camera is; the squares alone do not tell where.
        this.geometry.boundingSphere = new THREE.Sphere();
        this.material = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: rain ? RAIN_VERTEX : SNOW_VERTEX,
            fragmentShader: rain ? RAIN_FRAGMENT : SNOW_FRAGMENT,
            uniforms: { uFade: fade, uPixel: { value: new THREE.Vector2() }, uAspect: { value: 1 } },
            transparent: true,
            blending: rain ? THREE.NormalBlending : THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(this.geometry, this.material);
        this.mesh.matrixAutoUpdate = false;
        this.mesh.frustumCulled = false;
        // After the level's own glows.
        this.mesh.renderOrder = 1;
    }

    /** Puts the drops where they are, `part` of the way from the last frame to this one. */
    update(part: number): void {
        const numbers = this.corners.array as Float32Array;
        const rain = this.weather.kind === 'rain';
        let i = 0;
        const count = this.weather.each(part, (drop) => {
            for (let corner = 0; corner < 4; corner++) {
                numbers[i++] = drop.x * UNIT;
                numbers[i++] = -drop.y * UNIT;
                numbers[i++] = -drop.z * UNIT;
                numbers[i++] = drop.light;
                if (rain) {
                    numbers[i++] = drop.dx * UNIT;
                    numbers[i++] = -drop.dy * UNIT;
                    numbers[i++] = -drop.dz * UNIT;
                } else {
                    numbers[i++] = drop.size * UNIT;
                }
            }
        });
        this.geometry.setDrawRange(0, count * 6);
        this.corners.needsUpdate = true;
    }

    /** Fits them to the picture: a drop is a line of the original's 480, and a little less than its share on a sharper picture. */
    resize(width: number, height: number): void {
        const half = Math.sqrt(height / 480) / 2;
        (this.material.uniforms.uPixel!.value as THREE.Vector2).set((2 * half) / width, (2 * half) / height);
        this.material.uniforms.uAspect!.value = width / height;
    }

    dispose(): void {
        this.geometry.dispose();
        this.material.dispose();
    }
}
