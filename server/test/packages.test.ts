// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CustomLevelDetails } from '../../shared/api.ts';
import { customMod } from '../../src/games/catalog.ts';
import { LevelPackages, trcustomsMod } from '../src/packages.ts';
import type { Checker, PackVerdict } from '../src/unplayable.ts';
import { listZip, readZipEntry } from '../src/zip.ts';

let root: string;
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'packages-'));
});
afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

function level(overrides: Partial<CustomLevelDetails> = {}): CustomLevelDetails {
    return {
        id: 3835,
        name: 'TR Advent Calendar 2025 - A (Not So) Peaceful Christmas',
        game: 2,
        engineName: 'TR2',
        authors: [],
        difficulty: null,
        duration: null,
        rating: null,
        genres: [],
        cover: null,
        releaseDate: '',
        downloads: 0,
        reviews: 0,
        file: { id: 900, version: 2, sizeBytes: 100, url: '/api/trcustoms/files/900' },
        description: '',
        tags: [],
        screenshots: [],
        walkthroughs: 0,
        lastUpdated: '',
        pageUrl: '',
        ...overrides,
    };
}

function checker(verdict: (outDir: string, modId: string) => Promise<PackVerdict>): Checker & { packs: string[] } {
    const packs: string[] = [];
    return {
        version: 'conv-1',
        packs,
        check: async () => ({ verdict: 'playable' }),
        pack: async (archive, title, modId, outDir) => {
            packs.push(`${title}|${modId}`);
            return verdict(outDir, modId);
        },
    };
}

async function put(path: string, text: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
}

function packages(check: Checker | null, originals: Record<string, string> = {}, now: () => number = Date.now) {
    const downloads: number[] = [];
    const store = new LevelPackages({
        dir: join(root, 'packages'),
        checker: check,
        describe: async () => level(),
        download: async (fileId, to) => {
            downloads.push(fileId);
            await put(to, 'archive bytes');
        },
        original: async (game, kind, name) => {
            const text = originals[`${game}/${kind}/${name}`];
            if (text === undefined) return null;
            const file = kind === 'music' ? `${name}.ogg` : name;
            return {
                name: file,
                read: async () => {
                    if (text === 'damaged') throw new Error('It cannot be read.');
                    return new TextEncoder().encode(text);
                },
            };
        },
        maxBytes: 1024 ** 3,
        now,
        log: { info: () => {}, warn: () => {} },
    });
    return { store, downloads };
}

const packaged = async (outDir: string, modId: string): Promise<PackVerdict> => {
    await put(join(outDir, 'games', modId, 'gameflow.json5'), '{ "engine": 2 }');
    await put(join(outDir, 'games', modId, 'levels', 'level1.tr2'), 'level one');
    return {
        verdict: 'packaged',
        engine: 2,
        extendsMod: 'tr2',
        needs: [
            { kind: 'level', name: 'house.tr2', to: 'levels/house.tr2' },
            { kind: 'music', name: '64', to: 'music/64' },
        ],
    };
};

describe('trcustomsMod', () => {
    it('names a level as the page does', () => {
        for (const name of ['TR Advent Calendar 2025 - A (Not So) Peaceful Christmas', 'Natla Technologies', 'Ñandú: São Paulo', '???']) {
            expect(trcustomsMod(name, 12)).toBe(`${customMod(name).slice(0, 40)}-12`);
        }
        expect(trcustomsMod('TR Advent Calendar 2025 - A (Not So) Peaceful Christmas', 3835)).toBe('custom-tr-advent-calendar-2025-a-not-so--3835');
    });
});

