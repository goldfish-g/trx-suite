// Draws a level as the menu's background and flies a camera through it,
// fading between routes. The look follows the original renderer: textures
// multiplied by baked vertex light, sharp texels, and depth fading into the
// dark. What moves in the level (build/live.ts) the vertex shader moves.

import * as THREE from 'three';
import { CLOUD_LENGTH, UNIT, WATER_TINT, type LevelScene, type SceneChunk } from './build/geometry';
import { isAlive, MOST_LAMPS, SLIDE_PERIODS, TABLE_WIDTH } from './build/live';
import type { Mover } from './build/moves';
import { LAND_LENGTH } from './build/railway';
import { TONE_LENGTH } from './build/tones';
import { FRAMES_PER_SECOND, LampClock, roomFlicker, roomPulse, slideOffset, textureStep, waverPixels, waveTurn } from './clock';
import { fillMovers, MOVER_TEXELS, moverTable } from './movers';
import type { PreparedLevel, RouteData } from './prepare';
import { CameraAim, createPlayer, takeAt, type RoutePlayer } from './route/player';
import { SparkMesh, type Surroundings } from './SparkMesh';
import { Fires, MOST_SHARED_FIRES, MOST_SPARKS, SHARED_SPARKS, type FireLight, type Quad } from './sparks';
import { RoomCuller } from './visibility';
import { OpenAir, Weather, Wind, type WeatherKind } from './weather';
import { WeatherMesh } from './WeatherMesh';

const VERTEX = /* glsl */ `
in vec3 shade;
in vec4 turn; // tile, where its run starts, how many (<< 8) and which, flags (packFlags)
in vec4 wave; // where in the swing (256 to a turn), light swinging, light always, lift
uniform float uFogNear;
uniform float uFogFar;
out vec2 vUv;
flat out float vLayer;
out vec3 vShade;
out float vFog;
#ifdef ALIVE
uniform highp sampler2D uCorners;
uniform int uStep;
uniform vec2 uSlide;
uniform float uTurn; // how far through its swing the water is
uniform vec2 uWaver; // how far water distorts a room, of the screen
uniform vec3 uWaterTint;
uniform float uBrightest;
uniform vec2 uRoomLight; // flickering, pulsing
#if LAMPS > 0
in vec4 lamp; // the lamps that light it, the strongest first, counted from 1
in vec4 share; // how much of their light falls on it
uniform vec4 uLamps[LAMPS]; // place and reach
uniform vec3 uLampColours[LAMPS];
#endif
#ifdef MOVERS
in float mover; // what it goes with, counted from 1
uniform highp sampler2D uMovers;
#endif
const float WHOLE_TURN = 6.2831853;
#endif

void main() {
    vec3 place = position;
    vUv = uv;
    vLayer = turn.x;
    vShade = shade;
    vec2 waver = vec2(0.0);
#ifdef ALIVE
#ifdef MOVERS
    if (mover > 0.0) {
        int row = int(mover) - 1;
        vec4 from = vec4(position, 1.0);
        place = vec3(
            dot(texelFetch(uMovers, ivec2(0, row), 0), from),
            dot(texelFetch(uMovers, ivec2(1, row), 0), from),
            dot(texelFetch(uMovers, ivec2(2, row), 0), from));
        place.y = min(place.y, texelFetch(uMovers, ivec2(3, row), 0).x);
    }
#endif
    int flags = int(turn.w);
    int run = int(turn.z);
    if (run != 0) {
        int which = ((run & 255) + uStep) % (run >> 8);
        int corner = int(turn.y) + which * 4 + (flags & 3);
        vec3 to = texelFetch(uCorners, ivec2(corner % ${TABLE_WIDTH}, corner / ${TABLE_WIDTH}), 0).xyz;
        vUv = to.xy;
        vLayer = to.z;
        int slide = (flags >> 4) & 3;
        if (slide != 0) vUv.y += slide == 1 ? uSlide.x : uSlide.y;
    }
    vec3 light = vec3(0.0);
    if (wave.y != 0.0 || wave.z != 0.0 || wave.w != 0.0) {
        float swing = sin(WHOLE_TURN * (uTurn + wave.x / 256.0));
        place.y += wave.w * swing / 1024.0;
        light = vec3((wave.y * swing + wave.z) / 128.0);
    }
    int lit = flags >> 6;
    if ((lit & 1) != 0) {
        float strength = float(lit >> 2);
        light -= (strength - 16.0) / 8.0 * ((lit & 2) == 0 ? uRoomLight.x : uRoomLight.y);
    }
#if LAMPS > 0
    vec3 lamps = vec3(0.0);
    for (int i = 0; i < 4 && lamp[i] > 0.0; i++) {
        vec4 from = uLamps[int(lamp[i]) - 1];
        lamps += max(0.0, 1.0 - distance(position, from.xyz) / from.w) * share[i] * uLampColours[int(lamp[i]) - 1];
    }
    light += min(lamps, vec3(1.0)) * uBrightest;
#endif
    if (light != vec3(0.0)) {
        vec3 tint = (flags & 8) != 0 ? uWaterTint : vec3(1.0);
        vShade = clamp(shade + light * tint, vec3(0.0), max(shade, uBrightest * tint));
    }
    if ((flags & 4) != 0) {
        float at = WHOLE_TURN * (uTurn + length(position) * 32.0);
        waver = uWaver * vec2(sin(at), cos(at));
    }
#endif
    vec4 viewPosition = modelViewMatrix * vec4(place, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_Position.xy += waver * gl_Position.w;
    vFog = smoothstep(uFogNear, uFogFar, length(viewPosition.xyz));
}
`;

