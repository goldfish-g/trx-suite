// TRCustoms levels converted on the server, for devices that cannot run the
// TRX Level Converter themselves, such as the Tombs Nexus launcher on
// handhelds. The page converts in the browser; a device asks here instead,
// and gets the same package the page makes: the converter's files with what
// the level needs of the original game (imports.ts fetchOriginalFiles), as a
// zip of games/<mod>/….
//
// One level converts at a time, in the checker's child process
// (unplayable.ts). Packages are kept by converter, file and directory, the
// oldest dropped past a size limit; a new converter makes them anew. A level
// plays without a piece of music or a film, so it is packaged without one the
// server lacks, and anew once the server has it.

import { randomUUID } from 'node:crypto';
import { readdir, readFile, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { CustomLevelDetails, LevelPackageRequest, LevelPackageStatus } from '../../shared/api.ts';
import { CLOUD_MOD } from '../../shared/cloud.ts';
import { badRequest, notFound, HttpError } from './errors.ts';
import { sendFile, statFile } from './files.ts';
import type { OriginalFile } from './originals.ts';
import type { Checker } from './unplayable.ts';
import { ZipWriter } from './zip-write.ts';

/** No archive on TRCustoms comes near this; the largest of TR1-3 are under 1 GB. */
const MAX_ARCHIVE_BYTES = 4 * 1024 ** 3;
const MAX_QUEUE = 10;
/** New conversions one address may ask for in a day. */
const CONVERSIONS_PER_DAY = 20;
/** How long a failed conversion, or a package still lacking a file, is remembered before it is tried again. */
const FAILURE_MEMORY_MS = 10 * 60_000;

/**
 * The directory the page gives a TRCustoms level (src/custom/actions.ts
 * trcustomsMod, with src/games/catalog.ts customMod), so its saves meet
 * the page's on every device.
 */
export function trcustomsMod(name: string, levelId: number): string {
    const slug = name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
    return `${`custom-${slug || 'level'}`.slice(0, 40)}-${levelId}`;
}

export interface PackagesOptions {
    dir: string;
    checker: Checker | null;
    describe(levelId: number): Promise<CustomLevelDetails>;
    download(fileId: number, to: string, maxBytes: number, signal?: AbortSignal): Promise<void>;
    original(game: string, kind: string, name: string): Promise<OriginalFile | null>;
    /** The most the packages may take on disk; the oldest go first. */
    maxBytes: number;
    now(): number;
    log: { info(message: string): void; warn(message: string): void };
}

interface Job {
    levelId: number;
    fileId: number;
    version: number;
    mod: string;
    title: string;
}

interface Lacking {
    game: string;
    kind: string;
    name: string;
}

interface Meta {
    levelId: number;
    fileId: number;
    version: number;
    mod: string;
    engine: number;
    /** The music and films of the original game the level uses and the server did not have. */
    lacks?: Lacking[];
}

type Remembered = { status: 'unplayable'; reason: string; at: number } | { status: 'failed'; message: string; at: number };

const keyOf = (fileId: number, mod: string): string => `${fileId}-${mod}`;

export class LevelPackages {
    private readonly options: PackagesOptions;
    private readonly queue: Job[] = [];
    private current: string | null = null;
    private readonly remembered = new Map<string, Remembered>();
    /** When a package still lacking a file was last made. */
    private readonly lacking = new Map<string, number>();
    private readonly askers = new Map<string, { day: string; count: number }>();
    private running: Promise<void> | null = null;
    private stopped = false;
    private readonly stopping = new AbortController();

    constructor(options: PackagesOptions) {
        this.options = options;
    }

    /** Where this converter's packages are kept. */
    private get versionDir(): string {
        return join(this.options.dir, this.options.checker?.version ?? 'none');
    }

    private zipPath(key: string): string {
        return join(this.versionDir, `${key}.zip`);
    }

    async start(): Promise<void> {
        await mkdir(this.options.dir, { recursive: true });
        const version = this.options.checker?.pack === undefined ? undefined : this.options.checker.version;
        if (version === undefined) {
            this.options.log.warn('packages: no checker is built (server-dist/checker), so levels are not converted for devices.');
            return;
        }
        // Packages of other converters, and work cut short.
        for (const name of await readdir(this.options.dir)) {
            if (name !== version) await rm(join(this.options.dir, name), { recursive: true, force: true });
        }
        await mkdir(this.versionDir, { recursive: true });
        for (const name of await readdir(this.versionDir)) {
            if (name.endsWith('.work') || name.endsWith('.tmp')) await rm(join(this.versionDir, name), { recursive: true, force: true });
        }
    }

    async stop(): Promise<void> {
        this.stopped = true;
        this.queue.length = 0;
        this.stopping.abort();
        await this.running;
    }

    /** Settles once every conversion queued so far is done; for tests. */
    async idle(): Promise<void> {
        while (this.running !== null) await this.running;
    }

    /** Where a level's package stands, queueing its conversion when there is none. */
    async request(level: CustomLevelDetails, asked: LevelPackageRequest, asker: string): Promise<LevelPackageStatus> {
        const mod = asked.mod ?? trcustomsMod(level.name, level.id);
        if (!CLOUD_MOD.test(mod) || !mod.startsWith('custom-')) throw badRequest('mod must be the directory of a custom level, custom-….');
        const title = asked.title ?? level.name;
        if (typeof title !== 'string' || title.length === 0 || title.length > 120) throw badRequest('title must be text of up to 120 characters.');
        if (level.game === null || level.game === 'ten') return { status: 'unplayable', mod, reason: `This level is for ${level.engineName}, which TRX does not play.` };
        if (level.unplayable !== undefined) return { status: 'unplayable', mod, reason: level.unplayable };
        const file = level.file;
        if (file === null) return { status: 'failed', mod, message: 'TRCustoms has no archive for this level.' };
        if (file.sizeBytes > MAX_ARCHIVE_BYTES) return { status: 'failed', mod, message: 'This level is too large to convert here.' };

        const key = keyOf(file.id, mod);
        const ready = await this.ready(key);
        // Made anew for a file it lacked, it is worth waiting for. Whatever
        // keeps that from happening, the level is there to play as it is.
        if (ready !== null && !(await this.isWorthMakingAnew(key))) return ready;
        if (this.current === key) return { status: 'converting', mod };
        const position = this.queue.findIndex((job) => keyOf(job.fileId, job.mod) === key);
        if (position >= 0) return { status: 'queued', mod, position: position + 1 };

        const memory = this.remembered.get(key);
        if (memory !== undefined && (memory.status === 'unplayable' || this.isRecent(memory.at))) {
            if (ready !== null) return ready;
            return memory.status === 'unplayable' ? { status: 'unplayable', mod, reason: memory.reason } : { status: 'failed', mod, message: memory.message };
        }
        if (this.options.checker?.pack === undefined || this.stopped) {
            if (ready !== null) return ready;
            return { status: 'failed', mod, message: 'This server cannot convert levels right now.' };
        }
        if (this.queue.length >= MAX_QUEUE) {
            if (ready !== null) return ready;
            throw new HttpError(503, 'busy', 'The server is converting many levels right now. Please try again in a few minutes.');
        }
        const day = new Date(this.options.now()).toISOString().slice(0, 10);
        const seen = this.askers.get(asker);
        const count = seen?.day === day ? seen.count : 0;
        if (count >= CONVERSIONS_PER_DAY) {
            if (ready !== null) return ready;
            throw new HttpError(429, 'too_many', 'You have converted many levels today. Please try again tomorrow.');
        }
        for (const [address, entry] of this.askers) if (entry.day !== day) this.askers.delete(address);
        this.askers.set(asker, { day, count: count + 1 });

        this.remembered.delete(key);
        this.queue.push({ levelId: level.id, fileId: file.id, version: file.version, mod, title });
        this.pump();
        return this.current === key ? { status: 'converting', mod } : { status: 'queued', mod, position: this.queue.length };
    }

    /** A finished package, as the download route serves it. */
    async packageFile(name: string): Promise<string | null> {
        if (!/^\d{1,9}-[a-z0-9][a-z0-9._-]{0,79}\.zip$/.test(name)) return null;
        const path = join(this.versionDir, name);
        return (await statFile(path)) === null ? null : path;
    }

    private async meta(key: string): Promise<Meta | null> {
        try {
            return JSON.parse(await readFile(join(this.versionDir, `${key}.json`), 'utf8')) as Meta;
        } catch {
            return null;
        }
    }

    private isRecent(at: number): boolean {
        return this.options.now() - at < FAILURE_MEMORY_MS;
    }

    /** Whether a finished package lacks a file of the original game that the server can give now, or is being made with it. */
    private async isWorthMakingAnew(key: string): Promise<boolean> {
        const lacks = (await this.meta(key))?.lacks ?? [];
        if (lacks.length === 0) return false;
        if (this.current === key || this.queue.some((job) => keyOf(job.fileId, job.mod) === key)) return true;
        const madeAt = this.lacking.get(key);
        if (madeAt !== undefined && this.isRecent(madeAt)) return false;
        for (const { game, kind, name } of lacks) {
            if ((await this.options.original(game, kind, name).catch(() => null)) !== null) return true;
        }
        return false;
    }

    private async ready(key: string): Promise<LevelPackageStatus | null> {
        const zip = this.zipPath(key);
        const stats = await statFile(zip);
        if (stats === null) return null;
        const meta = await this.meta(key);
        if (meta === null) return null;
        // Kept the longest when asked for the most.
        const now = new Date(this.options.now());
        await utimes(zip, now, now).catch(() => {});
        return {
            status: 'ready',
            mod: meta.mod,
            url: `/api/trcustoms/packages/${key}.zip`,
            sizeBytes: stats.size,
            engine: meta.engine,
            fileId: meta.fileId,
            version: meta.version,
        };
    }

    /** A file of an original game with its contents, or null when the server lacks it or cannot read it. */
    private async readOriginal(game: string, kind: string, name: string): Promise<{ name: string; data: Uint8Array } | null> {
        try {
            const file = await this.options.original(game, kind, name);
            return file === null ? null : { name: file.name, data: await file.read() };
        } catch (error) {
            this.options.log.warn(`packages: ${kind} ${name} of ${game} could not be read: ${(error as Error).message}`);
            return null;
        }
    }

    private pump(): void {
        if (this.running !== null || this.queue.length === 0 || this.stopped) return;
        this.running = (async () => {
            while (this.queue.length > 0 && !this.stopped) {
                const job = this.queue.shift()!;
                const key = keyOf(job.fileId, job.mod);
                this.current = key;
                try {
                    await this.convert(job);
                } catch (error) {
                    if (this.stopped) break;
                    const message = (error as Error).message;
                    this.remembered.set(key, { status: 'failed', message: `The level could not be converted: ${message}`, at: this.options.now() });
                    this.options.log.warn(`packages: level ${job.levelId} file ${job.fileId}: ${message}`);
                } finally {
                    this.current = null;
                }
            }
        })().finally(() => {
            this.running = null;
        });
    }

    private async convert(job: Job): Promise<void> {
        const pack = this.options.checker!.pack!.bind(this.options.checker);
        const key = keyOf(job.fileId, job.mod);
        const work = join(this.versionDir, `${key}-${randomUUID()}.work`);
        const archive = join(work, 'archive');
        const out = join(work, 'package');
        const signal = this.stopping.signal;
        await mkdir(out, { recursive: true });
        try {
            await this.options.download(job.fileId, archive, MAX_ARCHIVE_BYTES, signal);
            const answer = await pack(archive, job.title, job.mod, out, signal);
            if (signal.aborted) return;
            if (answer.verdict === 'unplayable') {
                this.remembered.set(key, { status: 'unplayable', reason: answer.reason, at: this.options.now() });
                this.options.log.info(`packages: level ${job.levelId} file ${job.fileId} is unplayable: ${answer.reason}`);
                return;
            }
            if (answer.verdict === 'error') throw new Error(answer.message);

            const lacks: Lacking[] = [];
            const temp = join(work, 'package.zip');
            const zip = await ZipWriter.create(temp);
            try {
                for (const path of await listFiles(out)) {
                    await zip.add(path, await readFile(join(out, ...path.split('/'))));
                }
                // What it uses of the original game and does not bring, as the
                // page fetches it: into the level's own directory, a music
                // track taking the extension of the server's file.
                const game = answer.extendsMod !== null && /^tr[123]$/.test(answer.extendsMod) ? answer.extendsMod : `tr${answer.engine}`;
                for (const need of answer.needs) {
                    const file = await this.readOriginal(game, need.kind, need.name);
                    if (file === null) {
                        if (need.kind !== 'music' && need.kind !== 'fmv') {
                            throw new Error(`the server lacks a file of the original game it uses (${need.name})`);
                        }
                        lacks.push({ game, kind: need.kind, name: need.name });
                        continue;
                    }
                    const to = need.kind === 'music' ? need.to + file.name.replace(/^[^.]*/, '') : need.to;
                    await zip.add(`games/${job.mod}/${to}`, file.data);
                }
                await zip.close();
            } catch (error) {
                await zip.abandon();
                throw error;
            }
            const meta: Meta = { levelId: job.levelId, fileId: job.fileId, version: job.version, mod: job.mod, engine: answer.engine };
            if (lacks.length > 0) meta.lacks = lacks;
            // The package first: cut short here, one made anew is still known to lack what it lacked.
            await rename(temp, this.zipPath(key));
            await writeFile(join(this.versionDir, `${key}.json`), JSON.stringify(meta));
            if (lacks.length > 0) this.lacking.set(key, this.options.now());
            else this.lacking.delete(key);
            const without = lacks.length > 0 ? `, without ${lacks.map(({ kind, name }) => `${kind} ${name}`).join(', ')}` : '';
            this.options.log.info(`packages: level ${job.levelId} file ${job.fileId} converted as ${job.mod}${without}`);
            await this.prune();
        } finally {
            await rm(work, { recursive: true, force: true });
        }
    }

    /** Drops the packages asked for least recently while they take more than the limit. */
    private async prune(): Promise<void> {
        const zips: { key: string; size: number; at: number }[] = [];
        for (const name of await readdir(this.versionDir)) {
            if (!name.endsWith('.zip')) continue;
            const stats = await stat(join(this.versionDir, name)).catch(() => null);
            if (stats !== null) zips.push({ key: name.slice(0, -4), size: stats.size, at: stats.mtimeMs });
        }
        let total = zips.reduce((sum, zip) => sum + zip.size, 0);
        zips.sort((a, b) => a.at - b.at);
        for (const zip of zips) {
            if (total <= this.options.maxBytes) break;
            await rm(this.zipPath(zip.key), { force: true });
            await rm(join(this.versionDir, `${zip.key}.json`), { force: true });
            total -= zip.size;
        }
    }
}

/** The files under a directory, by their paths from it with forward slashes, sorted. */
async function listFiles(root: string): Promise<string[]> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
        .sort();
}

