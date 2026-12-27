// Where the cloud saves live: a directory per Steam account, holding an
// index (profiles, their saves' file lists, custom levels) and the save
// files themselves, named by their SHA-256. Changes to an account go one at
// a time, and the index is replaced whole, so a crash never leaves half of it.
//
// TombEngine's games have an index and files of their own, in ten/ within the
// account's directory. A server from before them never looks there, so it
// serves the rest of the account as ever and leaves theirs alone. Their saves
// are large and mostly empty, and kept gzipped, at a tenth of the size.

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { createGunzip, gzip } from 'node:zlib';
import type { CloudIndex, CloudLevel, CloudProfile, CloudSettings } from '../../shared/cloud.ts';
import type { EngineKind } from '../../shared/kinds.ts';
import { HttpError, badRequest } from './errors.ts';

export interface CloudLimits {
    /** What the saves of one account may take up, in bytes, those of every kind of game together. */
    quotaBytes: number;
    /** One save, as it is sent and kept. */
    fileBytes: number;
    /** One of TombEngine's before it is packed: it holds every level the player has been to. */
    tenFileBytes: number;
    profiles: number;
    levels: number;
    /** Files in one game's saves of a profile. */
    filesPerSaves: number;
    /** Games one profile keeps saves for. */
    savesPerProfile: number;
    /** Deletions remembered, so devices learn of them; the oldest go first. */
    removals: number;
}

export const DEFAULT_CLOUD_LIMITS: CloudLimits = {
    quotaBytes: 256 * 1024 * 1024,
    fileBytes: 16 * 1024 * 1024,
    tenFileBytes: 64 * 1024 * 1024,
    profiles: 1000,
    levels: 5000,
    filesPerSaves: 400,
    savesPerProfile: 32,
    removals: 5000,
};

/** Files no save points to are kept this long, for a device between sending a file and the list that names it. */
const UNUSED_FILE_GRACE_MS = 15 * 60 * 1000;

/** The part of the quota that TombEngine's large saves leave to TRX's small ones. */
const KEPT_FOR_TRX = 1 / 8;
/** How far files no save points to, replaced or on their way, may go beyond the quota. */
const UNUSED_ALLOWANCE = 1 / 4;

/** The index as stored. */
export interface StoredIndex {
    version: 1;
    settings: CloudSettings;
    profiles: Record<string, CloudProfile>;
    levels: Record<string, CloudLevel>;
    removedProfiles: Record<string, string>;
    removedLevels: Record<string, string>;
}

/** An account, and the kind of games it is about. */
export interface CloudAccount {
    provider: 'steam';
    id: string;
    kind: EngineKind;
}

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;

function emptyIndex(): StoredIndex {
    return { version: 1, settings: {}, profiles: {}, levels: {}, removedProfiles: {}, removedLevels: {} };
}

export function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** Keeps the newest `limit` entries of a removal list. */
function pruneRemovals(removals: Record<string, string>, limit: number): Record<string, string> {
    const entries = Object.entries(removals);
    if (entries.length <= limit) return removals;
    entries.sort((a, b) => b[1].localeCompare(a[1]));
    return Object.fromEntries(entries.slice(0, limit));
}

/** The files the saves of every profile point to, by hash, with their stored sizes. */
function usedFiles(index: StoredIndex): Map<string, number> {
    const used = new Map<string, number>();
    for (const profile of Object.values(index.profiles)) {
        for (const saves of Object.values(profile.saves)) {
            for (const file of Object.values(saves.files)) used.set(file.hash, file.size);
        }
    }
    return used;
}

/** What the saves of every profile take up. */
export function usedBytes(index: StoredIndex): number {
    let total = 0;
    for (const size of usedFiles(index).values()) total += size;
    return total;
}

function cloudFull(): HttpError {
    return new HttpError(413, 'cloud_full', 'Your cloud is full. Delete the saves of a game or level you no longer play to make room.');
}

function tooLarge(): HttpError {
    return new HttpError(413, 'too_large', 'This save file is larger than the cloud takes.');
}

const pack = promisify(gzip);

