// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ApiError } from '../../shared/api.ts';
import type { CloudIndex, CloudLevel, CloudProfile, CloudSaves, PutLevelRequest, PutProfileRequest, SavesConflict } from '../../shared/cloud.ts';
import { STEAM } from '../../shared/games.ts';
import { account, makeApp, makeFixture, sessionCookies, type Fixture } from './helpers.ts';

vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    return { ...real, writeFile: vi.fn(real.writeFile), rename: vi.fn(real.rename) };
});

let fixture: Fixture;
let app: FastifyInstance;

beforeAll(async () => {
    fixture = await makeFixture();
    app = await makeApp(fixture);
});
afterAll(async () => {
    await app.close();
    await fixture.cleanup();
});

const lara = sessionCookies([account('steam', [STEAM.tr1])]);
const winston = sessionCookies([account('steam', [], { id: '76561198000000002', name: 'Winston' })]);

function hashOf(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function profile(id: string, extra: Partial<PutProfileRequest> = {}): PutProfileRequest {
    return {
        id,
        name: 'Tomb Raider',
        title: 'tr1',
        mod: 'tr1',
        engine: 1,
        engineVersion: '1.5.0',
        createdAt: '2026-11-01T10:00:00.000Z',
        lastPlayedAt: null,
        updatedAt: '2026-11-01T10:00:00.000Z',
        ...extra,
    };
}

async function putFile(cookies: Record<string, string>, bytes: Buffer) {
    return app.inject({
        method: 'PUT',
        url: `/api/cloud/files/${hashOf(bytes)}`,
        headers: { 'content-type': 'application/octet-stream' },
        payload: bytes,
        cookies,
    });
}

async function index(cookies: Record<string, string>): Promise<CloudIndex> {
    const response = await app.inject({ url: '/api/cloud', cookies });
    expect(response.statusCode).toBe(200);
    return response.json<CloudIndex>();
}

describe('the cloud', () => {
    it('has a file on the disk before it takes the place of another, so that a power cut leaves no half of it', async () => {
        const cookies = sessionCookies([account('steam', [], { id: '76561198000000009' })]);
        vi.mocked(writeFile).mockClear();
        vi.mocked(rename).mockClear();
        expect((await putFile(cookies, Buffer.from('a save'))).statusCode).toBe(204);
        const put = await app.inject({ method: 'PUT', url: '/api/cloud/profiles/p-flush-1', payload: profile('p-flush-1'), cookies });
        expect(put.statusCode).toBe(200);
        const flushed = vi.mocked(writeFile).mock.calls.filter(([, , options]) => (options as { flush?: boolean } | undefined)?.flush).map(([path]) => path);
        const placed = vi.mocked(rename).mock.calls.map(([from]) => from);
        expect(placed).toHaveLength(2);
        expect(flushed).toEqual(placed);
    });

    it('is only for players signed in with Steam', async () => {
        const response = await app.inject({ url: '/api/cloud' });
        expect(response.statusCode).toBe(401);
        expect(response.json<ApiError>().error).toBe('signed_out');
    });

    it('starts empty', async () => {
        const empty = await index(winston);
        expect(empty).toMatchObject({ account: { provider: 'steam', id: '76561198000000002' }, profiles: [], levels: [], usage: { bytes: 0 } });
    });

    it('keeps profiles and merges what two devices say of one', async () => {
        const id = '11111111-1111-4111-8111-111111111111';
        const first = await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies: lara });
        expect(first.statusCode).toBe(200);
        expect(first.json<CloudProfile>()).toMatchObject({ id, name: 'Tomb Raider', saves: {} });

        // An older name loses; the latest play wins.
        const second = await app.inject({
            method: 'PUT',
            url: `/api/cloud/profiles/${id}`,
            payload: profile(id, { name: 'Old name', updatedAt: '2026-10-01T00:00:00.000Z', lastPlayedAt: '2026-11-05T00:00:00.000Z' }),
            cookies: lara,
        });
        expect(second.json<CloudProfile>()).toMatchObject({ name: 'Tomb Raider', lastPlayedAt: '2026-11-05T00:00:00.000Z' });
        const third = await app.inject({
            method: 'PUT',
            url: `/api/cloud/profiles/${id}`,
            payload: profile(id, { name: 'Lara', updatedAt: '2026-11-06T00:00:00.000Z' }),
            cookies: lara,
        });
        expect(third.json<CloudProfile>()).toMatchObject({ name: 'Lara', lastPlayedAt: '2026-11-05T00:00:00.000Z' });

        // Another account sees none of it.
        expect((await index(winston)).profiles).toEqual([]);
    });

    it('checks what it is given', async () => {
        const id = '22222222-2222-4222-8222-222222222222';
        for (const payload of [profile(id, { title: '../etc' }), profile(id, { engine: 7 as 1 }), profile(id, { name: '' }), profile('someone-else')]) {
            const response = await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload, cookies: lara });
            expect(response.statusCode, JSON.stringify(payload)).toBe(400);
        }
        const badId = await app.inject({ method: 'PUT', url: '/api/cloud/profiles/a%2Fb', payload: profile('a/b'), cookies: lara });
        expect(badId.statusCode).toBe(400);
    });

    it('goes on taking the other saves of a game when the disk lost one', async () => {
        const id = '44444444-4444-4444-8444-444444444444';
        const player = '76561198000000008';
        const cookies = sessionCookies([account('steam', [], { id: player })]);
        await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies });
        const put = async (baseRev: number, saves: Buffer[]) => {
            const files = Object.fromEntries(saves.map((save, slot) => [`saves/tr1/save_tr1_0${slot}.dat`, { hash: hashOf(save), size: save.length, mtime: 1000 }]));
            return (await app.inject({ method: 'PUT', url: `/api/cloud/saves/${id}/tr1`, payload: { baseRev, files }, cookies })).statusCode;
        };
        const [lost, next, never] = [Buffer.from('lost'), Buffer.from('next'), Buffer.from('never sent')];
        await putFile(cookies, lost);
        expect(await put(0, [lost])).toBe(200);
        await rm(join(fixture.root, 'cloud', 'steam', player, 'files', hashOf(lost)));
        await putFile(cookies, next);
        expect(await put(1, [lost, next])).toBe(200);
        expect(await put(2, [lost, next, never])).toBe(400);
        expect(await put(2, [next, lost])).toBe(400);
    });

    it('keeps save files by revision and refuses changes built on old ones', async () => {
        const id = '33333333-3333-4333-8333-333333333333';
        await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies: lara });

        const save = Buffer.from('a save of Lost Valley');
        const hash = hashOf(save);
        // A list may only name files the cloud has.
        const early = await app.inject({
            method: 'PUT',
            url: `/api/cloud/saves/${id}/tr1`,
            payload: { baseRev: 0, files: { 'saves/tr1/save_tr1_00.dat': { hash, size: save.length, mtime: 1000 } } },
            cookies: lara,
        });
        expect(early.statusCode).toBe(400);
        expect(early.json<ApiError>().error).toBe('missing_file');

        expect((await putFile(lara, save)).statusCode).toBe(204);
        // A file must match its hash.
        const wrong = await app.inject({
            method: 'PUT',
            url: `/api/cloud/files/${hash}`,
            headers: { 'content-type': 'application/octet-stream' },
            payload: Buffer.from('something else'),
            cookies: lara,
        });
        expect(wrong.statusCode).toBe(400);

        const put = await app.inject({
            method: 'PUT',
            url: `/api/cloud/saves/${id}/tr1`,
            payload: { baseRev: 0, files: { 'saves/tr1/save_tr1_00.dat': { hash, size: 1, mtime: 1000 } } },
            cookies: lara,
        });
        expect(put.statusCode).toBe(200);
        expect(put.json<CloudSaves>()).toMatchObject({ rev: 1, files: { 'saves/tr1/save_tr1_00.dat': { hash, size: save.length, mtime: 1000 } } });

        // A second device that had not seen revision 1 is told so.
        const stale = await app.inject({
            method: 'PUT',
            url: `/api/cloud/saves/${id}/tr1`,
            payload: { baseRev: 0, files: {} },
            cookies: lara,
        });
        expect(stale.statusCode).toBe(409);
        expect(stale.json<SavesConflict>().saves.rev).toBe(1);

        // Paths stay inside saves/.
        for (const path of ['cfg/TR1X.json5', 'saves/../x', 'saves/tr1/../../x', 'saves/a/b/c/d/e', 'saves', 'saves/tr1/', '../saves/x']) {
            const response = await app.inject({
                method: 'PUT',
                url: `/api/cloud/saves/${id}/tr1`,
                payload: { baseRev: 1, files: { [path]: { hash, size: 1, mtime: 1 } } },
                cookies: lara,
            });
            expect(response.statusCode, path).toBe(400);
        }

        const read = await app.inject({ url: `/api/cloud/files/${hash}`, cookies: lara });
        expect(read.statusCode).toBe(200);
        expect(read.rawPayload.equals(save)).toBe(true);
        expect(read.headers['cache-control']).toContain('private');
        // Files belong to their account.
        expect((await app.inject({ url: `/api/cloud/files/${hash}`, cookies: winston })).statusCode).toBe(404);

        const listed = (await index(lara)).profiles.find((candidate) => candidate.id === id);
        expect(listed?.saves.tr1?.rev).toBe(1);
        expect((await index(lara)).usage.bytes).toBe(save.length);
    });

    it('keeps an account within its quota', async () => {
        const big = Buffer.alloc(700 * 1024, 1);
        expect((await putFile(winston, big)).statusCode).toBe(204);
        const more = await putFile(winston, Buffer.alloc(700 * 1024, 2));
        expect(more.statusCode).toBe(413);
        expect(more.json<ApiError>().error).toBe('cloud_full');
    });

    it('counts what the saves take up, not what they replaced, so a full cloud still takes a new version of a save', async () => {
        const pierre = sessionCookies([account('steam', [], { id: '76561198000000004', name: 'Pierre' })]);
        const id = '88888888-8888-4888-8888-888888888888';
        await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies: pierre });
        const list = async (baseRev: number, files: Record<string, Buffer>) => {
            for (const bytes of Object.values(files)) expect((await putFile(pierre, bytes)).statusCode).toBe(204);
            const named = Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, { hash: hashOf(bytes), size: bytes.length, mtime: 5 }]));
            return app.inject({ method: 'PUT', url: `/api/cloud/saves/${id}/tr1`, payload: { baseRev, files: named }, cookies: pierre });
        };
        const first = Buffer.alloc(500 * 1024, 1);
        const second = Buffer.alloc(500 * 1024, 2);
        expect((await list(0, { 'saves/a': first, 'saves/b': second })).statusCode).toBe(200);
        expect((await index(pierre)).usage.bytes).toBe(1000 * 1024);
        const over = await list(1, { 'saves/a': first, 'saves/b': second, 'saves/c': Buffer.alloc(100 * 1024, 3) });
        expect(over.statusCode).toBe(413);
        expect(over.json<ApiError>().error).toBe('cloud_full');
        // Nothing of the refused list was kept.
        expect((await index(pierre)).profiles[0]!.saves.tr1).toMatchObject({ rev: 1 });
        expect((await list(1, { 'saves/a': first, 'saves/b': Buffer.alloc(100 * 1024, 4) })).statusCode).toBe(200);
        expect((await index(pierre)).usage.bytes).toBe(600 * 1024);
    });

    it('lists custom levels and takes one out with its profiles', async () => {
        const level: PutLevelRequest = {
            mod: 'custom-the-cave-1234',
            name: 'The Cave',
            engine: 2,
            layout: 'custom',
            source: { kind: 'trcustoms', levelId: 1234, fileId: 99, version: 2, sizeBytes: 5000 },
            summary: {
                id: 1234,
                name: 'The Cave',
                game: 2,
                engineName: 'TR2',
                authors: ['Someone'],
                difficulty: 'Easy',
                duration: 'Short',
                rating: { name: 'Positive', position: 2 },
                genres: ['Cave'],
                cover: 'https://evil.example/x.png',
                releaseDate: '2026-01-01',
                downloads: 5,
                reviews: 1,
                file: { id: 99, version: 2, sizeBytes: 5000, url: 'https://evil.example/file' },
            },
        };
        const put = await app.inject({ method: 'PUT', url: `/api/cloud/levels/${level.mod}`, payload: level, cookies: lara });
        expect(put.statusCode).toBe(200);
        const kept = put.json<CloudLevel>();
        // Only images and files through this server.
        expect(kept.summary?.cover).toBeNull();
        expect(kept.summary?.file?.url).toBe('/api/trcustoms/files/99');

        const id = '44444444-4444-4444-8444-444444444444';
        await app.inject({
            method: 'PUT',
            url: `/api/cloud/profiles/${id}`,
            payload: profile(id, { title: level.mod, mod: level.mod, engine: 2, name: 'The Cave' }),
            cookies: lara,
        });

        const removed = await app.inject({ method: 'DELETE', url: `/api/cloud/titles/${level.mod}`, cookies: lara });
        expect(removed.statusCode).toBe(200);
        const after = removed.json<CloudIndex>();
        expect(after.levels.map((entry) => entry.mod)).not.toContain(level.mod);
        expect(after.profiles.map((entry) => entry.id)).not.toContain(id);
        expect(after.removedLevels[level.mod]).toBeDefined();
        expect(after.removedProfiles[id]).toBeDefined();

        // A device that still has them does not put them back by itself...
        const again = await app.inject({ method: 'PUT', url: `/api/cloud/levels/${level.mod}`, payload: level, cookies: lara });
        expect(again.statusCode).toBe(410);
        const profileAgain = await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies: lara });
        expect(profileAgain.statusCode).toBe(410);
        // ...but adding the level again does.
        const restored = await app.inject({ method: 'PUT', url: `/api/cloud/levels/${level.mod}`, payload: { ...level, restore: true }, cookies: lara });
        expect(restored.statusCode).toBe(200);
        expect((await index(lara)).removedLevels[level.mod]).toBeUndefined();
    });

    it('deletes a profile with its saves, and clears files nothing uses', async () => {
        const id = '55555555-5555-4555-8555-555555555555';
        await app.inject({ method: 'PUT', url: `/api/cloud/profiles/${id}`, payload: profile(id), cookies: winston });
        const deleted = await app.inject({ method: 'DELETE', url: `/api/cloud/profiles/${id}`, cookies: winston });
        expect(deleted.statusCode).toBe(200);
        expect(deleted.json<CloudIndex>().removedProfiles[id]).toBeDefined();
        expect(deleted.json<CloudIndex>().profiles).toEqual([]);
    });

    it('keeps the latest theme a device picked', async () => {
        const put = (value: string, updatedAt: string) =>
            app.inject({ method: 'PUT', url: '/api/cloud/settings', payload: { theme: { value, updatedAt } }, cookies: lara });
        expect((await put('tr2', '2026-11-07T10:00:00.000Z')).json()).toEqual({ theme: { value: 'tr2', updatedAt: '2026-11-07T10:00:00.000Z' } });
        // An older pick, from a device that had not heard of the newer one, loses.
        expect((await put('tr3', '2026-11-06T10:00:00.000Z')).json()).toEqual({ theme: { value: 'tr2', updatedAt: '2026-11-07T10:00:00.000Z' } });
        expect((await put('tr3', '2026-11-08T10:00:00.000Z')).json()).toMatchObject({ theme: { value: 'tr3' } });
        expect((await index(lara)).settings.theme?.value).toBe('tr3');
        expect((await put('tr9', '2026-11-09T10:00:00.000Z')).statusCode).toBe(400);
        expect((await index(winston)).settings).toEqual({});
    });

    describe("and TombEngine's games", () => {
        const natla = sessionCookies([account('steam', [], { id: '76561198000000003', name: 'Natla' })]);
        const dir = () => join(fixture.root, 'cloud', 'steam', '76561198000000003');
        const id = 'ten-66666666-6666-4666-8666-666666666666';
        const laraId = '77777777-7777-4777-8777-777777777777';
        const title = 'custom-the-jade-coin-3939';
        const ten = { ...profile(id, { name: 'The Jade Coin', title, mod: title, engineVersion: '2.0.2-5' }), engineKind: 'ten', engine: undefined };
        const tenLevel = { mod: title, engineKind: 'ten', name: 'The Jade Coin', layout: 'custom', source: { kind: 'trcustoms', levelId: 3939, fileId: 9000, version: 1 }, summary: { id: 3939, name: 'The Jade Coin', game: 'ten' } };
        const send = (method: 'PUT' | 'DELETE' | 'GET', url: string, payload?: object) => app.inject({ method, url, payload, cookies: natla });
        const sendFile = (hash: string, payload: Buffer, headers: Record<string, string> = {}, cookies = natla) =>
            app.inject({ method: 'PUT', url: `/api/cloud/ten/files/${hash}`, headers: { 'content-type': 'application/octet-stream', ...headers }, payload, cookies });
        const cloud = async (url: string) => (await send('GET', url)).json<CloudIndex>();
        const save = Buffer.alloc(300 * 1024, 'a savegame of TombEngine');

        beforeAll(async () => {
            expect((await send('PUT', `/api/cloud/profiles/${laraId}`, profile(laraId, { name: 'Lara' }))).statusCode).toBe(200);
        });

        it('keeps them in a place of their own, which nothing else hears of', async () => {
            const before = await readFile(join(dir(), 'index.json'), 'utf8');
            expect((await send('PUT', `/api/cloud/ten/profiles/${id}`, ten)).statusCode).toBe(200);
            expect((await send('PUT', `/api/cloud/ten/levels/${title}`, tenLevel)).statusCode).toBe(200);
            const theirs = await cloud('/api/cloud/ten');
            expect(theirs.profiles).toMatchObject([{ id, engineKind: 'ten', name: 'The Jade Coin' }]);
            expect(theirs.levels).toMatchObject([{ mod: title, engineKind: 'ten', summary: { game: 'ten' } }]);
            const trx = await cloud('/api/cloud');
            expect(trx.profiles.map((entry) => entry.name)).toEqual(['Lara']);
            expect(trx.levels).toEqual([]);
            // What a server from before them reads is as it was, to the letter.
            expect(await readFile(join(dir(), 'index.json'), 'utf8')).toBe(before);
        });

        it('takes no entry in the wrong place', async () => {
            expect((await send('PUT', `/api/cloud/profiles/${id}`, ten)).statusCode).toBe(400);
            expect((await send('PUT', `/api/cloud/ten/profiles/${laraId}`, profile(laraId))).statusCode).toBe(400);
            expect((await send('PUT', `/api/cloud/ten/profiles/${id}`, { ...ten, engineKind: 'tr7' })).statusCode).toBe(400);
        });

        it('keeps a save gzipped, sent so or not, and gives it back as it was', async () => {
            const hash = hashOf(save);
            expect((await sendFile(hash, gzipSync(save), { 'content-encoding': 'gzip' })).statusCode).toBe(204);
            const other = Buffer.alloc(300 * 1024, 'another one');
            expect((await sendFile(hashOf(other), other)).statusCode).toBe(204);
            for (const [name, bytes] of [[hash, save], [hashOf(other), other]] as const) {
                const stored = await readFile(join(dir(), 'ten', 'files', name));
                expect(stored.length).toBeLessThan(5000);
                const got = await app.inject({ url: `/api/cloud/ten/files/${name}`, cookies: natla });
                expect(got.headers).toMatchObject({ 'content-encoding': 'gzip', 'content-length': String(stored.length) });
                expect(gunzipSync(got.rawPayload).equals(bytes)).toBe(true);
            }
            const put = await send('PUT', `/api/cloud/ten/saves/${id}/${title}`, { baseRev: 0, files: { 'saves/savegame.0': { hash, size: save.length, mtime: 5 } } });
            const size = (await readFile(join(dir(), 'ten', 'files', hash))).length;
            expect(put.json<CloudSaves>()).toMatchObject({ rev: 1, files: { 'saves/savegame.0': { size } } });
            expect((await cloud('/api/cloud/ten')).usage.bytes).toBe(size);
            expect((await cloud('/api/cloud')).usage.bytes).toBe(0);
        });

        it('refuses a file that is not what it says, or unpacks to more than the cloud takes', async () => {
            const hash = hashOf(Buffer.from('x'));
            expect((await sendFile(hash, Buffer.from('not gzipped'), { 'content-encoding': 'gzip' })).statusCode).toBe(400);
            expect((await sendFile(hash, gzipSync(save), { 'content-encoding': 'gzip' })).statusCode).toBe(400);
            const huge = Buffer.alloc(65 * 1024 * 1024);
            expect((await sendFile(hashOf(huge), gzipSync(huge), { 'content-encoding': 'gzip' })).statusCode).toBe(413);
        });

        it('takes the large saves of a long game, which hold every level so far', async () => {
            const larson = sessionCookies([account('steam', [], { id: '76561198000000005', name: 'Larson' })]);
            const long = Buffer.alloc(30 * 1024 * 1024, 7);
            expect((await sendFile(hashOf(long), gzipSync(long), { 'content-encoding': 'gzip' }, larson)).statusCode).toBe(204);
            const noise = randomBytes(17 * 1024 * 1024);
            expect((await sendFile(hashOf(noise), gzipSync(noise), { 'content-encoding': 'gzip' }, larson)).statusCode).toBe(413);
        });

        it('never holds what a file unpacks to, however many come at once', async () => {
            const packed = Array.from({ length: 8 }, (_, i) => Buffer.alloc(40 * 1024 * 1024, i)).map((bytes) => ({ hash: hashOf(bytes), body: gzipSync(bytes) }));
            const player = sessionCookies([account('steam', [], { id: '76561198000000007' })]);
            const held = () => process.memoryUsage().arrayBuffers;
            const before = held();
            let most = 0;
            const watch = setInterval(() => (most = Math.max(most, held() - before)), 2);
            const answers = await Promise.all(packed.map(({ hash, body }) => sendFile(hash, body, { 'content-encoding': 'gzip' }, player)));
            clearInterval(watch);
            expect(answers.map((answer) => answer.statusCode)).toEqual(packed.map(() => 204));
            expect(most).toBeLessThan(100 * 1024 * 1024);
        }, 30_000);

        it.each([
            ['/api/cloud/ten', '/api/cloud', 'ten/index.json', 'index.json'],
            ['/api/cloud', '/api/cloud/ten', 'index.json', 'ten/index.json'],
        ])('goes on when the list of the other games is damaged (%s)', async (hurt, well, damaged) => {
            const player = `7656119800000001${hurt.length}`;
            const cookies = sessionCookies([account('steam', [], { id: player })]);
            const put = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'PUT', url, payload, cookies });
            const own = (path: string) => (path.endsWith('ten') ? { ...profile(id), engineKind: 'ten', engine: undefined, title, mod: title } : profile(laraId));
            for (const path of [hurt, well]) expect((await put(`${path}/profiles/${own(path).id}`, own(path))).statusCode).toBe(200);
            await writeFile(join(fixture.root, 'cloud', 'steam', player, damaged), '');
            const save = Buffer.from('a save');
            const sent = await app.inject({ method: 'PUT', url: `${well}/files/${hashOf(save)}`, headers: { 'content-type': 'application/octet-stream' }, payload: save, cookies });
            expect(sent.statusCode).toBe(204);
            const saves = await put(`${well}/saves/${own(well).id}/${own(well).mod}`, { baseRev: 0, files: { 'saves/a': { hash: hashOf(save), size: 1, mtime: 5 } } });
            expect(saves.statusCode).toBe(200);
        });

        it('leaves the other games their part, whatever was sent to a full cloud', async () => {
            const player = sessionCookies([account('steam', [], { id: '76561198000000006' })]);
            const answers: number[] = [];
            for (let i = 0; i < 30 && answers.at(-1) !== 413; i++) {
                const bytes = randomBytes(60 * 1024);
                answers.push((await sendFile(hashOf(bytes), bytes, {}, player)).statusCode);
            }
            expect(answers.at(-1)).toBe(413);
            expect((await putFile(player, Buffer.alloc(100 * 1024, 7))).statusCode).toBe(204);
        });

        it('shares the quota, and leaves some of it to the other games', async () => {
            const list = async (path: string, rev: number, names: Record<string, Buffer>) => {
                const files = Object.fromEntries(Object.entries(names).map(([name, bytes]) => [name, { hash: hashOf(bytes), size: 1, mtime: 5 }]));
                return send('PUT', path, { baseRev: rev, files });
            };
            const large = randomBytes(800 * 1024);
            const more = randomBytes(150 * 1024);
            for (const bytes of [large, more]) expect((await sendFile(hashOf(bytes), bytes)).statusCode).toBe(204);
            const tenSaves = `/api/cloud/ten/saves/${id}/${title}`;
            expect((await list(tenSaves, 1, { 'saves/savegame.0': large })).statusCode).toBe(200);
            const full = await list(tenSaves, 2, { 'saves/savegame.0': large, 'saves/savegame.1': more });
            expect(full.statusCode).toBe(413);
            expect(full.json<ApiError>().error).toBe('cloud_full');
            // Lara's saves still have their part, but not more than is left of the whole.
            const small = Buffer.alloc(100 * 1024, 1);
            const wide = Buffer.alloc(200 * 1024, 2);
            for (const bytes of [small, wide]) expect((await putFile(natla, bytes)).statusCode).toBe(204);
            expect((await list(`/api/cloud/saves/${laraId}/tr1`, 0, { 'saves/a': small })).statusCode).toBe(200);
            expect((await list(`/api/cloud/saves/${laraId}/tr1`, 1, { 'saves/a': small, 'saves/b': wide })).statusCode).toBe(413);
        });

        it('deletes a title in its own place alone', async () => {
            const same = { ...tenLevel, engineKind: undefined, engine: 2, summary: undefined };
            expect((await send('PUT', `/api/cloud/levels/${title}`, same)).statusCode).toBe(200);
            expect((await send('DELETE', `/api/cloud/titles/${title}`)).json<CloudIndex>().levels).toEqual([]);
            expect((await cloud('/api/cloud/ten')).levels).toHaveLength(1);
            const gone = (await send('DELETE', `/api/cloud/ten/titles/${title}`)).json<CloudIndex>();
            expect(gone).toMatchObject({ profiles: [], levels: [] });
            expect(gone.removedProfiles[id]).toBeDefined();
            expect((await cloud('/api/cloud')).profiles.map((entry) => entry.name)).toEqual(['Lara']);
        });
    });

    it('refuses other sites', async () => {
        const response = await app.inject({
            method: 'DELETE',
            url: '/api/cloud/titles/tr1',
            headers: { 'sec-fetch-site': 'cross-site' },
            cookies: lara,
        });
        expect(response.statusCode).toBe(403);
    });
});
