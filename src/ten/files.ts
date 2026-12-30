// A TombEngine game's files as the engine gets them: scripts, textures and
// pictures before it starts, levels and music when it asks for each, as a
// game has gigabytes of them, and videos as addresses the browser plays. A
// level or a long piece of music is read in parts, so it never takes its hundreds of
// megabytes at once.

import { DamagedGameDataError, readGameDataFile } from '../gamedata/store';
import type { GameDataFile } from '../gamedata/types';
import type { EngineFs } from './types';

const VIDEO = /\.(mp4|mkv|mov|avi|wmv|webm)$/i;
/** What the engine can read in parts, where that saves enough: levels and long pieces of music. */
const IN_PARTS = /\.(ten|wav|ogg)$/i;
const PARTS_FROM = 16 * 2 ** 20;
const ON_DEMAND = /\.(ten|trc|wav|ogg|mp3|flac|wma|m4a|aiff?)$/i;

const SAVES = /^save[\\/]/i;

/** Paths as Windows takes them, which games are made on: either slash, any case. */
const plain = (path: string) => path.replace(/[\\/]+/g, '/').toLowerCase();

const READ_SIZE = 2 ** 20;
const spareBuffers: ArrayBuffer[] = [];

/**
 * Reads a file into place through one small buffer that is used again and
 * again. Browsers clear up what arrayBuffer() gives late: while a level
 * loads, that is a hundred megabytes and more. Safari has no such stream.
 */
async function readInto(blob: Blob, output: Uint8Array): Promise<number> {
    let reader: ReadableStreamBYOBReader;
    try {
        reader = blob.stream().getReader({ mode: 'byob' });
    } catch {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.length === output.length) output.set(bytes);
        return bytes.length;
    }
    let buffer = spareBuffers.pop() ?? new ArrayBuffer(READ_SIZE);
    let count = 0;
    for (;;) {
        const { value, done } = await reader.read(new Uint8Array(buffer));
        if (value === undefined) return count;
        buffer = value.buffer;
        if (done) break;
        if (count + value.length <= output.length) output.set(value, count);
        count += value.length;
    }
    spareBuffers.push(buffer);
    return count;
}

export class TenGameFiles {
    private readonly byPath = new Map<string, GameDataFile>();
    private readonly videoUrls = new Map<GameDataFile, string>();
    private readonly loading = new Map<GameDataFile, Promise<void>>();
    private readonly fs: () => EngineFs;
    private readonly root: string;
    private readonly files: readonly GameDataFile[];
    private readonly onFailed: (error: unknown) => void;

    /** onFailed is told of a file the engine asked for that could not be read. */
    constructor(fs: () => EngineFs, root: string, files: readonly GameDataFile[], onFailed: (error: unknown) => void) {
        this.fs = fs;
        this.root = root;
        this.files = files;
        this.onFailed = onFailed;
        for (const file of files) this.byPath.set(plain(`${root}/${file.path}`), file);
    }

    /** Puts in place what the engine starts with, and an empty file for each it gets later. */
    async placeStart(signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<void> {
        const start = this.files.filter((file) => !VIDEO.test(file.path) && !ON_DEMAND.test(file.path));
        const total = start.reduce((sum, file) => sum + file.blob.size, 0);
        let done = 0;
        for (const file of this.files) if (ON_DEMAND.test(file.path)) this.write(file, new Uint8Array(0));
        onProgress(done, total);
        for (const file of start) {
            // Saves the author left in the archive are there to begin with; the player's own come first.
            if (SAVES.test(file.path) && this.exists(file)) continue;
            const bytes = await readGameDataFile(file);
            signal.throwIfAborted();
            this.write(file, bytes);
            done += bytes.byteLength;
            onProgress(done, total);
        }
    }

    /** Puts a level or a piece of music in place, which the engine waits for. */
    readonly fetch = (path: string): Promise<boolean> | boolean => {
        const file = this.onDemand(path);
        if (file === undefined) return true;
        let loading = this.loading.get(file);
        if (loading === undefined) {
            loading = readGameDataFile(file).then((bytes) => this.write(file, bytes));
            this.loading.set(file, loading);
        }
        return loading.then(
            () => true,
            (error: unknown) => {
                this.loading.delete(file);
                this.onFailed(error);
                return false;
            },
        );
    };

    /** Empties it again once the engine has read it. */
    readonly release = (path: string): void => {
        const file = this.onDemand(path);
        const loading = file && this.loading.get(file);
        if (file === undefined || loading === undefined) return;
        this.loading.delete(file);
        void loading.then(
            // Asked for again meanwhile, it stays.
            () => this.loading.has(file) || this.write(file, new Uint8Array(0)),
            () => {},
        );
    };

    /** How large a file is that the engine may read in parts; -1 when it has to be fetched whole. */
    readonly sizeInParts = async (path: string): Promise<number> => {
        const file = this.onDemand(path);
        if (file === undefined || !IN_PARTS.test(file.path) || file.blob.size < PARTS_FROM) return -1;
        const { size } = file.blob;
        try {
            // Safari once gave back more than was asked of a stored file (see gamedata/store.ts).
            const ends = await Promise.all([file.blob.slice(0, 16).arrayBuffer(), file.blob.slice(Math.max(size - 16, 0)).arrayBuffer()]);
            return ends.every((end) => end.byteLength === Math.min(size, 16)) ? size : -1;
        } catch {
            return -1;
        }
    };

    /** Fills a piece of the engine's memory with the bytes of such a file from there on, which the engine waits for. */
    readonly readPart = async (path: string, from: number, output: Uint8Array): Promise<boolean> => {
        const file = this.onDemand(path);
        if (file === undefined) return false;
        try {
            const read = await readInto(file.blob.slice(from, from + output.length), output);
            if (read !== output.length) throw new DamagedGameDataError(file, read);
            return true;
        } catch (error) {
            this.onFailed(error);
            return false;
        }
    };

    readonly videoUrl = (path: string): string | null => {
        const file = this.byPath.get(plain(path));
        if (file === undefined || !VIDEO.test(file.path)) return null;
        let url = this.videoUrls.get(file);
        if (url === undefined) {
            url = URL.createObjectURL(file.blob.slice(0, file.blob.size, 'video/mp4'));
            this.videoUrls.set(file, url);
        }
        return url;
    };

    private exists(file: GameDataFile): boolean {
        try {
            this.fs().stat(`${this.root}/${file.path}`);
            return true;
        } catch {
            return false;
        }
    }

    private onDemand(path: string): GameDataFile | undefined {
        const file = this.byPath.get(plain(path));
        return file !== undefined && ON_DEMAND.test(file.path) ? file : undefined;
    }

    private write(file: GameDataFile, bytes: Uint8Array): void {
        const path = `${this.root}/${file.path}`;
        this.fs().mkdirTree(path.slice(0, path.lastIndexOf('/')));
        // canOwn: the file system takes the bytes as they are, not a copy of up to 300 MB.
        this.fs().writeFile(path, bytes, { canOwn: true });
    }
}
