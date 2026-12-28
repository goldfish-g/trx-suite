// Draws the level as a film camera takes it: what the camera looks at is
// sharp, what is far behind it or very near goes softly out of focus, and the
// focus glides when something else comes into the middle.
//
// The level is drawn into a picture of its own, with its depth. From that the
// focus is measured, on the graphics card, as no program can ask it for a
// number without waiting; then the picture is blurred at half its size, and
// put on the canvas, sharp where it is in focus.
//
// Depth is counted in one through squares, as a lens blurs by how far that is
// from where it is set, and as the depth buffer holds it anyway.

import * as THREE from 'three';

/** What the lens looks through. */
export interface Subject {
    readonly camera: THREE.PerspectiveCamera;
    /** How often the camera was somewhere else all at once. */
    readonly jumps: number;
    render(renderer: THREE.WebGLRenderer): void;
}

/** How much is out of focus, and how far. */
export const OPENING = {
    /** Sharp is what is up to so many times as far away as what the lens is set to, and down to one in so many. */
    behind: 1.35,
    before: 1.55,
    /** Beyond that, how large a point is drawn, as a part of the picture's height, for each one through a square. */
    reachBehind: 0.18,
    reachBefore: 0.085,
    /** And at most. */
    widest: 0.028,
};
/** Points up to the first size, as a part of the picture's height, stay sharp, and from the second on they are blurred. */
const SHARP = [0.0009, 0.0028] as const;
/** The nearest the lens is set, in squares: closer things are passing by. */
const NEAREST = 2.5;
/** Seconds in which the focus goes two thirds of its way. */
const GLIDE = 0.45;
/** Seconds the blur takes to come, and to go. */
const COMING = 1.2;
const GOING = 0.4;

const VERTEX = /* glsl */ `
in vec3 position;
uniform highp sampler2D uFocus;
flat out float vFocus;

void main() {
    vec2 kept = texelFetch(uFocus, ivec2(0), 0).xy;
    vFocus = (kept.x + kept.y / 255.0) * ${(1 / NEAREST).toFixed(3)};
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMMON = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uPicture;
uniform sampler2D uDepth;
uniform vec2 uThrough; // one through the nearest and the farthest the camera sees
uniform vec2 uSize; // of the picture, in pixels
uniform float uWidest; // the largest a point is drawn, in pixels
uniform vec2 uKept; // times the focus: where the blur begins behind it, and before it
uniform vec2 uReach; // how fast it grows from there, behind and before
flat in float vFocus;
out vec4 fragColor;

float through(ivec2 at) {
    return mix(uThrough.x, uThrough.y, texelFetch(uDepth, clamp(at, ivec2(0), ivec2(uSize) - 1), 0).x);
}
/** -1 to 1: how far out of focus, below 0 what is nearer. */
float blur(ivec2 at) {
    float here = through(at);
    return clamp(max(0.0, vFocus * uKept.x - here) * uReach.x - max(0.0, here - vFocus * uKept.y) * uReach.y, -1.0, 1.0);
}
`;

/** Sets the lens to what most of the picture's middle shows, not to a mean of a pillar and the hills behind it. */
const FOCUS = /* glsl */ `
${COMMON}
uniform float uGlide;

void main() {
    float seen[35];
    float weight[35];
    for (int i = 0; i < 35; i++) {
        vec2 from = vec2(float(i % 7 - 3) / 3.0, float(i / 7 - 2) / 2.0);
        seen[i] = min(through(ivec2(uSize * (0.5 + from * vec2(0.24, 0.19)))), ${(1 / NEAREST).toFixed(3)});
        weight[i] = exp(-dot(from, from));
    }
    float best = 1e9;
    float found = vFocus;
    for (int i = 0; i < 35; i++) {
        float off = 0.0;
        for (int j = 0; j < 35; j++) off += weight[j] * abs(seen[i] - seen[j]);
        if (off < best) {
            best = off;
            found = seen[i];
        }
    }
    float kept = mix(vFocus, found, uGlide) * ${(NEAREST * 255).toFixed(1)};
    fragColor = vec4(floor(kept) / 255.0, fract(kept), 0.0, 1.0);
}
`;

