// Builds the server: the page, the engine and game files, and sign-in.
// main.ts listens with it; the tests inject requests into it.

import { readFileSync } from 'node:fs';
import type { Server as HttpsServer } from 'node:https';
import { extname, join } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import {
    fastify,
    type FastifyError,
    type FastifyHttpsOptions,
    type FastifyInstance,
    type FastifyReply,
    type FastifyServerOptions,
} from 'fastify';
import type { ApiError } from '../../shared/api.ts';
import { registerAccountRoutes } from './account-routes.ts';
import { CloudStore } from './cloud.ts';
import { registerCloudRoutes } from './cloud-routes.ts';
import { createCatalogStore, type Catalog, type LoadCatalog } from './catalog.ts';
import type { Config } from './config.ts';
import { registerContentRoutes } from './content-routes.ts';
import { HttpError, notFound } from './errors.ts';
import { requestPath, resolveInside, sendFile, statFile } from './files.ts';
import { createLoginStore, type LoginStore } from './logins.ts';
import { createRingModels, type RingModelSet } from './ring.ts';
import { createMenuSounds, type MenuSoundSet } from './sounds.ts';
import { registerTrcustomsRoutes, type TrcustomsRoutes } from './trcustoms.ts';
import { findOriginalFile, registerOriginalRoutes } from './originals.ts';
import { LevelPackages, registerPackageRoutes } from './packages.ts';
import { registerSeoRoutes } from './seo.ts';
import { createGeo } from './stats/geo.ts';
import { isStatsHost, registerStatsRoutes } from './stats/routes.ts';
import { createStats, type LevelInfo, type Stats } from './stats/stats.ts';
import { StatsStore } from './stats/store.ts';
import type { Fetch } from './upstream.ts';
import { createHeldBack } from './held-back.ts';
import { loadChecker, Unplayable, type Checker } from './unplayable.ts';

export interface AppDeps {
    /** Reaches Steam; tests pass a fake. */
    fetch?: Fetch;
    now?: () => number;
    logger?: FastifyServerOptions['logger'];
    /** Converts reported levels; tests stand in for the built one (config.checkerPath). */
    checker?: Checker | null;
    /** The same for TombEngine's games. */
    tenChecker?: Checker | null;
}

/** What the route modules share. */
export interface Context {
    config: Config;
    fetch: Fetch;
    now: () => number;
    loadCatalog: LoadCatalog;
    logins: LoginStore;
    ringModels: (catalog: Catalog) => Promise<RingModelSet>;
    menuSounds: (catalog: Catalog) => Promise<MenuSoundSet>;
    /** The public stats, unless they are off. */
    stats: Stats | null;
}

/** Paths the page's client-side routes must never shadow. */
const SERVER_PATHS = /^\/(?:api|auth|engines|ten-engines|flyby|ring|sfx)(?:\/|$)/;
const API_PATHS = /^\/api(?:\/|$)/;
/** Vite fingerprints everything under /assets, so a name never changes meaning. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** A year of https only; without includeSubDomains, as other names under this one are not ours. */
const HSTS = 'max-age=31536000';
/** Endings of names that only mean something on a local network. */
const LOCAL_NAMES = /(?:^|\.)(?:localhost|local|lan|internal|test|arpa)$/;

/**
 * Whether browsers may be told to always use https here: only at a public
 * address that is https on a real domain name. They remember it for the
 * whole host, all ports, so localhost, IP addresses and local names never
 * get it.
 */
export function alwaysHttps(publicUrl: string): boolean {
    const { protocol, hostname } = new URL(publicUrl);
    const name = hostname.replace(/\.$/, '');
    // URL writes every IPv4 address as four numbers and IPv6 in brackets.
    const address = name.startsWith('[') || /\.\d+$/.test(name);
    return protocol === 'https:' && name.includes('.') && !address && !LOCAL_NAMES.test(name);
}

const STATUS_CODES: Record<number, string> = {
    400: 'bad_request',
    404: 'not_found',
    405: 'method_not_allowed',
    413: 'too_large',
    415: 'unsupported_media_type',
};

function apiError(error: string, message: string): ApiError {
    return { error, message };
}