export class CloudStore {
    readonly limits: CloudLimits;
    private readonly root: string;
    private readonly now: () => number;
    /** The last change queued for each account; the next waits for it. */
    private readonly queues = new Map<string, Promise<unknown>>();
    /** Bytes of save files on disk, by account and kind of game, once counted. */
    private readonly onDisk = new Map<string, number>();

    constructor(root: string, limits: Partial<CloudLimits> = {}, now: () => number = Date.now) {
        this.root = root;
        this.limits = { ...DEFAULT_CLOUD_LIMITS, ...limits };
        this.now = now;
    }

    private dir(account: CloudAccount): string {
        if (!ACCOUNT_ID.test(account.id)) throw badRequest('This account id cannot hold cloud saves.');
        const own = join(this.root, account.provider, account.id);
        return account.kind === 'ten' ? join(own, 'ten') : own;
    }

    private key(account: CloudAccount): string {
        return `${account.provider}:${account.id}:${account.kind}`;
    }

    /** Runs a task for an account once the ones before it are done, of either kind of game, as they share the quota. */
    private serial<T>(account: CloudAccount, task: () => Promise<T>): Promise<T> {
        const key = `${account.provider}:${account.id}`;
        const previous = this.queues.get(key) ?? Promise.resolve();
        const run = previous.then(task, task);
        const settled = run.catch(() => {});
        this.queues.set(key, settled);
        void settled.then(() => {
            if (this.queues.get(key) === settled) this.queues.delete(key);
        });
        return run;
    }