/** Half the size; of four pixels those out of focus count, so that a sharp thing leaves no seam around itself. */
const SMALLER = /* glsl */ `
${COMMON}

void main() {
    ivec2 at = ivec2(gl_FragCoord.xy) * 2;
    vec4 sum = vec4(0.0);
    float widest = 0.0;
    for (int i = 0; i < 4; i++) {
        ivec2 here = min(at + ivec2(i & 1, i >> 1), ivec2(uSize) - 1);
        float off = blur(here);
        if (abs(off) > abs(widest)) widest = off;
        sum += vec4(texelFetch(uPicture, here, 0).rgb, 1.0) * (abs(off) + 0.01);
    }
    fragColor = vec4(sum.rgb / sum.a, widest * 0.5 + 0.5);
}
`;

/** Half the size of that, and of the next, in the same way: for what is blurred wide. */
const SMALLER_STILL = /* glsl */ `
${COMMON}
uniform sampler2D uSmall;

void main() {
    ivec2 at = ivec2(gl_FragCoord.xy) * 2;
    vec4 sum = vec4(0.0);
    float widest = 0.5;
    for (int i = 0; i < 4; i++) {
        vec4 one = texelFetch(uSmall, min(at + ivec2(i & 1, i >> 1), textureSize(uSmall, 0) - 1), 0);
        if (abs(one.a - 0.5) > abs(widest - 0.5)) widest = one.a;
        sum += vec4(one.rgb, 1.0) * (abs(one.a - 0.5) + 0.005);
    }
    fragColor = vec4(sum.rgb / sum.a, widest);
}
`;

/** Gathers around each pixel whatever is blurred so far that it reaches it. Alpha: how much of that is nearer than the focus. */
const SOFTER = /* glsl */ `
${COMMON}
uniform sampler2D uSmall;
uniform sampler2D uQuarter;
uniform sampler2D uEighth;
const int TAPS = 24;

void main() {
    vec2 texel = 1.0 / vec2(textureSize(uSmall, 0));
    vec2 at = gl_FragCoord.xy * texel;
    vec4 own = texture(uSmall, at);
    float here = own.a * 2.0 - 1.0;
    float widest = 0.5 * uWidest; // of these pixels, which are twice as large
    vec3 sum = own.rgb * own.rgb;
    float near = 0.0;
    for (int i = 0; i < TAPS; i++) {
        float far = pow((float(i) + 0.5) / float(TAPS), 0.7) * widest;
        float angle = float(i) * 2.3999632;
        vec2 from = at + vec2(cos(angle), sin(angle)) * far * texel;
        // The farther out, the wider apart they are, and the more each has to stand for.
        float apart = min(0.43 * widest * pow((float(i) + 0.5) / float(TAPS), 0.2), 0.9 * far);
        vec4 other = apart < 2.5 ? textureLod(uSmall, from, 0.0) : apart < 4.5 ? textureLod(uQuarter, from, 0.0) : textureLod(uEighth, from, 0.0);
        float there = other.a * 2.0 - 1.0;
        // What is behind never reaches over what is sharp before it.
        float reach = there > here && there > 0.0 ? min(there, 2.0 * abs(here)) : abs(there);
        float met = smoothstep(far - 0.7, far + 0.7, reach * widest);
        sum += mix(sum / float(i + 1), other.rgb * other.rgb, met);
        near += met * step(there, -0.1);
    }
    fragColor = vec4(sqrt(sum / float(TAPS + 1)), min(1.0, 1.6 * near / float(TAPS)));
}
`;