export function registerPackageRoutes(
    app: FastifyInstance,
    packages: LevelPackages,
    describe: (levelId: number) => Promise<CustomLevelDetails>,
): void {
    app.post<{ Params: { id: string }; Body: unknown }>('/api/trcustoms/levels/:id/package', async (request, reply): Promise<LevelPackageStatus> => {
        if (!/^\d{1,9}$/.test(request.params.id)) throw notFound('There is no such level.');
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (typeof body !== 'object' || Array.isArray(body)) throw badRequest('The body must be an object.');
        const asked: LevelPackageRequest = {};
        if (body.mod !== undefined) {
            if (typeof body.mod !== 'string') throw badRequest('mod must be text.');
            asked.mod = body.mod;
        }
        if (body.title !== undefined) {
            if (typeof body.title !== 'string') throw badRequest('title must be text.');
            asked.title = body.title;
        }
        reply.header('cache-control', 'no-store');
        return packages.request(await describe(Number(request.params.id)), asked, request.ip);
    });

    app.get<{ Params: { name: string } }>('/api/trcustoms/packages/:name', async (request, reply) => {
        const path = await packages.packageFile(request.params.name);
        const stats = path === null ? null : await statFile(path);
        if (path === null || stats === null) throw notFound('There is no such package; ask for the level again.');
        return sendFile(request, reply, path, stats, { cacheControl: 'private, no-cache' });
    });
}
