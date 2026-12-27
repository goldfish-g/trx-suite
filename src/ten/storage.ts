// A profile's saves and settings of a TombEngine game. They lie in a database
// of their own under saves/ and cfg/, as a TRX game's do, and the folders the
// engine uses lead there.

import { readStorage } from '../cloud/idbfs';
import { createKeeping, type SaveNews } from '../engine/keeping';
import { getProfile } from '../profiles/store';
import type { EngineFs, TombEngineModule } from './types';

/** How long after a write what was written is kept; a save writes several files. */
const KEEP_DELAY_MS = 200;
/** The access mode among a stream's flags; 0 is reading only. */
const ACCESS_MODE = 0o3;
const SAVE = /^savegame\.(\d+)$/i;

export interface TenStorage {
    /** Keeps now what is not kept yet. Resolves with whether it is on the device. */
    keepNow(): Promise<boolean>;
    /** The slot saved last, or null without a save. */
    newestSave(): string | null;
}

export interface TenStorageOptions {
    profileId: string;
    /** The database, a profile's place for the game (profiles/store.ts). */
    path: string;
    /** The game's folder, whose Save folder the engine saves into. */
    gameRoot: string;
    /** Called as the first save is there, now or later. */
    onSaved(): void;
    /** Called each time everything written so far is on the device, with or without a save among it. */
    onKept(saved: boolean): void;
    /** Drops something the app can download again, for a save there is no room for. False once nothing is left. */
    makeRoom(): Promise<boolean>;
    /** A save the player made is not on the device, or is after all. */
    onSaveNews(news: SaveNews): void;
}

export async function openTenStorage({ FS, IDBFS }: TombEngineModule, { profileId, path, gameRoot, onSaved, onKept, makeRoom, onSaveNews }: TenStorageOptions): Promise<TenStorage> {
    FS.mkdirTree(path);
    const { mount } = FS.mount(IDBFS, {}, path);
    await readStorage(IDBFS, mount);
    const saves = `${path}/saves`;
    FS.mkdirTree(saves);
    FS.mkdirTree(`${path}/cfg`);
    FS.mkdirTree(gameRoot);
    FS.symlink(saves, `${gameRoot}/Save`);
    // Where SDL has programs keep their settings.
    FS.symlink(`${path}/cfg`, '/libsdl');

    const newestSave = () => {
        const time = (name: string) => FS.stat(`${saves}/${name}`).mtime.getTime();
        const newest = FS.readdir(saves)
            .filter((name) => SAVE.test(name))
            .sort((a, b) => time(b) - time(a))[0];
        return newest === undefined ? null : SAVE.exec(newest)![1]!;
    };
    let told = false;
    const tellSaved = () => {
        if (told || newestSave() === null) return;
        told = true;
        onSaved();
    };
    tellSaved();

    const keeping = createKeeping({
        idbfs: () => IDBFS,
        mounts: () => [mount],
        profileThere: async () => (await getProfile(profileId)) !== undefined,
        makeRoom,
        onWritten: (saved) => {
            tellSaved();
            onKept(saved);
        },
        onSaveNews,
    });
    keeping.noteRead(mount);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const keepNow = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        return keeping.flush();
    };
    onWritten(FS, path, (file) => {
        // The engine writes others by itself, beside the saves the player makes.
        if (file !== undefined && SAVE.test(file.slice(file.lastIndexOf('/') + 1))) keeping.noteWritten();
        timer ??= setTimeout(() => void keepNow(), KEEP_DELAY_MS);
    });
    return { keepNow, newestSave };
}

/** Calls written after a file under path was written, with where it is, or after one was removed. */
function onWritten(FS: EngineFs, path: string, written: (file?: string) => void): void {
    const { close, unlink, rename } = FS;
    FS.close = (stream) => {
        const file = (stream.flags & ACCESS_MODE) !== 0 ? FS.getPath(stream.node) : '';
        close.call(FS, stream);
        if (file.startsWith(`${path}/`)) written(file);
    };
    FS.unlink = (file) => {
        unlink.call(FS, file);
        written();
    };
    FS.rename = (from, to) => {
        rename.call(FS, from, to);
        written(to);
    };
}