const LAID = /* glsl */ `
${COMMON}
uniform sampler2D uSoft;
uniform vec2 uSharp;
uniform float uStrength;

float soft(ivec2 at) {
    return smoothstep(uSharp.x, uSharp.y, abs(blur(at)));
}

void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    vec2 texel = 0.5 / vec2(textureSize(uSoft, 0));
    vec2 uv = gl_FragCoord.xy / uSize;
    vec4 blurred = 0.25 * (texture(uSoft, uv + texel) + texture(uSoft, uv - texel)
        + texture(uSoft, uv + vec2(texel.x, -texel.y)) + texture(uSoft, uv + vec2(-texel.x, texel.y)));
    // Its neighbours count too: the edge of what is sharp stays smooth.
    float off = (2.0 * soft(at) + soft(at + ivec2(1, 0)) + soft(at - ivec2(1, 0)) + soft(at + ivec2(0, 1)) + soft(at - ivec2(0, 1))) / 6.0;
    vec3 sharp = texelFetch(uPicture, at, 0).rgb;
    fragColor = vec4(mix(sharp, blurred.rgb, max(off, blurred.a) * uStrength), 1.0);
}
`;

/** One triangle over the whole of what is drawn to. */
class Pass {
    readonly uniforms: Record<string, THREE.IUniform>;
    private readonly scene = new THREE.Scene();
    private readonly camera = new THREE.Camera();
    private readonly geometry = new THREE.BufferGeometry();
    private readonly material: THREE.RawShaderMaterial;

    constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
        this.uniforms = uniforms;
        this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
        this.material = new THREE.RawShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: VERTEX,
            fragmentShader,
            uniforms,
            blending: THREE.NoBlending,
            depthTest: false,
            depthWrite: false,
        });
        const mesh = new THREE.Mesh(this.geometry, this.material);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
    }

    draw(renderer: THREE.WebGLRenderer, onto: THREE.WebGLRenderTarget | null): void {
        renderer.setRenderTarget(onto);
        renderer.render(this.scene, this.camera);
    }

    dispose(): void {
        this.geometry.dispose();
        this.material.dispose();
    }
}

function flat(width: number, height: number, filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(width, height, { minFilter: filter, magFilter: filter, depthBuffer: false });
}

export class Lens {
    /** 0 to 1: how much of the blur shows. */
    strength = 0;

    private readonly picture: THREE.WebGLRenderTarget;
    private readonly small = flat(1, 1, THREE.LinearFilter);
    private readonly quarter = flat(1, 1, THREE.LinearFilter);
    private readonly eighth = flat(1, 1, THREE.LinearFilter);
    private readonly softened = flat(1, 1, THREE.LinearFilter);
    /** Where it is set, a single pixel each: as it was, and as it is. */
    private focus = [flat(1, 1, THREE.NearestFilter), flat(1, 1, THREE.NearestFilter)] as const;
    private readonly shared: Record<'uPicture' | 'uDepth' | 'uThrough' | 'uSize' | 'uWidest' | 'uKept' | 'uReach' | 'uFocus', THREE.IUniform>;
    private readonly focusing: Pass;
    private readonly halving: Pass;
    private readonly quartering: Pass;
    private readonly eighthing: Pass;
    private readonly softening: Pass;
    private readonly laying: Pass;
    private readonly size = new THREE.Vector2();
    private jumps = -1;
    /** Whether this device can draw into such a picture; null until it has been tried. */
    private able: boolean | null = null;

