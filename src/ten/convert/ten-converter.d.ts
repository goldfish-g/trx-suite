// What the app uses of TombEngine's converter, ten-convert. The build puts
// it here (vite/ten-converter.ts), or a stand-in that converts nothing.

declare module 'ten-converter' {
    import type { GameTraits } from 'ten-converter/changes';

    /** A file by its path in the archive, read only when asked: games reach two gigabytes. */
    export interface GameFile {
        path: string;
        size: number;
        read(): Promise<Blob>;
        /** Its first bytes alone. Without it the converter reads the whole file for them, seconds for a large level. */
        head?(bytes: number): Promise<Blob>;
    }

    export interface PackagedFile extends GameFile {
        /** A film converted when it is read: its marks set (square) or its packets put in another container (remux), or encoded anew (transcode). */
        converted?: { action: string };
        /** A level of this older TombEngine, converted when it is read, which may find it unplayable. */
        migratedFrom?: string;
    }

    export interface ConvertedGame {
        /** Where the game is in the archive, '' for its top. */
        root: string;
        /** The game's files as its engine wants them. Reading one converts it, which may throw UnplayableGameError. */
        files: PackagedFile[];
        /** What the converter changed, for the console. */
        notes: string[];
        /** The author's readme and other documents among the files, by path, the readme first. */
        documents: string[];
        /** What to keep with the game, for gainsFrom. */
        traits: GameTraits;
        needs: GameNeeds;
    }

    /** What a game needs that not every device or page has, told from its files. */
    export interface GameNeeds {
        /** It has online play, which stays off in the browser; the game plays alone. */
        online: boolean;
        /** The bytes of its largest level once unpacked, which tell how much memory the game takes. */
        largestLevel: number;
    }

    export interface ConvertHooks {
        onStep?(label: string): void;
        /** How far a video being converted is, 0 to 1, before its file has been read. */
        onVideoProgress?(path: string, fraction: number): void;
        /** Whether the browser shows a film, at this size. One it does not show is encoded anew; without this every H.264 film is taken to be shown. */
        showsVideo?(film: Blob, width: number, height: number): Promise<boolean>;
    }

    export function convertGame(archive: GameFile[], hooks: ConvertHooks): Promise<ConvertedGame>;

    /** What a film of this size takes at most once converted, told from its first bytes. */
    export function sizeFromHead(head: Blob, size: number): Promise<number>;

    /** The converter's verdict that the game cannot play; the message says why, for the player. */
    export class UnplayableGameError extends Error {}
}

/** The part of it that runs in the page: it tries films, for which a worker has no element. */
declare module 'ten-converter/shows' {
    /** Whether the browser shows a picture of this film, at this size. One at a time. */
    export function showsVideo(film: Blob, width: number, height: number): Promise<boolean>;
}

/** The part of it that says which games a new version makes better, without the converter itself. */
declare module 'ten-converter/changes' {
    export interface GameTraits {
        levels: string[];
        shaders: boolean;
        videos: string[];
        documents: boolean;
    }

    /** Whether converting a game again would make it better. One nothing is known of counts for every change. */
    export function gainsFrom(convertedWith: string | undefined, game: GameTraits | undefined): boolean;
}

/** The games that only run in an engine their author changed, which the converter refuses. Versions of it up to 1.1.0 converted one. */
declare module 'ten-converter/own-engine' {
    /** Whether a game is one, by its Scripts/Gameflow.lua. */
    export function needsOwnEngine(gameflow: string, levels?: readonly string[]): boolean;
    /** The reason, for the player. */
    export const OWN_ENGINE: string;
}

/** The games made for a newer TombEngine than the web engine, which the converter refuses. Versions of it up to 1.2.0 converted them. */
declare module 'ten-converter/newer-engine' {
    /** Whether a game is one, by its scripts, their paths from the game's root. The TombEngine versions of its levels are undefined where nobody kept them. */
    export function needsNewerEngine(levels: readonly string[] | undefined, scripts: { path: string; text(): Promise<string> }[]): Promise<boolean>;
    /** The reason, for the player. */
    export const NEWER_ENGINE: string;
}
