// What players download: the catalog and its archives, engine builds, and
// the flyby levels behind the menus and the objects on their ring.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { CatalogResponse } from '../../shared/api.ts';
import { isUnlocked } from '../../shared/games.ts';
import type { Context } from './app.ts';
import { catalogEntries, findArchive, findFlyby, flybyManifest } from './catalog.ts';
import { HttpError, notFound } from './errors.ts';
import { requestPath, resolveInside, sendFile, statFile, versionTagOf } from './files.ts';
import { ownershipOf, readAccounts } from './session.ts';
import { findServerTheme, readTheme } from './themes.ts';

const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

async function engineVersions(enginesDir: string): Promise<string[]> {
    try {
        const entries = await readdir(enginesDir, { withFileTypes: true });
        return entries
            .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    } catch {
        return [];
    }
}

/** How many builds of TombEngine are offered: the newest, and the one before it to go back to. */
const TEN_BUILDS = 2;

/** An engine's builds, each in a directory named after its version, and their list; `offered` is how many of the newest it names. */
function registerEngine(app: FastifyInstance, prefix: string, dir: string, offered?: number): void {
    app.get(`${prefix}/manifest.json`, async (request, reply) => {
        const path = join(dir, 'manifest.json');
        const stats = await statFile(path);
        if (stats) return sendFile(request, reply, path, stats, { cacheControl: NO_CACHE });
        const versions = await engineVersions(dir);
        return { versions: offered === undefined ? versions : versions.slice(-offered) };
    });

    app.get(`${prefix}/*`, async (request, reply) => {
        const path = resolveInside(dir, requestPath(request).slice(prefix.length + 1));
        const stats = path && (await statFile(path));
        if (!path || !stats) throw notFound();
        // An address naming the file's version, ?v=, always means that file,
        // so the browser may keep it, and Chrome with it the machine code it
        // compiles from the engine's WebAssembly. Any other version, such as
        // one from before the file changed, has to ask again.
        const version = new URL(request.url, 'http://localhost').searchParams.get('v');
        const current = version !== null && version.includes(versionTagOf(stats));
        return sendFile(request, reply, path, stats, { cacheControl: current ? IMMUTABLE : NO_CACHE });
    });
}

export function registerContentRoutes(app: FastifyInstance, context: Context): void {
    const { config, loadCatalog } = context;

    app.get('/api/catalog', async (request): Promise<CatalogResponse> => {
        const catalog = await loadCatalog();
        return { entries: await catalogEntries(catalog, readAccounts(request, config)) };
    });

    // Every request, each Range request of a download included, proves
    // ownership afresh from the session cookie.
    app.get<{ Params: { id: string } }>('/api/gamedata/:id', async (request, reply) => {
        const archive = findArchive(await loadCatalog(), request.params.id);
        const stats = archive && (await statFile(archive.path));
        if (!archive || !stats) throw notFound('This server does not offer that game.');
        if (!isUnlocked(archive.game, ownershipOf(readAccounts(request, config)))) {
            throw new HttpError(
                403,
                'locked',
                `Sign in with a Steam account that owns ${archive.game.title} to download it.`,
            );
        }
        // private: the answer depends on who asks, so shared caches must not
        // keep it.
        return sendFile(request, reply, archive.path, stats, { cacheControl: 'private, no-cache' });
    });

    registerEngine(app, '/engines', config.enginesDir);
    // Offered or not (TEN_GAMES), so games already installed keep playing.
    registerEngine(app, '/ten-engines', config.tenEnginesDir, TEN_BUILDS);

    app.get('/flyby/manifest.json', async () => flybyManifest(await loadCatalog()));

    // Build the ring's models while the server starts, not when the first
    // player asks.
    app.addHook('onReady', async () => {
        void loadCatalog()
            .then((catalog) => context.ringModels(catalog))
            .catch((error: unknown) => app.log.warn(`ring models: ${(error as Error).message}`));
        void loadCatalog()
            .then((catalog) => context.menuSounds(catalog))
            .catch((error: unknown) => app.log.warn(`menu sounds: ${(error as Error).message}`));
    });

    app.get('/ring/manifest.json', async (_request, reply) => {
        reply.header('cache-control', NO_CACHE);
        return (await context.ringModels(await loadCatalog())).manifest;
    });

    // Each file's name carries a hash of its contents, so it never changes.
    app.get<{ Params: { file: string } }>('/ring/:file', async (request, reply) => {
        const json = (await context.ringModels(await loadCatalog())).files.get(request.params.file);
        if (json === undefined) throw notFound();
        return reply.header('cache-control', 'public, max-age=31536000, immutable').type('application/json').send(json);
    });

    // The sounds of each game's menus, for the app's menus in its look.
    app.get('/sfx/manifest.json', async (_request, reply) => {
        reply.header('cache-control', NO_CACHE);
        return (await context.menuSounds(await loadCatalog())).manifest;
    });

    // Each file's name carries a hash of its contents, so it never changes.
    app.get<{ Params: { file: string } }>('/sfx/:file', async (request, reply) => {
        const wav = (await context.menuSounds(await loadCatalog())).files.get(request.params.file);
        if (wav === undefined) throw notFound();
        return reply.header('cache-control', IMMUTABLE).type('audio/wav').send(Buffer.from(wav));
    });

    // The main theme of a game whose levels fly by for everyone, to play with them.
    app.get<{ Params: { mod: string } }>('/flyby/theme/:mod', async (request, reply) => {
        const catalog = await loadCatalog();
        const { mod } = request.params;
        const source = catalog.flyby.some((level) => level.mod === mod) ? await findServerTheme(catalog, mod) : null;
        if (source === null) throw notFound();
        const version = new URL(request.url, 'http://localhost').searchParams.get('v');
        return reply
            .header('cache-control', version === source.tag ? IMMUTABLE : NO_CACHE)
            .type(source.type)
            .send(Buffer.from(await readTheme(source)));
    });

    app.get<{ Params: { mod: string; file: string } }>('/flyby/:mod/:file', async (request, reply) => {
        const level = findFlyby(await loadCatalog(), request.params.mod, request.params.file);
        const stats = level && (await statFile(level.path));
        if (!level || !stats) throw notFound();
        return sendFile(request, reply, level.path, stats, { cacheControl: NO_CACHE });
    });
}