    constructor() {
        this.picture = new THREE.WebGLRenderTarget(1, 1, {
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
            samples: 4,
            depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
        });
        // To three.js it is a screen, as a headset's picture is: the level's shaders are
        // the canvas's own, and need not be built again when the lens comes or goes.
        Object.assign(this.picture, { isXRRenderTarget: true });
        this.picture.texture.colorSpace = THREE.SRGBColorSpace;
        this.picture.texture.internalFormat = 'RGBA8';
        this.shared = {
            uPicture: { value: this.picture.texture },
            uDepth: { value: this.picture.depthTexture },
            uThrough: { value: new THREE.Vector2() },
            uSize: { value: this.size },
            uWidest: { value: 1 },
            uKept: { value: new THREE.Vector2() },
            uReach: { value: new THREE.Vector2() },
            uFocus: { value: null },
        };
        this.focusing = new Pass(FOCUS, { ...this.shared, uGlide: { value: 1 } });
        this.halving = new Pass(SMALLER, { ...this.shared });
        this.quartering = new Pass(SMALLER_STILL, { ...this.shared, uSmall: { value: this.small.texture } });
        this.eighthing = new Pass(SMALLER_STILL, { ...this.shared, uSmall: { value: this.quarter.texture } });
        this.softening = new Pass(SOFTER, { ...this.shared, uSmall: { value: this.small.texture }, uQuarter: { value: this.quarter.texture }, uEighth: { value: this.eighth.texture } });
        this.laying = new Pass(LAID, { ...this.shared, uSoft: { value: this.softened.texture }, uSharp: { value: new THREE.Vector2() }, uStrength: { value: 0 } });
    }

    /** Lets the blur come or go for `dt` seconds more. Returns whether any of it shows. */
    ease(dt: number, wanted: boolean): boolean {
        const step = wanted && this.able !== false ? dt / COMING : -dt / GOING;
        this.strength = Math.min(1, Math.max(0, this.strength + step));
        return this.strength > 0;
    }

    /** Draws the subject through the lens onto the canvas. */
    draw(renderer: THREE.WebGLRenderer, subject: Subject, dt: number): void {
        this.fit(renderer);
        this.open();
        const { camera } = subject;
        this.shared.uThrough.value.set(1 / camera.near, 1 / camera.far);

        renderer.setRenderTarget(this.picture);
        renderer.clear(true, true, false);
        subject.render(renderer);
        if (this.able === null) {
            const gl = renderer.getContext();
            this.able = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        }
        if (!this.able) {
            this.strength = 0;
            renderer.setRenderTarget(null);
            subject.render(renderer);
            return;
        }

        const [before, now] = this.focus;
        this.shared.uFocus.value = before.texture;
        this.focusing.uniforms.uGlide!.value = subject.jumps === this.jumps ? 1 - Math.exp(-dt / GLIDE) : 1;
        this.jumps = subject.jumps;
        this.focusing.draw(renderer, now);
        this.shared.uFocus.value = now.texture;
        this.focus = [now, before];

        this.halving.draw(renderer, this.small);
        this.quartering.draw(renderer, this.quarter);
        this.eighthing.draw(renderer, this.eighth);
        this.softening.draw(renderer, this.softened);
        this.laying.uniforms.uStrength!.value = this.strength;
        this.laying.draw(renderer, null);
    }

    private fit(renderer: THREE.WebGLRenderer): void {
        const { width, height } = renderer.domElement;
        if (this.size.x === width && this.size.y === height) return;
        this.size.set(width, height);
        this.picture.setSize(width, height);
        for (const target of [this.small, this.softened]) target.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
        this.quarter.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
        this.eighth.setSize(Math.ceil(width / 8), Math.ceil(height / 8));
    }

    private open(): void {
        const { behind, before, reachBehind, reachBefore, widest } = OPENING;
        // As tall as a screen on its side would be: held upright, the same things are as small.
        this.shared.uWidest.value = widest * 0.75 * Math.sqrt(this.size.x * this.size.y);
        this.shared.uKept.value.set(1 / behind, before);
        this.shared.uReach.value.set(reachBehind, reachBefore).divideScalar(widest);
        this.laying.uniforms.uSharp!.value.set(...SHARP).divideScalar(widest);
    }

    dispose(): void {
        this.picture.depthTexture?.dispose();
        for (const target of [this.picture, this.small, this.quarter, this.eighth, this.softened, ...this.focus]) target.dispose();
        for (const pass of [this.focusing, this.halving, this.quartering, this.eighthing, this.softening, this.laying]) pass.dispose();
    }
}
