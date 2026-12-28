// The shell's answers to what the engine asks of the page.

import type { Idbfs, Mount } from '../cloud/idbfs';
import { getProfile, profileStoragePath } from '../profiles/store';
import { createKeeping, type SaveNews } from './keeping';
import type { TrxAdapters, TrxEngine } from './types';

export interface AdapterHooks {
    profileId: string;
    getEngine(): TrxEngine;
    /** The engine waits for the player; the page asks them to start. */
    onGateOpen(pass: () => void): void;
    /** The profile now keeps saves for this mod. */
    onStorageMod(mod: string): void;
    /** The engine is about to play this mod, and reads its files next. */
    prepareMod(mod: string): Promise<void>;
    /** The engine reads this mod's saves next: the moment to bring in the cloud's. */
    beforeLoad?(mod: string): Promise<void>;
    /** The storage at this path is read in, and the game reads its settings from it next. */
    storageRead?(path: string): void;
    /** What the game saved is in the browser's storage now. */
    onFlushed?(): void;
    /** Drops something the app can download again, for a save there is no room for. False once nothing is left. */
    makeRoom?(): Promise<boolean>;
    /** A save the player made is not on the device, or is after all. */
    onSaveNews?(news: SaveNews): void;
}

export interface SessionAdapters {
    adapters: TrxAdapters;
    /** Writes what is pending to persistent storage now. Resolves with whether it is there. */
    flushNow(): Promise<boolean>;
    /** The mods whose storage the engine has read in. */
    loadedMods(): string[];
}

/** A profile's storage for one mod: a directory backed by a database of its own. */
interface Storage {
    path: string;
    /** The mounted file system, as IDBFS knows it. */
    mount: Mount;
    /** Whether the database's files have been read in yet. */
    loaded: boolean;
}

/**
 * Brings a storage's files into the engine. Each is brought in on its own, and
 * before it is ever written out, which makes the database match the directory:
 * FS.syncfs, which does every mount at once, would wipe one mounted but not read.
 */
function readStorage(idbfs: Idbfs, mount: Mount): Promise<void> {
    return new Promise((resolve, reject) => idbfs.syncfs(mount, true, (error) => (error ? reject(error) : resolve())));
}

function parentOf(path: string): string {
    return path.slice(0, path.lastIndexOf('/')) || '/';
}

export function createAdapters(hooks: AdapterHooks): SessionAdapters {
    const storages = new Map<string, Storage>();
    const idbfs = () => hooks.getEngine().idbfs as Idbfs;
    const loaded = () => [...storages.values()].filter((storage) => storage.loaded);
    const keeping = createKeeping({
        idbfs,
        mounts: () => loaded().map((storage) => storage.mount),
        profileThere: async () => (await getProfile(hooks.profileId)) !== undefined,
        makeRoom: hooks.makeRoom ?? (async () => false),
        onWritten: () => hooks.onFlushed?.(),
        onSaveNews: (news) => hooks.onSaveNews?.(news),
    });
    const flushNow = async () => loaded().length === 0 || keeping.flush();

    const adapters: TrxAdapters = {
        startGate: () => new Promise((resolve) => hooks.onGateOpen(resolve)),

        // The engine keeps a mod's saves under /persist/<mod>. Each profile
        // gets storage of its own for it, which that path then points to.
        mountPersistence: async (mountPath) => {
            const engine = hooks.getEngine();
            const mod = mountPath.slice(mountPath.lastIndexOf('/') + 1);
            const path = profileStoragePath(hooks.profileId, mod);
            if (!storages.has(path)) {
                engine.fs.mkdirTree(path);
                const root = engine.fs.mount(engine.idbfs, {}, path);
                storages.set(path, { path, mount: root.mount as Mount, loaded: false });
            }
            engine.fs.mkdirTree(parentOf(mountPath));
            if (!engine.fs.analyzePath(mountPath).exists) {
                engine.fs.symlink(path, mountPath);
            }
            hooks.onStorageMod(mod);
            await hooks.prepareMod(mod);
            await hooks.beforeLoad?.(mod);
        },

        syncPersistenceIn: async () => {
            const engine = hooks.getEngine();
            // What the game wrote to storages already read in goes out first.
            await flushNow();
            for (const storage of storages.values()) {
                if (storage.loaded) continue;
                await readStorage(idbfs(), storage.mount);
                storage.loaded = true;
                keeping.noteRead(storage.mount);
                // Reading in replaces what the directory holds, so the
                // directories the engine writes into come after it.
                engine.fs.mkdirTree(`${storage.path}/saves`);
                engine.fs.mkdirTree(`${storage.path}/cfg`);
                hooks.storageRead?.(storage.path);
            }
        },

        flushPersistence: () => {
            keeping.noteWritten();
            void flushNow();
        },
    };
    const loadedMods = () => loaded().map((storage) => storage.path.slice(storage.path.lastIndexOf('/') + 1));
    return { adapters, flushNow, loadedMods };
}
