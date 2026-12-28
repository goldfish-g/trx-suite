// The one WebGL canvas behind the menus. It draws the level flyby first and
// the ring of games over it, sharing a renderer so phones keep a single
// GPU context.

import * as THREE from 'three';
import { Sharpness } from './sharpness';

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
export interface BackgroundLayer {
    update(dt: number, aspect: number): void;
    render(renderer: THREE.WebGLRenderer): void;
    dispose(): void;
}

export class Stage {
    readonly renderer: THREE.WebGLRenderer;
    background: BackgroundLayer | null = null;
    foreground: Layer | null = null;
    /** Off while a screen covers the menu and only the level should show through it. */
    showForeground = true;
    /** Called once per frame after drawing, e.g. to place labels over 3D items. */
    onFrame: ((viewport: Viewport) => void) | null = null;

    private frame = 0;
    private last = 0;
    private readonly canvas: HTMLCanvasElement;
    private readonly observer: ResizeObserver;
    private viewport: Viewport = { width: 1, height: 1, aspect: 1 };
    private readonly sharpness: Sharpness;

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
        this.sharpness = new Sharpness(Math.min(window.devicePixelRatio, 1.5));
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
            if (this.sharpness.frame(elapsed)) {
                this.renderer.setPixelRatio(this.sharpness.ratio);
                this.resize();
            }
            this.draw(dt);
        };
        this.frame = requestAnimationFrame(tick);
    }

    stop(): void {
        cancelAnimationFrame(this.frame);
        this.frame = 0;
    }

    private draw(dt: number): void {
        const renderer = this.renderer;
        renderer.clear(true, true, false);
        if (this.background !== null) {
            this.background.update(dt, this.viewport.aspect);
            this.background.render(renderer);
            renderer.clearDepth();
        }
        if (this.foreground !== null && this.showForeground) {
            this.foreground.update(dt, this.viewport);
            this.foreground.render(renderer);
        }
        this.onFrame?.(this.viewport);
    }

    setBackground(layer: Stage['background']): void {
        const old = this.background;
        this.background = layer;
        old?.dispose();
    }

    dispose(): void {
        this.stop();
        this.observer.disconnect();
        this.background?.dispose();
        this.foreground?.dispose();
        this.renderer.dispose();
        // A menu that went for good (a game took its place) gives the graphics
        // memory back now, not whenever its canvas is collected. A canvas
        // still in the page is about to get a new stage (React's strict mode).
        if (!this.canvas.isConnected) this.renderer.forceContextLoss();
    }
}
