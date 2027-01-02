import type { CustomLevelDetails, CustomLevelFile } from '../../shared/api.ts';
import type { EngineNumber } from '../games/catalog';
import type { GameTraits } from 'ten-converter/changes';

/** Where a set of game data came from. */
export type GameDataSource =
    /** An archive the server lists in its catalog. */
    | { kind: 'server'; entryId: string; url: string }
    /** Files the player picked on their device. */
    | { kind: 'upload'; name: string }
    /** An archive at an address the player gave. */
    | { kind: 'link'; url: string }
    /** A custom level from TRCustoms: one version of its archive, through this app's server. */
    | { kind: 'trcustoms'; levelId: number; fileId: number; version: number; url: string };

/**
 * How the files map to the engine's directories. A game sorts its files by
 * kind into levels/, music/, fmv/ and so on. A custom level keeps the tree
 * around its gameflow.json5 as it is. Level files without a gameflow go into
 * levels/, for the engine to play one of them on its own.
 */
export type GameDataLayout = 'game' | 'custom' | 'level';

export type GameDataStatus = 'importing' | 'ready' | 'failed';

/** A file of an original game, by its kind and name there, and its path in the engine's root, a track's without its extension. */
export interface LackingFile {
    game: string;
    kind: 'music' | 'fmv';
    name: string;
    path: string;
}

/** What the library keeps of every game. */
interface GameDataCommon {
    id: string;
    name: string;
    mod: string;
    source: GameDataSource;
    status: GameDataStatus;
    /** Why the import failed, for a failed record. */
    error?: string;
    sizeBytes: number;
    fileCount: number;
    /** Which converter made the files, set when a conversion succeeds: CONVERTER_VERSION, or TEN_CONVERTER_VERSION for a TombEngine game. */
    convertedWith?: string;
    /**
     * While the files of a record that played are fetched again: where they
     * came from before, to go back to if that fails while they are still
     * there. filesGone is set once they start making way for the new ones.
     */
    replacing?: { source: GameDataSource; sizeBytes: number; filesGone?: boolean };
    /** Why fetching the files again failed; the files from before stayed. */
    reimportError?: string;
    createdAt: string;
}

/** A game or level TRX plays. */
export interface TrxGameData extends GameDataCommon {
    engineKind?: 'trx';
    engine: EngineNumber;
    layout: GameDataLayout;
    /** For the level layout, the level the engine starts, such as games/x/levels/a.tr2. */
    startLevel?: string;
    /**
     * Whether the TRX Level Converter turns the files into a package of the
     * current TRX first: custom levels made for the original games or an
     * older engine, and TRCustoms downloads, which may be either.
     */
    convert?: boolean;
    /** The official game a custom level builds on, from its gameflow's "extends". */
    extendsMod?: string;
    /**
     * Music and films of the original game (tr1, tr2 or tr3) the level uses
     * and came in without, as the server did not give them. It plays without
     * them until they are here.
     */
    lacks?: LackingFile[];
}

/** A game made with TombEngine, whose files lie as its converter laid them out. */
export interface TenGameData extends GameDataCommon {
    engineKind: 'ten';
    engine?: undefined;
    layout: 'ten';
    /** While it is brought in: what its files will take at most, where the server told. Then sizeBytes is what they take. */
    installedBytes?: number;
    /**
     * What its files are kept under (GameDataFile.gamedataId). A new
     * conversion is written beside the one that plays and takes its place
     * once it is whole, so there are two places by turns (gamedata/ten.ts).
     */
    filesIn?: string;
    /** The author's readme and other documents among its files, by path, the readme first. */
    documents?: string[];
    /** What its converter found in it, which tells whether a newer one makes it better. */
    traits?: GameTraits;
}

export type GameDataRecord = TrxGameData | TenGameData;

/**
 * What TRCustoms says about a level in the library, kept with it so the
 * library shows it offline: the details as they were when it was added, and
 * its cover.
 */
export interface LevelInfoRecord {
    gamedataId: string;
    details: CustomLevelDetails;
    cover: Blob | null;
    /** A newer file its author released since, as TRCustoms was last seen with (custom/update.ts). */
    update?: CustomLevelFile;
}

/** One file of a set of game data, at the path the engine reads it from. */
export interface GameDataFile {
    gamedataId: string;
    /** Relative to the engine's root, such as games/tr2/levels/wall.tr2. */
    path: string;
    blob: Blob;
}

/** An archive the server offers, as its catalog lists it. */
export interface ServerGameData {
    id: string;
    mod: string;
    engine: EngineNumber;
    name: string;
    url: string;
    sizeBytes: number;
}
