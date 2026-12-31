// What the page and the worker that converts TombEngine games tell each other.

import type { TenPackage } from './run';

/** In bytes of the archive, of which a film's count for more (run.ts). */
export interface TenProgress {
    done: number;
    total: number;
}

export type TenRequest =
    /** Converts an archive, or files picked one by one, and keeps the game's files under `place`. */
    | { kind: 'convert'; archive: Blob | { path: string; blob: Blob }[]; place: string }
    /** Answers `next`. */
    | { kind: 'go' }
    /** Answers `try`. */
    | { kind: 'tried'; shown: boolean };

/** Why a conversion failed: the message of `unplayable` and `archive` is for the player, the others' for the console. */
export type TenFailure = 'unplayable' | 'archive' | 'damaged' | 'space' | 'other';

export type TenReply =
    | ({ kind: 'progress' } & TenProgress)
    /** Another file is about to be converted; waits for `go`. */
    | { kind: 'next' }
    /** Asks whether the browser shows this film, at this size; waits for `tried`. */
    | { kind: 'try'; film: Blob; width: number; height: number }
    | ({ kind: 'done' } & TenPackage)
    | { kind: 'failed'; why: TenFailure; message: string };
