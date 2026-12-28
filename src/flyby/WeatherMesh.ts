// Draws a level's rain and snow (weather.ts) in one go: the same small
// square again and again, stretched to a streak for a drop.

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

export class WeatherMesh {
    readonly mesh: THREE.Mesh;
    private readonly weather: Weather;
    private readonly geometry = new THREE.InstancedBufferGeometry();
    private readonly material: THREE.ShaderMaterial;
    private readonly drops = new THREE.InstancedBufferAttribute(new Float32Array(MOST_DROPS * 4), 4);
    /** Rain: from the lower end to the upper one. Snow: the half width. */
    private readonly shape: THREE.InstancedBufferAttribute;

    constructor(weather: Weather, fade: { value: number }) {
        this.weather = weather;
        const rain = weather.kind === 'rain';
        this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
        this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
        this.drops.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setAttribute('drop', this.drops);
        const numbers = rain ? 3 : 1;
        this.shape = new THREE.InstancedBufferAttribute(new Float32Array(MOST_DROPS * numbers), numbers);
        this.shape.setUsage(THREE.DynamicDrawUsage);
        this.geometry.setAttribute(rain ? 'from' : 'size', this.shape);
        this.geometry.instanceCount = 0;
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
        const drops = this.drops.array as Float32Array;
        const shape = this.shape.array as Float32Array;
        const rain = this.weather.kind === 'rain';
        let i = 0;
        let j = 0;
        this.geometry.instanceCount = this.weather.each(part, (drop) => {
            drops[i++] = drop.x * UNIT;
            drops[i++] = -drop.y * UNIT;
            drops[i++] = -drop.z * UNIT;
            drops[i++] = drop.light;
            if (rain) {
                shape[j++] = drop.dx * UNIT;
                shape[j++] = -drop.dy * UNIT;
                shape[j++] = -drop.dz * UNIT;
            } else {
                shape[j++] = drop.size * UNIT;
            }
        });
        this.drops.needsUpdate = true;
        this.shape.needsUpdate = true;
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