    private async load(account: CloudAccount): Promise<StoredIndex> {
        let text: string;
        try {
            text = await readFile(join(this.dir(account), 'index.json'), 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyIndex();
            throw error;
        }
        const parsed = JSON.parse(text) as Partial<StoredIndex>;
        return { ...emptyIndex(), ...parsed, version: 1 };
    }

    private async save(account: CloudAccount, index: StoredIndex): Promise<void> {
        const dir = this.dir(account);
        await mkdir(dir, { recursive: true });
        const temp = join(dir, `index.json.${randomBytes(6).toString('hex')}.tmp`);
        await writeFile(temp, JSON.stringify(index), { flush: true });
        await rename(temp, join(dir, 'index.json'));
    }

    private async countOnDisk(account: CloudAccount): Promise<number> {
        const key = this.key(account);
        const known = this.onDisk.get(key);
        if (known !== undefined) return known;
        const filesDir = join(this.dir(account), 'files');
        let total = 0;
        for (const name of await readdir(filesDir).catch(() => [] as string[])) {
            const stats = await stat(join(filesDir, name)).catch(() => null);
            if (stats?.isFile()) total += stats.size;
        }
        this.onDisk.set(key, total);
        return total;
    }

    /** The same account's other kind of games. */
    private other(account: CloudAccount): CloudAccount {
        return { ...account, kind: account.kind === 'ten' ? 'trx' : 'ten' };
    }

    /**
     * Refuses a change that takes an account over its quota. One that takes
     * up no more than before always goes through. For update(), within which
     * the index is as the change left it.
     */
    async checkRoom(account: CloudAccount, index: StoredIndex, before: number): Promise<void> {
        const after = usedBytes(index);
        if (after <= before) return;
        // Trouble with their list does not hold up this one: then what lies there counts.
        const others = await this.load(this.other(account)).then(usedBytes, () => this.countOnDisk(this.other(account)));
        if (after + this.leftToOthers(account, others) > this.limits.quotaBytes) throw cloudFull();
    }

    /** What an account's other games take up, or their part of the quota if that is more. */
    private leftToOthers(account: CloudAccount, others: number): number {
        return Math.max(others, account.kind === 'ten' ? this.limits.quotaBytes * KEPT_FOR_TRX : 0);
    }

    /** Deletes the files no save points to any more, once they are old enough not to be on their way into a list. */
    private async collect(account: CloudAccount, index: StoredIndex): Promise<void> {
        const filesDir = join(this.dir(account), 'files');
        const used = usedFiles(index);
        let total = 0;
        for (const name of await readdir(filesDir).catch(() => [] as string[])) {
            const path = join(filesDir, name);
            const stats = await stat(path).catch(() => null);
            if (stats === null || !stats.isFile()) continue;
            // Half-written files (.tmp) are never used, and go the same way.
            if (!used.has(name) && this.now() - stats.mtimeMs > UNUSED_FILE_GRACE_MS) {
                await rm(path, { force: true });
                continue;
            }
            total += stats.size;
        }
        this.onDisk.set(this.key(account), total);
    }

    /** Everything the cloud holds for an account of a kind of game, without the files' contents. */
    read(account: CloudAccount): Promise<CloudIndex> {
        return this.serial(account, async () => this.present(account, await this.load(account)));
    }

    present(account: CloudAccount, index: StoredIndex): CloudIndex {
        return {
            account: { provider: account.provider, id: account.id },
            settings: index.settings,
            profiles: Object.values(index.profiles),
            levels: Object.values(index.levels),
            removedProfiles: index.removedProfiles,
            removedLevels: index.removedLevels,
            usage: { bytes: usedBytes(index), limitBytes: this.limits.quotaBytes },
        };
    }

    /**
     * Changes an account's index. The change sees the index as stored and
     * edits it in place; it is written back once the change returns, and
     * files nothing points to any more are cleared away.
     */
    update<T>(account: CloudAccount, change: (index: StoredIndex) => T | Promise<T>): Promise<T> {
        return this.serial(account, async () => {
            const index = await this.load(account);
            const result = await change(index);
            index.removedProfiles = pruneRemovals(index.removedProfiles, this.limits.removals);
            index.removedLevels = pruneRemovals(index.removedLevels, this.limits.removals);
            await this.save(account, index);
            await this.collect(account, index);
            return result;
        });
    }

    /** The size of a save file as stored, or null when the account has none by that hash. */
    async fileSize(account: CloudAccount, hash: string): Promise<number | null> {
        const stats = await stat(this.filePath(account, hash)).catch(() => null);
        return stats?.isFile() ? stats.size : null;
    }

    filePath(account: CloudAccount, hash: string): string {
        return join(this.dir(account), 'files', hash);
    }

    /**
     * The hash of what a file sent gzipped holds, unpacked no further than the
     * cloud takes, and never as a whole: a few kilobytes can hold megabytes,
     * and many may come at once.
     */
    private async hashUnpacked(sent: Uint8Array): Promise<string> {
        const hash = createHash('sha256');
        let size = 0;
        try {
            for await (const piece of Readable.from([sent]).pipe(createGunzip()) as AsyncIterable<Uint8Array>) {
                size += piece.byteLength;
                if (size > this.limits.tenFileBytes) break;
                hash.update(piece);
            }
        } catch {
            throw badRequest('The file could not be unpacked; it may have been cut short on the way.', 'hash_mismatch');
        }
        if (size > this.limits.tenFileBytes) throw tooLarge();
        return hash.digest('hex');
    }

    /**
     * Keeps a save file, after checking it is what its hash says, which is
     * the hash of its contents however they were sent. Whether the account
     * has room for it shows when a save list names it (checkRoom).
     */
    async putFile(account: CloudAccount, hash: string, sent: Uint8Array, gzipped = false): Promise<void> {
        if ((gzipped ? await this.hashUnpacked(sent) : sha256(sent)) !== hash) throw badRequest('The file does not match its hash; it may have been cut short on the way.', 'hash_mismatch');
        const bytes = account.kind !== 'ten' || gzipped ? sent : await pack(sent);
        if (bytes.byteLength > this.limits.fileBytes) throw tooLarge();
        return this.serial(account, async () => {
            const path = this.filePath(account, hash);
            if ((await this.fileSize(account, hash)) !== null) {
                // Sent again, so on its way into a list again.
                const now = new Date(this.now());
                await utimes(path, now, now);
                return;
            }
            const used = await this.countOnDisk(account);
            const all = used + this.leftToOthers(account, await this.countOnDisk(this.other(account)));
            if (all + bytes.byteLength > this.limits.quotaBytes * (1 + UNUSED_ALLOWANCE)) throw cloudFull();
            const filesDir = join(this.dir(account), 'files');
            await mkdir(filesDir, { recursive: true });
            const temp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
            await writeFile(temp, bytes, { flush: true });
            await rename(temp, path);
            this.onDisk.set(this.key(account), used + bytes.byteLength);
        });
    }

    /** When the store says it is, as ISO text. */
    stamp(): string {
        return new Date(this.now()).toISOString();
    }
}
