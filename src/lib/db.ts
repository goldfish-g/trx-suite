import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CloudSavesBase } from '../cloud/types';
import type { GameDataFile, GameDataRecord, LevelInfoRecord } from '../gamedata/types';
import type { ProfileRecord } from '../profiles/types';
import type { PartialDownload, PartialDownloadPart, StoredFile } from './download';
import { isChromium, noteStorageHurt, storageMendedAtLast } from './mend';
import { prepareRoomFile } from './reserve';
import { isTenKey, TEN_ID } from './tenKeys';

interface ShellDb extends DBSchema {
    profiles: {
        key: string;
        value: ProfileRecord;
    };
    gamedata: {
        key: string;
        value: GameDataRecord;
    };
    files: {
        key: [string, string];
        value: GameDataFile;
        indexes: { byGamedata: string };
    };
    partials: {
        key: string;
        value: PartialDownload;
    };
    partialParts: {
        key: [string, number];
        value: PartialDownloadPart;
    };
    /** What TRCustoms says about the custom levels in the library, by game data. */
    levelinfo: {
        key: string;
        value: LevelInfoRecord;
    };
    /** What a profile's saves were when this device and the cloud last agreed, by profile and game. */
    cloudsaves: {
        key: string;
        value: CloudSavesBase;
    };
    /** Files the app keeps by version, such as engine builds, by `<address>?v=<version>`. */
    stored: {
        key: string;
        value: StoredFile;
        indexes: { byUrl: string };
    };
}

type Library = Promise<IDBPDatabase<ShellDb>>;
const opened = new Map<string, Library>();

/**
 * Opens the library. A page cannot open one of a later version, so going back
 * to an earlier version of the app only works while its number stays.
 */
export function getDb(): Library {
    return open('trx-shell-library', 4);
}

/**
 * Opens the library of TombEngine's games: the same stores, apart from TRX's,
 * where a version of the app from before them never looks. Such a version
 * would take one for a custom level of TRX's, and stop syncing over it.
 */
export function getTenDb(): Library {
    return open('trx-suite-ten', 4);
}

/**
 * The library that holds what is kept under a game's or a profile's id, under
 * a key made from one, or under the address of an engine's file.
 */
export function dbOf(key: string): Library {
    return isTenKey(key) ? getTenDb() : getDb();
}

function open(name: string, version: number): Library {
    const existing = opened.get(name);
    if (existing !== undefined) return existing;
    const library = openLibrary(name, version).catch((error: unknown) => {
        // The next use tries again.
        opened.delete(name);
        throw error;
    });
    opened.set(name, library);
    return library;
}

async function openLibrary(name: string, version: number): Library {
    await storageMendedAtLast();
    try {
        return await openStores(name, version);
    } catch (error) {
        // How Chromium puts it when the files behind a database are out of reach, or there is no room to open them.
        if (!(error instanceof DOMException && (error.name === 'UnknownError' || error.name === 'QuotaExceededError'))) throw error;
        noteStorageHurt();
        await storageMendedAtLast();
        return openStores(name, version);
    }
}

async function openStores(name: string, version: number): Library {
    const db = await openDB<ShellDb>(name, version, {
        upgrade(db, oldVersion) {
            if (oldVersion < 1) {
                db.createObjectStore('profiles', { keyPath: 'id' });
                db.createObjectStore('gamedata', { keyPath: 'id' });
                const files = db.createObjectStore('files', {
                    keyPath: ['gamedataId', 'path'],
                });
                files.createIndex('byGamedata', 'gamedataId');
                db.createObjectStore('partials', { keyPath: 'key' });
                db.createObjectStore('partialParts', { keyPath: ['key', 'index'] });
            }
            if (oldVersion < 2) {
                db.createObjectStore('levelinfo', { keyPath: 'gamedataId' });
            }
            if (oldVersion < 3) {
                db.createObjectStore('cloudsaves', { keyPath: 'key' });
            }
            if (oldVersion < 4) {
                db.createObjectStore('stored', { keyPath: 'key' }).createIndex('byUrl', 'url');
            }
        },
        // A page still on the old version would block the upgrade in another.
        blocking() {
            const library = opened.get(name);
            opened.delete(name);
            void library?.then((db) => db.close());
        },
        // Safari drops the connection while the app is in the background,
        // Chromium when the device is full. The next use opens a new one.
        terminated() {
            opened.delete(name);
            noteStorageHurt();
        },
    });
    // After a change refused for want of room, Firefox lets the next one only
    // delete, and throws at anything else. An empty one takes its place,
    // before whoever waits for the refused one goes on.
    db.addEventListener(
        'abort',
        (event) => {
            if ((event.target as IDBTransaction).error?.name === 'QuotaExceededError') db.transaction('stored', 'readwrite');
        },
        { capture: true },
    );
    if (isChromium()) void prepareRoomFile();
    return db;
}

export function newId(): string {
    return crypto.randomUUID();
}

/** An id for a TombEngine game, or for a profile that plays one, which tells where it is kept (dbOf). */
export function newTenId(): string {
    return TEN_ID + newId();
}