export async function buildApp(config: Config, deps: AppDeps = {}): Promise<FastifyInstance> {
    const hsts = alwaysHttps(config.publicUrl);
    const options: FastifyServerOptions = {
        logger: deps.logger ?? false,
        // Behind a proxy, X-Forwarded-Proto says whether the player used
        // https, which decides the cookie's Secure flag. Nothing else here
        // trusts forwarded headers.
        trustProxy: true,
        bodyLimit: 64 * 1024,
        // An address that does not decode is answered before any hook runs.
        frameworkErrors: (error, _request, reply: FastifyReply) => {
            if (hsts) reply.header('strict-transport-security', HSTS);
            const status = error.statusCode ?? 400;
            return reply.code(status).send(apiError(STATUS_CODES[status] ?? 'request_failed', error.message));
        },
    };
    const https =
        config.httpsKeyFile && config.httpsCertFile
            ? { key: readFileSync(config.httpsKeyFile), cert: readFileSync(config.httpsCertFile) }
            : null;
    // Fastify types an https server apart from an http one; the routes are
    // the same for both.
    const app = https
        ? (fastify({ ...options, https } as FastifyHttpsOptions<HttpsServer>) as unknown as FastifyInstance)
        : fastify(options);

    await app.register(fastifyCookie);

    // The engine needs SharedArrayBuffer, which browsers only allow on a
    // cross-origin isolated page, so every response carries these: the page,
    // its scripts, the engine files, and errors alike.
    app.addHook('onSend', async (request, reply, payload) => {
        if (hsts) reply.header('strict-transport-security', HSTS);
        reply.header('cross-origin-opener-policy', 'same-origin');
        reply.header('cross-origin-embedder-policy', 'require-corp');
        reply.header('cross-origin-resource-policy', 'same-origin');
        reply.header('x-content-type-options', 'nosniff');
        const api = API_PATHS.test(requestPath(request));
        if (!reply.hasHeader('cache-control')) reply.header('cache-control', api ? 'private, no-cache' : 'no-cache');
        if (api) reply.header('vary', 'Cookie');
        return payload;
    });

    // SameSite=Lax already keeps the cookie off other sites' form posts;
    // this also stops them from replacing a player's session with another.
    app.addHook('onRequest', async (request) => {
        if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
        if (request.headers['sec-fetch-site'] === 'cross-site') {
            throw new HttpError(403, 'cross_site', 'This server does not take requests from other sites.');
        }
    });

    // Search engines index the public site's home and stats pages only.
    registerSeoRoutes(app, config);

    // Bodyless POSTs sent with a JSON content type are common enough from
    // fetch() that refusing them would only cause confusion.
    const parseJson = app.getDefaultJsonParser('error', 'error');
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
        if (typeof body !== 'string' || body.trim() === '') done(null, undefined);
        else parseJson(request, body, done);
    });

    app.setErrorHandler((error: FastifyError, request, reply) => {
        if (error instanceof HttpError) return reply.code(error.statusCode).send(apiError(error.code, error.message));
        const status = error.statusCode ?? 500;
        if (status >= 400 && status < 500) {
            return reply.code(status).send(apiError(STATUS_CODES[status] ?? 'request_failed', error.message));
        }
        request.log.error({ err: error }, 'request failed');
        return reply.code(500).send(apiError('internal', 'Something went wrong on the server.'));
    });

    app.setNotFoundHandler((_request, reply) => reply.code(404).send(apiError('not_found', 'Not found.')));

    // TRCustoms' routes describe levels, which the stats name; they come later.
    let describeLevel: ((id: number) => Promise<LevelInfo>) | null = null;
    const stats = config.stats ? createAppStats(app, config, deps, (id) => describeLevel?.(id) ?? Promise.reject(new Error('not ready'))) : null;

    const context: Context = {
        config,
        fetch: deps.fetch ?? globalThis.fetch,
        now: deps.now ?? Date.now,
        loadCatalog: createCatalogStore(config.dataDir, app.log),
        logins: createLoginStore(deps.now),
        ringModels: createRingModels(app.log),
        menuSounds: createMenuSounds(app.log),
        stats,
    };
    registerContentRoutes(app, context);
    registerOriginalRoutes(app, context);
    registerAccountRoutes(app, context);
    // Levels players report TRX cannot play, checked with the converter;
    // what it needs of TRCustoms comes once the routes are there.
    let trcustoms: TrcustomsRoutes | null = null;
    const checkerAt = (path: string) =>
        loadChecker(path).catch((error: unknown) => {
            app.log.warn(`The checker at ${path} does not run: ${(error as Error).message}`);
            return null;
        });
    const checker = deps.checker !== undefined ? deps.checker : await checkerAt(config.checkerPath);
    const tenChecker = !config.tenGames ? null : deps.tenChecker !== undefined ? deps.tenChecker : await checkerAt(config.tenCheckerPath);
    const unplayable = new Unplayable({
        dir: config.unplayableDir,
        checker,
        tenChecker,
        describe: (id) => trcustoms!.describe(id),
        download: (fileId, to, maxBytes, signal) => trcustoms!.download(fileId, to, maxBytes, signal),
        addressOf: (fileId) => new URL(`/api/level_files/${fileId}/download/`, config.trcustomsUrl).href,
        now: context.now,
        log: { info: (message) => app.log.info(message), warn: (message) => app.log.warn(message) },
    });
    app.addHook('onReady', async () => unplayable.start());
    app.addHook('onClose', async () => unplayable.stop());
    const heldBack = createHeldBack(config.heldBackFile, app.log);
    trcustoms = registerTrcustomsRoutes(app, context, { baseUrl: config.trcustomsUrl, mediaUrl: config.trcustomsMediaUrl, tenGames: config.tenGames }, heldBack, unplayable);
    // Levels converted here for devices that cannot run the converter.
    const packages = new LevelPackages({
        dir: config.packagesDir,
        checker,
        describe: (id) => trcustoms!.describe(id),
        download: (fileId, to, maxBytes, signal) => trcustoms!.download(fileId, to, maxBytes, signal),
        original: async (game, kind, name) => findOriginalFile(await context.loadCatalog(), game, kind, name),
        maxBytes: config.packagesMaxBytes,
        now: context.now,
        log: { info: (message) => app.log.info(message), warn: (message) => app.log.warn(message) },
    });
    app.addHook('onReady', async () => packages.start());
    app.addHook('onClose', async () => packages.stop());
    registerPackageRoutes(app, packages, (id) => trcustoms!.offer(id));
    describeLevel = async (id) => {
        const { name, authors, game, cover } = await trcustoms!.describe(id);
        return { name, authors, game: game === 'ten' ? null : game, cover };
    };
    if (stats !== null) registerStatsRoutes(app, context, stats);
    registerCloudRoutes(app, context, new CloudStore(config.cloudDir, { quotaBytes: config.cloudQuotaBytes }, context.now), trcustoms.mark);
    registerPageRoutes(app, config);
    return app;
}

