// A TombEngine game's archive through its converter and into the library, a
// file at a time: a game reaches two gigabytes, which no page has in memory.
// The worker runs this (ten-worker.ts); tests run it with a stand-in for the
// converter.

import type { ConvertedGame, ConvertHooks, GameFile, PackagedFile } from 'ten-converter';
import type { TenProgress } from './protocol';

export interface TenConversion {
    archive: GameFile[];
    convertGame(archive: GameFile[], hooks: ConvertHooks): Promise<ConvertedGame>;
    /** Keeps one of the game's files; done once it is safe. */
    store(path: string, blob: Blob): Promise<void>;
    /** Waits until the next file may be converted: not while a game plays. */
    turn(): Promise<void>;
    /** Whether the browser shows a film of the game's as it was sent; one it does not show is encoded anew. */
    showsVideo(film: Blob, width: number, height: number): Promise<boolean>;
    onProgress(progress: TenProgress): void;
}

export interface TenPackage extends Pick<ConvertedGame, 'notes' | 'documents' | 'traits'> {
    sizeBytes: number;
    fileCount: number;
}

/** What a film's bytes count for in the progress when it is encoded anew, which takes far longer than another file of its size. */
const ENCODING_WORK = 10;

const workOf = ({ size, converted }: PackagedFile) => (converted?.action === 'transcode' ? size * ENCODING_WORK : size);

export async function convertInto({ archive, convertGame, store, turn, showsVideo, onProgress }: TenConversion): Promise<TenPackage> {
    let done = 0;
    let total = 0;
    const work = new Map<string, number>();
    const { files, notes, documents, traits } = await convertGame(archive, {
        showsVideo,
        onVideoProgress: (path, fraction) => onProgress({ done: done + (work.get(path) ?? 0) * Math.min(1, fraction), total }),
    });
    for (const file of files) {
        work.set(file.path, workOf(file));
        total += workOf(file);
    }

    let sizeBytes = 0;
    for (const file of files) {
        await turn();
        const blob = await file.read();
        await store(file.path, blob);
        sizeBytes += blob.size;
        // By the size it had in the archive: a converted file's is known only now.
        done += workOf(file);
        onProgress({ done, total });
    }
    return { sizeBytes, fileCount: files.length, notes, documents, traits };
}
