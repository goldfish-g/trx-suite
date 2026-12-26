// A profile's saves and settings of a TombEngine game. They lie in a database
// of their own under saves/ and cfg/, as a TRX game's do, and the folders the
// engine uses lead there.

import type { EngineFs, TombEngineModule } from './types';

/** How long after a write what was written is kept; a save writes several files. */
const KEEP_DELAY_MS = 200;
/** The access mode among a stream's flags; 0 is reading only. */
const ACCESS_MODE = 0o3;
const SAVE = /^savegame\.(\d+)$/i;

export interface TenStorage {
    /** Keeps now what is not kept yet. */
    keepNow(): Promise<void>;
    /** The slot saved last, or null without a save. */
    newestSave(): string | null;
}

export interface TenStorageOptions {
    /** The database, a profile's place for the game (profiles/store.ts). */
    path: string;
    /** The game's folder, whose Save folder the engine saves into. */
    gameRoot: string;
    /** Called as the first save is there, now or later. */
    onSaved(): void;
}

export async function openTenStorage({ FS, IDBFS }: TombEngineModule, { path, gameRoot, onSaved }: TenStorageOptions): Promise<TenStorage> {
    const sync = (fromStorage: boolean) =>
        new Promise<void>((resolve, reject) => FS.syncfs(fromStorage, (error) => (error ? reject(error instanceof Error ? error : new Error(String(error))) : resolve())));
    FS.mkdirTree(path);
    FS.mount(IDBFS, {}, path);
    await sync(true);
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

    let timer: ReturnType<typeof setTimeout> | null = null;
    let keeping: Promise<void> = Promise.resolve();
    const keepNow = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        keeping = keeping
            .then(() => sync(false))
            .then(tellSaved)
            .catch((error: unknown) => console.error('[storage] saving failed:', error));
        return keeping;
    };
    onWritten(FS, path, () => {
        timer ??= setTimeout(() => void keepNow(), KEEP_DELAY_MS);
    });
    return { keepNow, newestSave };
}

/** Calls written after a file under path was written, removed or renamed. */
function onWritten(FS: EngineFs, path: string, written: () => void): void {
    const { close, unlink, rename } = FS;
    FS.close = (stream) => {
        const theirs = (stream.flags & ACCESS_MODE) !== 0 && FS.getPath(stream.node).startsWith(`${path}/`);
        close.call(FS, stream);
        if (theirs) written();
    };
    FS.unlink = (file) => {
        unlink.call(FS, file);
        written();
    };
    FS.rename = (from, to) => {
        rename.call(FS, from, to);
        written();
    };
}
