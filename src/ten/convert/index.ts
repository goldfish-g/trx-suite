// Turns a TombEngine game's archive into files the engine plays, kept in the
// library as they are made, in a worker of its own (ten-worker.ts).

import { showsVideo } from 'ten-converter/shows';
import { UnplayableError } from '../../custom/convert';
import type { ArchiveEntry } from '../../lib/archive';
import { ArchiveError, DamagedArchiveError } from '../../lib/archive';
import { whenNoGame } from '../../lib/gameOpen';
import type { TenProgress, TenReply, TenRequest } from './protocol';
import type { TenPackage } from './run';

/**
 * The version of TombEngine's converter this build has, or null when it was
 * built without one: it then offers none of these games. A game converted by
 * another version may lack fixes made since.
 */
export const TEN_CONVERTER_VERSION: string | null = __TEN_CONVERTER_VERSION__;

export interface TenConvertOptions {
    /** What the files are kept under (GameDataFile.gamedataId). */
    place: string;
    signal: AbortSignal;
    onProgress(progress: TenProgress): void;
}

export type TenConverted = Omit<TenPackage, 'notes'>;

function failure({ why, message }: Extract<TenReply, { kind: 'failed' }>): Error {
    switch (why) {
        case 'unplayable':
            return new UnplayableError(message);
        case 'archive':
            return new ArchiveError(message);
        case 'damaged':
            return new DamagedArchiveError(message);
        case 'space':
            return new DOMException(message, 'QuotaExceededError');
        case 'other':
            return new Error('This game could not be converted.', { cause: message });
    }
}

export async function convertTenGame(archive: Blob | readonly ArchiveEntry[], { place, signal, onProgress }: TenConvertOptions): Promise<TenConverted> {
    const files = archive instanceof Blob ? archive : await Promise.all(archive.map(async (entry) => ({ path: entry.path, blob: await entry.read() })));
    signal.throwIfAborted();
    const worker = new Worker(new URL('./ten-worker.ts', import.meta.url), { type: 'module', name: 'ten-converter' });
    const send = (request: TenRequest) => worker.postMessage(request);
    let stop = () => {};
    try {
        return await new Promise<TenConverted>((resolve, reject) => {
            stop = () => reject(signal.reason);
            signal.addEventListener('abort', stop, { once: true });
            worker.onmessage = ({ data }: MessageEvent<TenReply>) => {
                switch (data.kind) {
                    case 'progress':
                        onProgress(data);
                        break;
                    case 'next':
                        whenNoGame(signal).then(() => send({ kind: 'go' }), reject);
                        break;
                    case 'try':
                        whenNoGame(signal)
                            .then(() => showsVideo(data.film, data.width, data.height))
                            .then((shown) => send({ kind: 'tried', shown }), reject);
                        break;
                    case 'done':
                        if (data.notes.length > 0) console.info(`[convert] ${place}:\n${data.notes.join('\n')}`);
                        resolve({ sizeBytes: data.sizeBytes, fileCount: data.fileCount, documents: data.documents, traits: data.traits });
                        break;
                    case 'failed':
                        reject(failure(data));
                }
            };
            worker.onerror = (event) => {
                event.preventDefault();
                reject(new Error('This game could not be converted.', { cause: event.message || 'the converter ran out of memory, or failed to load' }));
            };
            send({ kind: 'convert', archive: files, place });
        });
    } finally {
        signal.removeEventListener('abort', stop);
        worker.terminate();
    }
}