function createAppStats(app: FastifyInstance, config: Config, deps: AppDeps, describeLevel: (id: number) => Promise<LevelInfo>): Stats {
    const now = deps.now ?? Date.now;
    const store = new StatsStore(join(config.statsDir, 'stats.db'));
    const geo =
        config.statsGeoUrl === ''
            ? null
            : createGeo({
                  path: join(config.statsDir, 'country.mmdb'),
                  url: config.statsGeoUrl,
                  fetch: deps.fetch ?? globalThis.fetch,
                  now,
                  log: { info: (message) => app.log.info(message), warn: (message) => app.log.warn(message) },
              });
    app.addHook('onReady', async () => {
        void geo?.start();
    });
    app.addHook('onClose', async () => store.close());
    return createStats({ store, geo, cloudDir: config.cloudDir, now, describeLevel, log: { warn: (message) => app.log.warn(message) } });
}

/** The built page, with index.html standing in for the page's own routes. */
function registerPageRoutes(app: FastifyInstance, config: Config): void {
    const indexPath = join(config.staticDir, 'index.html');
    // The stats page is a page of its own, built into stats/.
    const statsPath = join(config.staticDir, 'stats', 'index.html');

    app.get('/*', async (request, reply) => {
        const path = requestPath(request);
        if (SERVER_PATHS.test(path)) throw notFound();
        if (isStatsHost(request, config)) {
            if (!extname(path.slice(path.lastIndexOf('/') + 1))) {
                const statsStats = await statFile(statsPath);
                if (statsStats) return sendFile(request, reply, statsPath, statsStats, { cacheControl: 'no-cache' });
                throw notFound();
            }
        } else if ((path === '/stats' || path === '/stats/') && config.statsHost !== '') {
            // The app's own address for its stats leads to their host.
            return reply.redirect(`${new URL(config.publicUrl).protocol}//${config.statsHost}/`, 302);
        }

        const file = resolveInside(config.staticDir, path);
        const stats = file && (await statFile(file));
        if (file && stats) {
            return sendFile(request, reply, file, stats, { cacheControl: path.startsWith('/assets/') ? IMMUTABLE : 'no-cache' });
        }

        // The page's routes have no extension; a missing script or image
        // should fail loudly rather than come back as HTML.
        if (!extname(path.slice(path.lastIndexOf('/') + 1))) {
            const indexStats = await statFile(indexPath);
            if (indexStats) return sendFile(request, reply, indexPath, indexStats, { cacheControl: 'no-cache' });
        }
        throw notFound();
    });
}
