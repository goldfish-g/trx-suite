// The one WebGL canvas behind the menus. It draws the level flyby first and
// the ring of games over it, sharing a renderer so phones keep a single
// GPU context.

import * as THREE from 'three';
import { Lens, type Subject } from './Lens';
import { LOWEST, Sharpness, SLOWEST_PACE, type Kept } from './sharpness';

const KEPT = 'trx-suite:menu-picture';

function kept(): Kept | undefined {
    try {
        const value = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as Partial<Kept> | null;
        if (typeof value?.lensFailed !== 'number' || typeof value.failedAt !== 'number') return undefined;
        return { ratio: typeof value.ratio === 'number' ? value.ratio : null, lensFailed: value.lensFailed, failedAt: value.failedAt };
    } catch {
        return undefined;
    }
}

export interface Viewport {
    width: number;
    height: number;
    aspect: number;
}

export interface Layer {
    update(dt: number, viewport: Viewport): void;
    render(renderer: THREE.WebGLRenderer): void;
    dispose(): void;
}

/** The flyby: it only needs the screen's aspect ratio. */
export interface BackgroundLayer extends Subject {
    update(dt: number, aspect: number): void;
    /** Moves nothing but the camera from now on. */
    standStill(): void;
    dispose(): void;
}

export class Stage {
    readonly renderer: THREE.WebGLRenderer;
    background: BackgroundLayer | null = null;
    foreground: Layer | null = null;
    /** Off while a screen covers the menu and only the level should show through it. */
    showForeground = true;
    /** While the next level is fetched and built, which takes time from drawing. */
    loading = false;
    /** Called once per frame after drawing, e.g. to place labels over 3D items. */
    onFrame: ((viewport: Viewport) => void) | null = null;

    private frame = 0;
    private last = 0;
    private readonly canvas: HTMLCanvasElement;
    private readonly observer: ResizeObserver;
    private viewport: Viewport = { width: 1, height: 1, aspect: 1 };
    private readonly sharpness: Sharpness;
    /** What the level is drawn through, where the device can afford it. */
    private lens: Lens | null = null;
    /** Seconds spent drawing too slowly at the lowest sharpness. */
    private crawling = 0;
    /** Drawing a level that lives is too much for this device. */
    private weak = false;
    private kept = '';

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            powerPreference: 'high-performance',
            stencil: false,
        });
        this.renderer.autoClear = false;
        this.renderer.setClearColor(0x050608, 1);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        // A backdrop doesn't need every pixel of a phone's dense screen.
        this.sharpness = new Sharpness(Math.min(window.devicePixelRatio, 1.5), kept());
        this.renderer.setPixelRatio(this.sharpness.ratio);
        this.observer = new ResizeObserver(() => this.resize());
        this.observer.observe(canvas);
        this.resize();
    }

    private resize(): void {
        const width = Math.max(1, this.canvas.clientWidth);
        const height = Math.max(1, this.canvas.clientHeight);
        this.renderer.setSize(width, height, false);
        this.viewport = { width, height, aspect: width / height };
    }

    start(): void {
        if (this.frame !== 0) return;
        this.last = performance.now();
        const tick = (now: number) => {
            this.frame = requestAnimationFrame(tick);
            const elapsed = (now - this.last) / 1000;
            const dt = Math.min(elapsed, 0.1);
            this.last = now;
            if (this.loading) this.sharpness.loading();
            if (this.sharpness.frame(elapsed)) {
                this.renderer.setPixelRatio(this.sharpness.ratio);
                this.resize();
            }
            this.keep();
            this.mind(elapsed);
            this.draw(dt);
        };
        this.frame = requestAnimationFrame(tick);
    }

    stop(): void {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
    }

    /** Kept as it changes, not to begin the next time with what is too much. */
    private keep(): void {
        const now = JSON.stringify(this.sharpness.kept);
        if (now === this.kept) return;
        this.kept = now;
        try {
            localStorage.setItem(KEPT, now);
        } catch {
            // Found out again next time.
        }
    }

    /**
     * Under 28 a second at the lowest sharpness: the water and weather have to
     * go. (A phone that saves power draws an even 30, and may keep them.)
     */
    private mind(elapsed: number): void {
        if (elapsed > 0.5) return; // the tab was in the background
        const crawls = this.sharpness.ratio < LOWEST + 0.05 && elapsed > SLOWEST_PACE;
        this.crawling = Math.max(0, this.crawling + (crawls ? elapsed : -elapsed));
        if (this.crawling > 3 && !this.weak) {
            this.weak = true;
            this.background?.standStill();
        }
    }

    private draw(dt: number): void {
        const renderer = this.renderer;
        renderer.clear(true, true, false);
        if (this.background !== null) {
            this.background.update(dt, this.viewport.aspect);
            this.look(this.background, dt);
            renderer.clearDepth();
        }
        if (this.foreground !== null && this.showForeground) {
            this.foreground.update(dt, this.viewport);
            this.foreground.render(renderer);
        }
        this.onFrame?.(this.viewport);
    }

    /** Draws the level through the lens, or as it is while there is none. */
    private look(level: BackgroundLayer, dt: number): void {
        if (this.sharpness.lens) this.lens ??= new Lens();
        if (this.lens?.ease(dt, this.sharpness.lens)) {
            this.lens.draw(this.renderer, level, dt);
        } else {
            level.render(this.renderer);
            if (!this.sharpness.lens) this.dropLens();
        }
    }

    private dropLens(): void {
        this.lens?.dispose();
        this.lens = null;
    }

    setBackground(layer: Stage['background']): void {
        const old = this.background;
        this.background = layer;
        this.sharpness.loading();
        if (this.weak) layer?.standStill();
        old?.dispose();
    }

    dispose(): void {
        this.stop();
        this.observer.disconnect();
        this.background?.dispose();
        this.foreground?.dispose();
        this.dropLens();
        this.renderer.dispose();
        // A menu that went for good (a game took its place) gives the graphics
        // memory back now, not whenever its canvas is collected. A canvas
        // still in the page is about to get a new stage (React's strict mode).
        if (!this.canvas.isConnected) this.renderer.forceContextLoss();
    }
}