describe('LevelPackages', () => {
    it('converts a level once, with the original files it needs, and serves it', async () => {
        const check = checker(packaged);
        const { store, downloads } = packages(check, { 'tr2/level/house.tr2': 'house', 'tr2/music/64': 'track' });
        await store.start();

        const first = await store.request(level(), {}, 'a');
        expect(first.status === 'queued' || first.status === 'converting').toBe(true);
        expect(first.mod).toBe('custom-tr-advent-calendar-2025-a-not-so--3835');
        await store.idle();

        const ready = await store.request(level(), {}, 'a');
        expect(ready).toMatchObject({ status: 'ready', mod: 'custom-tr-advent-calendar-2025-a-not-so--3835', engine: 2, fileId: 900, version: 2 });
        if (ready.status !== 'ready') return;
        const path = await store.packageFile(ready.url.slice(ready.url.lastIndexOf('/') + 1));
        expect(path).not.toBeNull();
        const entries = await listZip(path!);
        const names = entries.map((entry) => entry.path).sort();
        const mod = ready.mod;
        expect(names).toEqual([`games/${mod}/gameflow.json5`, `games/${mod}/levels/house.tr2`, `games/${mod}/levels/level1.tr2`, `games/${mod}/music/64.ogg`]);
        const level1 = entries.find((entry) => entry.path.endsWith('level1.tr2'))!;
        expect(new TextDecoder().decode(await readZipEntry(path!, level1))).toBe('level one');

        expect(downloads).toEqual([900]);
        expect(check.packs).toEqual([`TR Advent Calendar 2025 - A (Not So) Peaceful Christmas|${mod}`]);
    });

    it('keeps the directory and title it is given', async () => {
        const check = checker(packaged);
        const { store } = packages(check, { 'tr2/level/house.tr2': 'h', 'tr2/music/64': 't' });
        await store.start();
        await store.request(level(), { mod: 'custom-advent-3835', title: 'Advent' }, 'a');
        await store.idle();
        expect(await store.request(level(), { mod: 'custom-advent-3835' }, 'a')).toMatchObject({ status: 'ready', mod: 'custom-advent-3835' });
        expect(check.packs).toEqual(['Advent|custom-advent-3835']);
        await expect(store.request(level(), { mod: '../etc' }, 'a')).rejects.toThrow(/mod/);
    });

    it('says when TRX cannot play a level', async () => {
        const { store } = packages(checker(async () => ({ verdict: 'unplayable', reason: 'It is a Remastered mod.' })));
        await store.start();
        await store.request(level(), {}, 'a');
        await store.idle();
        expect(await store.request(level(), {}, 'a')).toMatchObject({ status: 'unplayable', reason: 'It is a Remastered mod.' });
        expect(await store.request(level({ game: null, engineName: 'TEN' }), {}, 'a')).toMatchObject({ status: 'unplayable' });
    });

    it('fails when the original files it needs are missing', async () => {
        const { store } = packages(checker(packaged));
        await store.start();
        await store.request(level(), {}, 'a');
        await store.idle();
        const status = await store.request(level(), {}, 'a');
        expect(status.status).toBe('failed');
        if (status.status === 'failed') expect(status.message).toMatch(/house\.tr2/);
    });

    it('does without a film the server lacks', async () => {
        const { store } = packages(checker(async (outDir, modId) => {
            await put(join(outDir, 'games', modId, 'gameflow.json5'), '{ "engine": 2 }');
            return { verdict: 'packaged', engine: 2, extendsMod: 'tr2', needs: [{ kind: 'fmv', name: 'logo.rpl', to: 'fmv/logo.rpl' }, { kind: 'fmv', name: 'end.rpl', to: 'fmv/end.rpl' }] };
        }), { 'tr2/fmv/end.rpl': 'the end' });
        await store.start();
        await store.request(level(), {}, 'a');
        await store.idle();
        const ready = await store.request(level(), {}, 'a');
        expect(ready.status).toBe('ready');
        if (ready.status !== 'ready') return;
        const path = await store.packageFile(ready.url.slice(ready.url.lastIndexOf('/') + 1));
        expect((await listZip(path!)).map((entry) => entry.path).sort()).toEqual([`games/${ready.mod}/fmv/end.rpl`, `games/${ready.mod}/gameflow.json5`]);
    });

    it('does without a track the server lacks, and packages the level anew once it has it', async () => {
        let time = Date.parse('2026-12-29T12:00:00Z');
        const originals: Record<string, string> = { 'tr2/level/house.tr2': 'house' };
        const check = checker(packaged);
        const { store } = packages(check, originals, () => time);
        const files = async (): Promise<string[]> => {
            const status = await store.request(level(), {}, 'a');
            expect(status.status).toBe('ready');
            if (status.status !== 'ready') return [];
            const path = await store.packageFile(status.url.slice(status.url.lastIndexOf('/') + 1));
            return (await listZip(path!)).map((entry) => entry.path.split('/').slice(2).join('/')).sort();
        };
        const without = ['gameflow.json5', 'levels/house.tr2', 'levels/level1.tr2'];
        await store.start();
        await store.request(level(), {}, 'a');
        await store.idle();
        expect(await files()).toEqual(without);
        // Still without it, there is nothing to make anew.
        time += 3_600_000;
        expect(await files()).toEqual(without);
        expect(check.packs).toHaveLength(1);

        // The server has it now, but cannot read it: that is tried once, not over and over.
        originals['tr2/music/64'] = 'damaged';
        expect((await store.request(level(), {}, 'a')).status).toBe('converting');
        await store.idle();
        expect(await files()).toEqual(without);
        expect(check.packs).toHaveLength(2);

        originals['tr2/music/64'] = 'track';
        time += 3_600_000;
        expect((await store.request(level(), {}, 'a')).status).toBe('converting');
        expect((await store.request(level(), {}, 'b')).status).toBe('converting');
        await store.idle();
        expect(await files()).toEqual([...without, 'music/64.ogg']);
        time += 3_600_000;
        expect(await files()).toHaveLength(4);
        expect(check.packs).toHaveLength(3);
    });

    it('keeps giving the level without the track while it cannot be made anew', async () => {
        const originals: Record<string, string> = { 'tr2/level/house.tr2': 'house' };
        let fails = false;
        const check = checker(async (outDir, modId) => (fails ? { verdict: 'error', message: 'Something broke.' } : packaged(outDir, modId)));
        const { store } = packages(check, originals);
        await store.start();
        await store.request(level(), {}, 'a');
        await store.idle();
        fails = true;
        originals['tr2/music/64'] = 'track';
        // Another start of the server, which remembers nothing but the package.
        const { store: next } = packages(check, originals);
        await next.start();
        expect((await next.request(level(), {}, 'a')).status).toBe('converting');
        await next.idle();
        expect((await next.request(level(), {}, 'a')).status).toBe('ready');
        expect(check.packs).toHaveLength(2);
        const { store: idle } = packages(null, originals);
        expect((await idle.request(level(), {}, 'a')).status).toBe('failed');
    });

    it('cannot convert without a checker', async () => {
        const { store } = packages(null);
        await store.start();
        expect(await store.request(level(), {}, 'a')).toMatchObject({ status: 'failed' });
    });
});
