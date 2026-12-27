import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CloudSavesBase } from '../cloud/types';
import type { GameDataFile, GameDataRecord, LevelInfoRecord } from '../gamedata/types';
import type { ProfileRecord } from '../profiles/types';
import type { PartialDownload, PartialDownloadPart, StoredFile } from './download';
import { isChromium, noteStorageHurt, storageMendedAtLast } from './mend';
import { prepareRoomFile } from './reserve';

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

let dbPromise: Promise<IDBPDatabase<ShellDb>> | null = null;

export function getDb(): Promise<IDBPDatabase<ShellDb>> {
    dbPromise ??= openLibrary().catch((error: unknown) => {
        // The next use tries again.
        dbPromise = null;
        throw error;
    });
    return dbPromise;
}

async function openLibrary(): Promise<IDBPDatabase<ShellDb>> {
    await storageMendedAtLast();
    try {
        return await openStores();
    } catch (error) {
        // How Chromium puts it when the files behind a database are out of reach, or there is no room to open them.
        if (!(error instanceof DOMException && (error.name === 'UnknownError' || error.name === 'QuotaExceededError'))) throw error;
        noteStorageHurt();
        await storageMendedAtLast();
        return openStores();
    }
}

async function openStores(): Promise<IDBPDatabase<ShellDb>> {
    const db = await openDB<ShellDb>('trx-shell-library', 4, {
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
            void dbPromise?.then((db) => db.close());
            dbPromise = null;
        },
        // Safari drops the connection while the app is in the background,
        // Chromium when the device is full. The next use opens a new one.
        terminated() {
            dbPromise = null;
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
