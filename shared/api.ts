// What the server answers, shared by the server and the page.

import type { EngineNumber } from './games.ts';

/** GET /api/catalog */
export interface CatalogResponse {
    entries: CatalogEntry[];
}

/** A game the server can send. */
export interface CatalogEntry {
    /** The official game's mod, such as tr2 or tr2-gm. */
    id: string;
    mod: string;
    engine: EngineNumber;
    name: string;
    /** Where to download the archive. Answers Range requests. */
    url: string;
    sizeBytes: number;
    access: 'free' | 'owned';
    /** Whether this player may download it now. */
    unlocked: boolean;
}

export type Provider = 'steam';

/** A store account the player signed in with. */
export interface LinkedAccount {
    provider: Provider;
    /** The store's id for the account. */
    id: string;
    /** The name the store shows for the account. */
    name: string;
    avatarUrl?: string;
    /** When the server last asked the store what the account owns. */
    checkedAt: string;
    /**
     * The games the account owns that unlock something here, as store ids.
     * Empty with privateProfile set when the store would not say.
     */
    owned: number[];
    /** Steam keeps game details private unless the player makes them public. */
    privateProfile?: boolean;
}

/** GET /api/me */
export interface MeResponse {
    accounts: LinkedAccount[];
    /** The catalog ids this player may download. */
    unlocked: string[];
    /** Which sign-in methods the server offers. */
    providers: { steam: boolean; mock: boolean };
    /** Set where the server offers the games made with TombEngine. */
    tenGames?: boolean;
}

/** POST /api/auth/steam/start */
export interface SteamStartResponse {
    /** Open this page for the player to sign in on Steam. */
    url: string;
    /** Poll /api/auth/poll?state=… with it until the sign-in finishes. */
    state: string;
}

/** GET /api/auth/poll?state=… */
export type PollResponse =
    | { status: 'pending' }
    | { status: 'done'; me: MeResponse }
    | { status: 'error'; message: string };

/** POST /api/auth/mock, offered only when the server runs with AUTH_MOCK=1. */
export interface MockLoginRequest {
    provider: Provider;
    name?: string;
    owned: number[];
    privateProfile?: boolean;
}

/** Any failed /api request answers with this body. */
export interface ApiError {
    error: string;
    message: string;
}

// ------------------------------------------------------------ custom levels

/**
 * What the app lists TRCustoms' levels by: the game a level was made for,
 * which are the ones the TRX Level Converter turns into packages TRX plays,
 * or TombEngine, whose levels are games of their own.
 */
export type CustomLevelGame = 1 | 2 | 3 | 'ten';

export type CustomLevelSort = 'newest' | 'rating' | 'downloads' | 'name';

/** A level as the TRCustoms lists show it. */
export interface CustomLevelSummary {
    /** TRCustoms' id for the level. */
    id: number;
    name: string;
    /** The game it was made for, by TRCustoms' engine: TR1, TR2, TR3 or TombEngine; null for the others. */
    game: CustomLevelGame | null;
    /** TRCustoms' name for that engine, such as TR1 or TEN. */
    engineName: string;
    authors: string[];
    /** Easy, Medium, Hard or Very hard; older levels may have none. */
    difficulty: string | null;
    /** Short (<1 hour) up to Very long (6+ hours). */
    duration: string | null;
    /** The class its ratings earn it, such as Masterpiece or Mixed; position runs from negative to 5. */
    rating: { name: string; position: number } | null;
    genres: string[];
    /** The cover, through this server, as TRCustoms' images send no CORP header. */
    cover: string | null;
    releaseDate: string;
    downloads: number;
    reviews: number;
    /** The newest version of its archive; null when it has none. */
    file: CustomLevelFile | null;
    /**
     * Why that archive cannot be played, as the server's converter found when
     * a player's conversion said so (POST /api/trcustoms/levels/:id/unplayable
     * with { fileId }), or why the level is not offered; absent when nothing
     * says so. For devices that know nothing of `held`.
     */
    unplayable?: string;
    /** Set where the level is not offered, everywhere or on phones (server/held-back.json). */
    held?: HeldBack;
    /** Something to know about it before playing, such as that nobody plays it online. */
    note?: LevelRemark;
}

/** What to say about a level: a few words on its card, and a sentence on its page. */
export interface LevelRemark {
    card: string;
    page: string;
}

/** Why a level is not offered. */
export interface HeldBack extends LevelRemark {
    /** Where: on every device, or on those with neither a keyboard nor a mouse. */
    on: 'all' | 'phone';
    /** The file it is about, when it is not about every version of the level. */
    fileId?: number;
}

export interface CustomLevelFile {
    /** TRCustoms' id for this version of the archive. */
    id: number;
    version: number;
    sizeBytes: number;
    /** What a game made with TombEngine takes at most once installed, where the server has looked at it. */
    installedBytes?: number;
    /** Where to download it through this server; answers Range requests. */
    url: string;
}

/** GET /api/trcustoms/levels/:id */
export interface CustomLevelDetails extends CustomLevelSummary {
    /** TRCustoms' own markup: Markdown with [o]…[/o] style colour tags. */
    description: string;
    tags: string[];
    screenshots: string[];
    walkthroughs: number;
    lastUpdated: string;
    /** The level's page on TRCustoms. */
    pageUrl: string;
}

/**
 * POST /api/trcustoms/levels/:id/package: a level converted on the server,
 * for devices that cannot run the converter, such as handhelds. Ask again
 * until it is ready; the package is a zip of games/<mod>/… with what it
 * needs of the original game.
 */
export interface LevelPackageRequest {
    /** The level's directory; the server's name for it (custom-<name>-<id>) when absent. */
    mod?: string;
    /** The name its game flow gives it; the level's name when absent. */
    title?: string;
}

export type LevelPackageStatus =
    | { status: 'queued'; mod: string; position: number }
    | { status: 'converting'; mod: string }
    | { status: 'ready'; mod: string; url: string; sizeBytes: number; engine: number; fileId: number; version: number }
    | { status: 'unplayable'; mod: string; reason: string }
    | { status: 'failed'; mod: string; message: string };

/** GET /api/trcustoms/levels?game=1&page=1&sort=newest&search=… */
export interface CustomLevelPage {
    levels: CustomLevelSummary[];
    page: number;
    pages: number;
    total: number;
}

/** GET /flyby/manifest.json: the levels every player gets for the background. */
/** The sounds of each game's menus, for the app's menus in that game's look: name to address. */
export interface MenuSoundsManifest {
    looks: Partial<Record<'tr1' | 'tr2' | 'tr3', Record<string, string>>>;
}

export interface FlybyManifest {
    levels: FlybyLevel[];
}

export interface FlybyLevel {
    /** Where to fetch the level file. */
    url: string;
    /** The level's file name, such as house.tr2, which also tells its engine apart. */
    file: string;
    name: string;
    /** The official game it comes from. */
    mod: string;
    /** Where to fetch the main theme of that game, for the menu to play. */
    music?: string;
}

/** GET /ring/manifest.json: the game objects the server can show on the ring, by ring item. */
export interface RingManifest {
    models: Record<string, { url: string; name: string }>;
}

/** GET /ring/<item>.<version>.json: one object cut out of a level (shared/ring/extract.ts). */
export interface RingModelFile {
    name: string;
    positions: number[];
    normals: number[];
    uvs: number[];
    indices: number[];
    blendStart: number;
    /** The atlas as a PNG data URL; its first row is v = 0. */
    texture: string;
}
