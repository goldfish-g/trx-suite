// What the app uses of TombEngine in the browser: an Emscripten module (see
// TombEngine/Tools/WebGL/pre.js and Specific/Platform/Web in its source).

import type { Idbfs, Mount } from '../cloud/idbfs';

/** The part of Emscripten's file system the app uses. */
export interface EngineFs {
    mkdirTree(path: string): void;
    mount(type: unknown, options: object, path: string): { mount: Mount };
    symlink(target: string, path: string): void;
    writeFile(path: string, data: Uint8Array, options?: { canOwn?: boolean }): void;
    readdir(path: string): string[];
    stat(path: string): { mtime: Date };
    getPath(node: unknown): string;
    close(stream: { node: unknown; flags: number }): void;
    unlink(path: string): void;
    rename(from: string, to: string): void;
}

export interface TombEngineModule {
    FS: EngineFs;
    IDBFS: Idbfs;
    SDL3?: { audioContext?: AudioContext };
    callMain(args: string[]): void;
    /** Frames drawn since it started. */
    _TENWebGetFrameCount(): number;
    /** Figures about the drawing; 24 is the share of the screen's size the 3D scene is drawn at now. */
    _TENWebGetFrameStat(stat: number): number;
    /** 1 when the browser refused it memory since the last level began to load. Engines before 2.0.2-78 have no word of it. */
    _TENWebWasMemoryRefused?(): number;
}

export interface TombEngineOptions {
    canvas: HTMLCanvasElement;
    locateFile(name: string): string;
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void): void;
    getPreloadedPackage(): ArrayBuffer;
    /** Where a video plays from, or null when there is none; asked while the engine waits. */
    tenWebVideoUrl(path: string): string | null;
    /** The engine is about to read a file; false when it cannot be had. */
    tenWebFetchFile(path: string): Promise<boolean> | boolean;
    /** The engine has read it. */
    tenWebReleaseFile(path: string): void;
    /** How large a file is that the engine may read in parts, or -1 for one to fetch whole. Engines before 2.0.2-90 fetch every file whole. */
    tenWebGetFileSize(path: string): Promise<number>;
    /** Fills a piece of the engine's memory with the bytes of such a file from there on; false when they cannot be had. */
    tenWebReadFile(path: string, from: number, output: Uint8Array): Promise<boolean>;
    /** The share of the screen's size to draw the 3D scene at first, in percent; 0 for its own choice. */
    tenWebFirstSceneScale: number;
    print(text: string): void;
    printErr(text: string): void;
    onAbort(reason: unknown): void;
    onEngineError(message: string): void;
    onEngineExit(): void;
}

export type CreateTombEngine = (options: TombEngineOptions) => Promise<TombEngineModule>;
