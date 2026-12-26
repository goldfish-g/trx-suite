// A TombEngine game's archive through its converter and into the library, a
// file at a time: a game reaches two gigabytes, which no page has in memory.
// The worker runs this (ten-worker.ts); tests run it with a stand-in for the
// converter.

import type { ConvertedGame, ConvertHooks, GameFile } from 'ten-converter';
import type { TenProgress } from './protocol';

export interface TenConversion {
    archive: GameFile[];
    convertGame(archive: GameFile[], hooks: ConvertHooks): Promise<ConvertedGame>;
    /** Keeps one of the game's files; done once it is safe. */
    store(path: string, blob: Blob): Promise<void>;
    /** Waits until the next file may be converted: not while a game plays. */
    turn(): Promise<void>;
    onProgress(progress: TenProgress): void;
}

export interface TenPackage {
    sizeBytes: number;
    fileCount: number;
    notes: string[];
}

export async function convertInto({ archive, convertGame, store, turn, onProgress }: TenConversion): Promise<TenPackage> {
    let done = 0;
    let total = 0;
    const sizes = new Map<string, number>();
    const { files, notes } = await convertGame(archive, {
        // A video takes minutes, the other files of its size a moment.
        onVideoProgress: (path, fraction) => onProgress({ done: done + (sizes.get(path) ?? 0) * Math.min(1, fraction), total }),
    });
    for (const file of files) sizes.set(file.path, file.size);
    total = files.reduce((sum, file) => sum + file.size, 0);

    let sizeBytes = 0;
    for (const file of files) {
        await turn();
        const blob = await file.read();
        await store(file.path, blob);
        sizeBytes += blob.size;
        // By the size it had in the archive: a converted file's is known only now.
        done += file.size;
        onProgress({ done, total });
    }
    return { sizeBytes, fileCount: files.length, notes };
}