const FRAGMENT = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uTiles;
uniform vec3 uFogColor;
uniform float uFade;
uniform float uAdditive;
in vec2 vUv;
flat in float vLayer;
in vec3 vShade;
in float vFog;
out vec4 fragColor;

void main() {
#ifdef VEIL
    fragColor = vec4(vShade * uFade, vUv.x);
    return;
#endif
    vec4 texel = texture(uTiles, vec3(vUv, vLayer));
    if (texel.a < 0.5) discard;
    vec3 colour = min(texel.rgb * vShade, vec3(1.0));
    if (uAdditive > 0.5) {
        // Glows and flames add light; fog takes it away.
        fragColor = vec4(colour * (1.0 - vFog) * uFade, 1.0);
    } else {
        fragColor = vec4(mix(colour, uFogColor, vFog) * uFade, 1.0);
    }
}
`;

export interface FlybyOptions {
    reducedMotion: boolean;
    /** Rain or snow in the level's open rooms. */
    weather?: WeatherKind | null;
    /** Which of the level's routes to fly first. */
    route?: number;
    /** A route is over in a few seconds. */
    onEnding?: () => void;
    /** Its picture is about to go dark. */
    onLeaving?: () => void;
    /** A route is over: the background stays dark until fly() or flyOn(). Without it, the next route follows. */
    onEnd?: () => void;
}

const SPEED = 1.15; // squares a second
const FADE_SECONDS = 1.4;
/** At a cut the picture goes dark, and comes back, in this time. */
const CUT_FADE_SECONDS = 0.7;
const ENDING_SECONDS = 15; // onEnding comes this long before a route is over
const LEAVING_SECONDS = 3; // and onLeaving this long: twice the time the picture takes to go dark
const BASE_FOV = 78; // horizontal, degrees
const WATERFALL_SLIDE = -7; // texels a frame, TR4's waterfall objects
const WEATHER_BEFORE = 90; // frames of rain or snow before the camera arrives
const LAMP_SIZES = [0, 4, 16, MOST_LAMPS]; // how many lamps a level's shaders are ready for
const MOST_PICTURES = 4096; // of TR1's and TR2's flames and splashes at once
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
const FIRE_BEFORE = 110; // and of fires and smoke: as long as the longest puff lasts

function chunkGeometry(chunk: SceneChunk): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(chunk.positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(chunk.uvs, 2));
    geometry.setAttribute('shade', new THREE.BufferAttribute(chunk.shades, 3));
    geometry.setAttribute('turn', new THREE.BufferAttribute(chunk.turns, 4));
    geometry.setAttribute('wave', new THREE.BufferAttribute(chunk.waves, 4));
    if (chunk.lights !== null) {
        const lights = new THREE.InterleavedBuffer(chunk.lights, 8);
        geometry.setAttribute('lamp', new THREE.InterleavedBufferAttribute(lights, 4, 0));
        geometry.setAttribute('share', new THREE.InterleavedBufferAttribute(lights, 4, 4, true));
    }
    if (chunk.movers !== null) geometry.setAttribute('mover', new THREE.BufferAttribute(chunk.movers, 1));
    geometry.setIndex(new THREE.BufferAttribute(chunk.indices, 1));
    geometry.addGroup(0, chunk.additiveStart, 0);
    geometry.addGroup(chunk.additiveStart, chunk.veilStart - chunk.additiveStart, 1);
    if (chunk.veilStart < chunk.indices.length) geometry.addGroup(chunk.veilStart, chunk.indices.length - chunk.veilStart, 2);
    geometry.computeBoundingSphere();
    return geometry;
}

/** The things that move, as the shaders take them; one set for all of a level's materials. */
function liveUniforms(engine: number, corners: THREE.DataTexture, lamps: number, movers: THREE.DataTexture | null) {
    return {
        uCorners: { value: corners },
        uMovers: { value: movers },
        uStep: { value: 0 },
        uSlide: { value: new THREE.Vector2() },
        uTurn: { value: 0 },
        uWaterTint: { value: new THREE.Vector3(...WATER_TINT) },
        // TR3 never lights a texture above its own brightness; the others go up to twice that.
        uBrightest: { value: engine === 3 ? 1 : 2 },
        uRoomLight: { value: new THREE.Vector2() },
        // Flat lists: three.js packs lists of vectors anew for every material and frame.
        uLamps: { value: new Float32Array(lamps * 4).fill(1) },
        uLampColours: { value: new Float32Array(lamps * 3) },
    };
}

/** One of the level's lamps: it changes by a clock of its own, or is the light of a fire. */
interface Lit {
    room: number;
    clock: LampClock | null;
    fire: FireLight | null;
}

/** What a level's fires need for drawing: TR1 and TR2 cut pictures out, TR3 and TR4 add light and take it away. */
function sparkMeshes({ engine, fires }: LevelScene, around: Surroundings): Record<Quad['way'], SparkMesh | null> {
    const { emitters, splashes } = fires!;
    if (engine <= 2) {
        const most = emitters.reduce((sum, { kind }) => sum + (kind === 'splash' ? splashes.length : 1), 0);
        return { solid: new SparkMesh('solid', Math.min(most, MOST_PICTURES), around), glow: null, dark: null };
    }
    const shared = emitters.filter(({ kind }) => kind === 'fire' || kind === 'jet').length;
    return {
        solid: null,
        glow: new SparkMesh('glow', MOST_SPARKS + Math.min(shared, MOST_SHARED_FIRES) * SHARED_SPARKS, around),
        dark: emitters.some(({ kind }) => kind === 'black') ? new SparkMesh('dark', MOST_SPARKS, around) : null,
    };
}

export class FlybyLayer {
    readonly scene = new THREE.Scene();
    readonly camera = new THREE.PerspectiveCamera(60, 1, 0.03, 80);
    /** The rooms the current route passes, for tests and diagnostics. */
    currentRooms: number[] = [];
    /** How often the camera was somewhere else all at once. */
    jumps = 0;
    /** The light of the rooms around the camera, for what stands before it (Stage.ts). */
    readonly light = new Float32Array(TONE_LENGTH);

    private readonly texture: THREE.DataArrayTexture;
    private readonly materials: THREE.ShaderMaterial[] = [];
    private readonly geometries: THREE.BufferGeometry[] = [];
    private readonly fade = { value: 0 };
    private readonly routes: RouteData[];
    private readonly speed: number;
    private readonly options: FlybyOptions;
    private readonly reducedMotion: boolean;
    private readonly sky: THREE.Object3D | null = null;
    /** TR4's clouds, and how far they drift in file units a frame. */
    private readonly clouds: { sheet: THREE.Object3D; drift: number } | null = null;
    /** The land that runs past a train, what stands on it twice, one behind the other, and how far it goes in file units a frame. */
    private readonly land: { ground: THREE.Object3D; sides: readonly THREE.Object3D[]; speed: number } | null = null;
    private player: RoutePlayer | null = null;
    private route = 0;
    /** How far the end of this route has been told. */
    private told: '' | 'ending' | 'leaving' | 'end' = '';
    private time = 0;
    /** Which take of the flight is on. */
    private take = 0;
    private readonly summed = new Float32Array(TONE_LENGTH);
    private orbitCentre = new THREE.Vector3();
    private readonly position = new THREE.Vector3();
    private readonly target = new THREE.Vector3();
    private readonly aim = new CameraAim();
    private readonly roomMeshes = new Map<number, THREE.Mesh>();
    private readonly tones: Float32Array;
    private readonly culler: RoomCuller;
    /** How many rooms the last frame drew, for diagnostics. */
    visibleCount = 0;
    /** Off draws every room, to check culling hides nothing that shows. */
    cullingEnabled = true;
    /** Off once nothing but the camera moves. */
    private live = true;
    /** The first picture has been drawn. */
    private begun = false;
    private readonly stillMaterials: THREE.Material[];

    private readonly engine: number;
    private readonly slide: number;
    private readonly corners: THREE.DataTexture;
    private readonly moving: ReturnType<typeof liveUniforms>;
    private readonly waver = { value: new THREE.Vector2() };
    /** What rocks, sways and turns by itself, and the table that says where it is. */
    private readonly movers: { list: readonly Mover[]; table: Float32Array; texture: THREE.DataTexture } | null = null;
    /** How long the level has been moving, in the games' frames. */
    private frames = 0;
    private readonly lamps: Lit[];
    /** The rooms water distorts, drawn once more as they are, behind themselves, where the distortion opens cracks. */
    private readonly backings = new Map<number, THREE.Mesh>();
    private readonly weather: { falling: Weather; drawn: WeatherMesh } | null = null;
    private readonly burning: { fires: Fires; drawn: Record<Quad['way'], SparkMesh | null>; wind: Wind } | null = null;
    /** The camera is somewhere new, where it has rained and burned all along. */
    private arrived = true;

    constructor(prepared: PreparedLevel, options: FlybyOptions) {
        this.options = options;
        const { scene } = prepared;
        this.reducedMotion = options.reducedMotion;
        this.speed = options.reducedMotion ? SPEED * 0.5 : SPEED;
        this.routes = prepared.routes;
        this.culler = new RoomCuller(scene.visibility);
        this.engine = scene.engine;
        this.slide = scene.slide;
        this.tones = scene.tones;
        this.corners = new THREE.DataTexture(scene.corners as Float32Array<ArrayBuffer>, TABLE_WIDTH, scene.corners.length / 4 / TABLE_WIDTH, THREE.RGBAFormat, THREE.FloatType);
        this.corners.needsUpdate = true;
        // One of a few sizes, so that levels share their shaders.
        const mostLamps = LAMP_SIZES.find((size) => size >= scene.lamps.length) ?? MOST_LAMPS;
        if (scene.movers.length > 0) {
            const table = moverTable(scene.movers);
            this.movers = { list: scene.movers, table, texture: new THREE.DataTexture(table, MOVER_TEXELS, scene.movers.length, THREE.RGBAFormat, THREE.FloatType) };
        }
        this.moving = liveUniforms(scene.engine, this.corners, mostLamps, this.movers?.texture ?? null);
        const fires = scene.fires === null || options.reducedMotion ? null : new Fires(scene.engine, scene.fires);
        this.lamps = scene.lamps.map((lamp, i): Lit => {
            this.moving.uLamps.value.set([lamp.x * UNIT, -lamp.y * UNIT, -lamp.z * UNIT], i * 4);
            if (lamp.kind === 'fire') return { room: lamp.room, clock: null, fire: fires?.lights[lamp.emitter!] ?? null };
            return { room: lamp.room, clock: new LampClock(lamp.kind, Math.random), fire: null };
        });

        this.texture = new THREE.DataArrayTexture(scene.tiles as Uint8Array<ArrayBuffer>, 256, 256, scene.tileCount);
        this.texture.format = THREE.RGBAFormat;
        this.texture.type = THREE.UnsignedByteType;
        // Smooth filtering suits a backdrop; sharp texels fight the UI over it.
        this.texture.magFilter = THREE.LinearFilter;
        this.texture.minFilter = THREE.LinearMipmapLinearFilter;
        this.texture.anisotropy = 4;
        this.texture.generateMipmaps = true;
        this.texture.needsUpdate = true;

        const makeMaterial = (additive: boolean, fog: boolean, alive = false, backing = false) => {
            const material = new THREE.ShaderMaterial({
                glslVersion: THREE.GLSL3,
                defines: alive ? { ALIVE: '', LAMPS: mostLamps, ...(this.movers === null ? {} : { MOVERS: '' }) } : {},
                vertexShader: VERTEX,
                fragmentShader: FRAGMENT,
                uniforms: {
                    uTiles: { value: this.texture },
                    uFogColor: { value: new THREE.Color(0x07090c) },
                    uFogNear: { value: fog ? 7 : 1e6 },
                    uFogFar: { value: fog ? 26 : 2e6 },
                    uFade: this.fade,
                    uAdditive: { value: additive ? 1 : 0 },
                    ...(alive ? { ...this.moving, uWaver: backing ? { value: new THREE.Vector2() } : this.waver } : {}),
                },
                // The sky (no fog) draws before the level, glows and all: as a
                // transparent material three.js would draw its glows after the
                // level, over it, since the sky ignores depth.
                transparent: additive && fog,
                blending: additive ? THREE.AdditiveBlending : THREE.NoBlending,
                depthWrite: !additive && fog,
                depthTest: fog,
                // Behind the room it belongs to, by more than the distortion can shift it.
                polygonOffset: backing,
                polygonOffsetFactor: 4,
                polygonOffsetUnits: 4,
            });
            this.materials.push(material);
            return material;
        };
        // Rooms where nothing moves keep the short program: most rooms of most levels.
        const roomMaterials = [makeMaterial(false, true), makeMaterial(true, true)];
        this.stillMaterials = roomMaterials;
        const aliveMaterials = [makeMaterial(false, true, true), makeMaterial(true, true, true)];
        const backing = makeMaterial(false, true, true, true);
        if (scene.sky !== null) {
            // Levels with a sky are outdoors: let the view reach further.
            for (const material of [...roomMaterials, ...aliveMaterials, backing]) {
                material.uniforms.uFogNear!.value = 12;
                material.uniforms.uFogFar!.value = scene.haze === null ? 42 : 24;
                if (scene.haze !== null) material.uniforms.uFogColor!.value.setRGB(...scene.haze, THREE.LinearSRGBColorSpace);
            }
        }
        const skyMaterials = [makeMaterial(false, false), makeMaterial(true, false), makeMaterial(false, false)];
        // Its last faces lay a colour over the others. three.js draws them last because
        // their material is made last; "transparent" would put them over the level.
        const veil = skyMaterials[2]!;
        veil.defines.VEIL = '';
        veil.blending = THREE.CustomBlending;

        const around = (chunk: SceneChunk, order: number): THREE.Object3D => {
            const geometry = chunkGeometry(chunk);
            this.geometries.push(geometry);
            const mesh = new THREE.Mesh(geometry, skyMaterials);
            mesh.renderOrder = order;
            mesh.frustumCulled = false;
            this.scene.add(mesh);
            return mesh;
        };

        const bounds = new THREE.Box3();
        for (const chunk of scene.chunks) {
            const geometry = chunkGeometry(chunk);
            this.geometries.push(geometry);
            const mesh = new THREE.Mesh(geometry, chunk.movers !== null || isAlive(chunk.turns, chunk.waves) ? aliveMaterials : roomMaterials);
            mesh.matrixAutoUpdate = false;
            this.scene.add(mesh);
            this.roomMeshes.set(chunk.room, mesh);
            if (chunk.water && scene.engine <= 3) {
                const behind = new THREE.Mesh(geometry, [backing]);
                behind.matrixAutoUpdate = false;
                // After the rooms: only the cracks are left to draw.
                behind.renderOrder = 0.5;
                behind.visible = false;
                this.scene.add(behind);
                this.backings.set(chunk.room, behind);
            }
            geometry.computeBoundingBox();
            if (geometry.boundingBox !== null) bounds.union(geometry.boundingBox);
        }
        if (scene.land !== null) {
            const { ground, sides, speed } = scene.land;
            const [bare, posts] = [ground, sides].map((chunk) => {
                const geometry = chunkGeometry(chunk);
                this.geometries.push(geometry);
                return geometry;
            });
            // After the train, and the ground last: what hides them is not drawn twice.
            const put = (geometry: THREE.BufferGeometry, order: number): THREE.Object3D => {
                const mesh = new THREE.Mesh(geometry, roomMaterials);
                mesh.renderOrder = order;
                this.scene.add(mesh);
                return mesh;
            };
            this.land = { ground: put(bare!, 0.2), sides: [put(posts!, 0.1), put(posts!, 0.1)], speed };
        }
        if (scene.clouds !== null) this.clouds = { sheet: around(scene.clouds.sheet, -2), drift: scene.clouds.drift };
        if (scene.sky !== null) this.sky = around(scene.sky, -1);
        if (options.weather && !options.reducedMotion) {
            const falling = new Weather(options.weather, new OpenAir(scene.visibility));
            this.weather = { falling, drawn: new WeatherMesh(falling, this.fade) };
            this.scene.add(this.weather.drawn.mesh);
        }
        if (fires !== null) {
            const { uFogNear, uFogFar, uFogColor } = roomMaterials[0]!.uniforms;
            const around = { tiles: this.texture, fade: this.fade, fogColour: uFogColor!.value, fogNear: uFogNear!.value, fogFar: uFogFar!.value };
            this.burning = { fires, drawn: sparkMeshes(scene, around), wind: this.weather?.falling.wind ?? new Wind() };
            for (const drawn of Object.values(this.burning.drawn)) if (drawn !== null) this.scene.add(drawn.mesh);
        }
        bounds.getCenter(this.orbitCentre);
        if (options.reducedMotion) this.standStill();
        this.fly(options.route ?? 0);
    }

    /** Moves nothing but the camera from now on: the level as its file has it. */
    standStill(): void {
        this.live = false;
        for (const mesh of this.roomMeshes.values()) mesh.material = this.stillMaterials;
        for (const mesh of this.backings.values()) mesh.visible = false;
        if (this.weather !== null) this.weather.drawn.mesh.visible = false;
        for (const drawn of Object.values(this.burning?.drawn ?? {})) if (drawn !== null) drawn.mesh.visible = false;
    }

    /** Holds the camera at a moment of a route, for previews and screenshots. */
    debugJump(route: number, time: number): void {
        this.fly(route);
        this.time = Math.min(time, (this.player?.duration ?? 0) / 2);
        this.update(0, 1);
        this.aim.reset();
    }

    /**
     * Shows a moment of a route fully faded in, for contact sheets: flown
     * there from the start, so the camera has turned as it would have.
     */
    debugFrame(route: number, time: number, aspect = 16 / 9): void {
        this.fly(route);
        const step = 1 / 30;
        this.update(0, aspect);
        while (this.time + step < time) this.update(step, aspect);
        this.update(Math.max(0, time - this.time), aspect);
        this.fade.value = 1;
    }

    get routeCount(): number {
        return this.routes.length;
    }

    /** Flies one of the level's routes, from its start. */
    fly(index: number): void {
        const route = this.routes[index];
        if (route === undefined) {
            this.player = null;
            return;
        }
        this.route = index;
        this.told = '';
        this.currentRooms = route.rooms;
        this.player = createPlayer(route, this.speed);
        this.time = 0;
        this.arrive(0);
    }

    /** The camera is somewhere else all at once. */
    private arrive(take: number): void {
        this.take = take;
        this.aim.reset();
        this.jumps++;
        this.arrived = true;
    }

    /** Flies the next of the level's routes, or its only one again. */
    flyOn(): void {
        this.fly((this.route + 1) % this.routes.length);
    }

    private tellEnd(left: number): void {
        const { onEnding, onLeaving, onEnd } = this.options;
        if (left < ENDING_SECONDS && this.told === '') {
            this.told = 'ending';
            onEnding?.();
        }
        if (left < LEAVING_SECONDS && this.told === 'ending') {
            this.told = 'leaving';
            onLeaving?.();
        }
        if (left < 0 && this.told === 'leaving') {
            this.told = 'end';
            if (onEnd === undefined) this.flyOn();
            else onEnd();
        }
    }

    update(dt: number, aspect: number): void {
        this.time += dt;
        let fov: number | null = null;
        let roll = 0;
        if (this.player !== null) this.tellEnd(this.player.duration - this.time);
        if (this.player !== null) {
            const { duration, cuts = [] } = this.player;
            const take = takeAt(cuts, this.time);
            if (take !== this.take) this.arrive(take);
            const sampled = this.player.sample(Math.min(this.time, duration), this.position, this.target);
            fov = sampled.fov;
            roll = this.reducedMotion ? 0 : sampled.roll;
            const fadeIn = Math.min(this.time / FADE_SECONDS, 1);
            const fadeOut = Math.min((duration - this.time) / FADE_SECONDS, 1);
            const fromCut = Math.min(...cuts.map((cut) => Math.abs(this.time - cut))) / CUT_FADE_SECONDS;
            this.fade.value = Math.max(0, Math.min(fadeIn, fadeOut, fromCut));
        } else {
            // Nowhere to fly: circle the middle of the level.
            const angle = this.time * 0.05;
            this.position.set(this.orbitCentre.x + Math.cos(angle) * 6, this.orbitCentre.y + 2, this.orbitCentre.z + Math.sin(angle) * 6);
            this.target.copy(this.orbitCentre);
            this.fade.value = Math.min(this.time / FADE_SECONDS, 1);
        }

        const camera = this.camera;
        camera.position.copy(this.position);
        camera.quaternion.copy(this.aim.update(dt, this.position, this.target, roll, this.player?.turnRate));

        const horizontal = fov ?? BASE_FOV;
        const vertical = (2 * Math.atan(Math.tan((horizontal * Math.PI) / 360) / aspect) * 180) / Math.PI;
        camera.fov = Math.min(Math.max(vertical, 42), 82);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
        this.sky?.position.copy(camera.position);

        camera.updateMatrixWorld();
        const visible = this.cullingEnabled ? this.culler.visibleRooms(camera) : null;
        this.visibleCount = 0;
        for (const [room, mesh] of this.roomMeshes) {
            mesh.visible = visible === null || visible.has(room);
            if (mesh.visible) this.visibleCount++;
        }
        this.gatherLight();
        this.move(dt);
        if (this.clouds !== null) {
            const { sheet, drift } = this.clouds;
            sheet.position.copy(camera.position);
            sheet.position.x -= slideOffset(drift, CLOUD_LENGTH, this.frames) * UNIT;
        }
        this.layLand();
    }

    /** Sums up the light of the rooms in view, the nearest the most, and turns it as the camera is turned. */
    private gatherLight(): void {
        const { position } = this.camera;
        const summed = this.summed.fill(0);
        let whole = 0;
        let n = 0;
        for (const mesh of this.roomMeshes.values()) {
            const from = n++ * TONE_LENGTH;
            if (!mesh.visible) continue;
            const weight = 1 / (1 + mesh.geometry.boundingBox!.distanceToPoint(position) ** 2);
            whole += weight;
            for (let i = 0; i < TONE_LENGTH; i++) summed[i]! += weight * this.tones[from + i]!;
        }
        if (whole === 0) return;
        // Only round: the ring's floor is always below.
        const { elements } = this.camera.matrixWorld;
        const [cos, sin] = [elements[0]!, elements[2]!].map((part) => part / (Math.hypot(elements[0]!, elements[2]!) || 1)) as [number, number];
        for (let side = 0; side < TONE_LENGTH / 3; side++) {
            const [x, y, z] = SIDES[side]!;
            const seen = [x * cos - z * sin, y, x * sin + z * cos];
            for (let c = 0; c < 3; c++) {
                let sum = 0;
                seen.forEach((along, axis) => (sum += along * along * summed[(axis * 2 + (along > 0 ? 0 : 1)) * 3 + c]!));
                this.light[side * 3 + c] = sum / whole;
            }
        }
    }

    /** Lays the land around the camera, as far as it has run past by now. */
    private layLand(): void {
        if (this.land === null) return;
        const { ground, sides, speed } = this.land;
        const { x } = this.camera.position;
        const length = LAND_LENGTH * UNIT;
        const gone = slideOffset(speed, LAND_LENGTH, this.frames) * UNIT;
        ground.position.x = Math.floor(x) + (gone % 1);
        const first = gone + Math.floor((x - gone) / length - 0.5) * length;
        sides.forEach((side, i) => side.position.setX(first + i * length));
    }

    /** Moves the level's water, textures and lamps on by `dt` seconds. */
    private move(dt: number): void {
        if (!this.live) return;
        const { moving, engine } = this;
        for (const [room, mesh] of this.backings) mesh.visible = this.roomMeshes.get(room)!.visible;
        const before = Math.floor(this.frames);
        this.frames += dt * FRAMES_PER_SECOND;
        moving.uStep.value = textureStep(engine, this.frames);
        moving.uSlide.value.set(
            slideOffset(-this.slide, SLIDE_PERIODS[0], this.frames) / 256,
            slideOffset(WATERFALL_SLIDE, SLIDE_PERIODS[1], this.frames) / 256,
        );
        moving.uTurn.value = waveTurn(engine, this.frames);
        moving.uRoomLight.value.y = roomPulse(this.frames);
        if (this.movers !== null) {
            fillMovers(this.movers.list, this.frames / FRAMES_PER_SECOND, this.movers.table);
            this.movers.texture.needsUpdate = true;
        }
        // What changes by chance changes once a frame of the games', however fast the screen is.
        for (let frame = before; frame < Math.floor(this.frames); frame++) {
            moving.uRoomLight.value.x = roomFlicker(Math.random);
            this.lamps.forEach(({ room, clock }, i) => {
                // A lamp comes on when the camera first sees its room, as it does for Lara walking in.
                if (clock === null || this.roomMeshes.get(room)?.visible !== true) return;
                clock.step();
                const { r, g, b, reach } = clock.light;
                moving.uLamps.value[i * 4 + 3] = reach * UNIT;
                moving.uLampColours.value.set([r, g, b], i * 3);
            });
        }
        const frames = Math.floor(this.frames) - before;
        if (this.weather !== null) this.fall(this.weather, frames);
        if (this.burning !== null) this.burn(this.burning, frames);
        this.arrived = false;
    }

    /** Lets the fires burn and the smoke rise for this many frames more. */
    private burn({ fires, drawn, wind }: NonNullable<FlybyLayer['burning']>, frames: number): void {
        if (this.arrived) {
            fires.clear();
            frames = FIRE_BEFORE;
        }
        const { x, z } = this.camera.position;
        for (let i = 0; i < frames; i++) {
            // Rain moves the wind on by itself.
            if (this.weather === null) wind.step();
            fires.step(x / UNIT, -z / UNIT, wind);
        }
        if (frames > 0) {
            this.lamps.forEach(({ fire }, i) => {
                if (fire === null) return;
                this.moving.uLamps.value.set([fire.x * UNIT, -fire.y * UNIT, -fire.z * UNIT, fire.reach * UNIT], i * 4);
                this.moving.uLampColours.value.set([fire.r, fire.g, fire.b], i * 3);
            });
        }
        const meshes = Object.values(drawn);
        for (const mesh of meshes) mesh?.begin();
        fires.each(this.frames % 1, (room) => this.roomMeshes.get(room)?.visible === true, (quad) => drawn[quad.way]?.add(quad));
        for (const mesh of meshes) mesh?.end();
    }

    /** Lets it rain or snow for this many frames more. */
    private fall({ falling, drawn }: { falling: Weather; drawn: WeatherMesh }, frames: number): void {
        if (this.arrived) {
            falling.clear();
            frames = WEATHER_BEFORE;
        }
        const { x, y, z } = this.camera.position;
        for (let i = 0; i < frames; i++) falling.step(x / UNIT, -y / UNIT, -z / UNIT, this.target.y > y);
        drawn.update(this.frames % 1);
    }

    render(renderer: THREE.WebGLRenderer): void {
        const [x, y] = waverPixels(this.engine, renderer.domElement.height);
        this.waver.value.set((2 * x) / renderer.domElement.width, (2 * y) / renderer.domElement.height);
        this.weather?.drawn.resize(renderer.domElement.width, renderer.domElement.height);
        if (!this.begun) {
            // The first picture is still black: the shader for water is built now,
            // and not when the first of it comes into view and would hold up the flight.
            if (this.live) renderer.compile(this.scene, this.camera);
            this.begun = true;
        }
        renderer.render(this.scene, this.camera);
    }

    dispose(): void {
        for (const geometry of this.geometries) geometry.dispose();
        for (const material of this.materials) material.dispose();
        this.texture.dispose();
        this.corners.dispose();
        this.movers?.texture.dispose();
        this.weather?.drawn.dispose();
        for (const drawn of Object.values(this.burning?.drawn ?? {})) drawn?.dispose();
    }
}
