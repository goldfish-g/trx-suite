// @vitest-environment node
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { CustomLevelDetails, CustomLevelPage, CustomLevelSummary, LevelPackageStatus } from '../../shared/api.ts';
import { createHeldBack, heldBack, heldByVerdict, heldEverywhere, markedByNeeds, noteOn, parseHeldBack } from '../src/held-back.ts';
import { fakeFetch, json, makeApp, makeFixture, type Fixture } from './helpers.ts';

const SITE = 'https://trcustoms.test';

/** What TRCustoms says of a level with these files, the newest last. */
const level = (id: number, files: number[], engine = 6) => ({
    id,
    name: `Level ${id}`,
    engine: { id: engine, name: engine === 6 ? 'TEN' : 'TR1' },
    files: files.map((file, index) => ({ id: file, version: index + 1, size: 10 })),
    last_file: { id: files.at(-1), version: files.length, size: 10 },
});
const LEVELS = [level(3808, [41, 42]), level(3830, [51]), level(3930, [61]), level(3906, [71]), level(3455, [81]), level(4000, [91], 5)];

let fixture: Fixture;
let app: FastifyInstance;
let asked: string[];
let reachable: boolean;
let now: number;

const list = (content: unknown) => writeFile(join(fixture.dataDir, 'held-back.json'), typeof content === 'string' ? content : JSON.stringify(content));
const levels = async () => {
    const page = (await app.inject({ url: '/api/trcustoms/levels?game=ten' })).json<CustomLevelPage>();
    return new Map<number, CustomLevelSummary>(page.levels.map((each) => [each.id, each]));
};
const file = (id: number) => app.inject({ url: `/api/trcustoms/files/${id}` });

beforeEach(async () => {
    fixture = await makeFixture();
    await rm(join(fixture.dataDir, 'held-back.json'), { force: true });
    asked = [];
    reachable = true;
    now = Date.parse('2026-12-27T12:00:00Z');
    const routes: Parameters<typeof fakeFetch>[0] = {
        [`${SITE}/api/levels/`]: () => json({ current_page: 1, last_page: 1, total_count: LEVELS.length, results: LEVELS }),
    };
    for (const each of LEVELS) {
        routes[`${SITE}/api/levels/${each.id}/`] = () => {
            asked.push(`level ${each.id}`);
            return reachable ? json(each) : json({}, 500);
        };
        for (const { id } of each.files) routes[`${SITE}/api/level_files/${id}/download/`] = () => new Response(`archive ${id}`);
    }
    app = await makeApp(fixture, { tenGames: true }, { fetch: fakeFetch(routes).fetch, now: () => now });
});
afterEach(async () => {
    await app.close();
    await fixture.cleanup();
});

describe('the levels held back', () => {
    it('follows the list that comes with the server until there is another', async () => {
        const offered = await levels();
        expect(offered.get(3808)).toMatchObject({ held: { card: "Author's rights", on: 'all' }, unplayable: expect.stringContaining('written permission') });
        for (const id of [3930, 3906, 3455]) expect(offered.get(id)).not.toHaveProperty('held');
        expect((await app.inject({ url: '/api/trcustoms/levels/3808' })).json<CustomLevelDetails>().held?.on).toBe('all');
    });

    it('changes with the file, without a restart, and keeps the last good list through a mistake', async () => {
        await list({ games: { 3455: { why: 'withdrawn' } } });
        expect((await levels()).get(3455)?.held).toMatchObject({ card: 'Withdrawn by its author', on: 'all' });
        expect((await levels()).get(3808)).not.toHaveProperty('held');

        await list({ games: { 3455: { why: 'withdrawn' }, 3930: { why: 'keyboard', on: 'phone' } } });
        expect((await levels()).get(3930)).toMatchObject({ held: { card: 'Needs a keyboard', on: 'phone' } });
        expect((await levels()).get(3930)).not.toHaveProperty('unplayable');
        await list('{ "games": { "3455": ');
        expect((await levels()).get(3455)?.held?.card).toBe('Withdrawn by its author');
        await list({ games: { 3808: { why: 'no such reason' } } });
        expect((await levels()).get(3455)?.held?.card).toBe('Withdrawn by its author');

        await list({ reasons: { withdrawn: { card: 'Gone', page: 'It is gone.' } }, games: { 3808: { why: 'withdrawn' } } });
        expect((await levels()).get(3808)?.held).toEqual({ card: 'Gone', page: 'It is gone.', on: 'all' });
        expect((await levels()).get(3455)).not.toHaveProperty('held');
    });

    it('passes on no version of a level held back everywhere, whoever asks', async () => {
        await list({ games: { 3808: { why: 'rights' }, 3830: { why: 'rights' }, 3930: { why: 'keyboard', on: 'phone' } } });
        for (const id of [41, 42, 51]) {
            const answer = await file(id);
            expect(answer.statusCode).toBe(403);
            expect(answer.json()).toMatchObject({ error: 'held_back', message: expect.stringContaining('written permission') });
        }
        // On phones alone: nobody can tell what asks for a file.
        expect((await file(61)).body).toBe('archive 61');
        expect((await file(81)).body).toBe('archive 81');
        // Looked up once.
        expect(asked).toEqual(['level 3808', 'level 3830']);
    });

    it('hears of a new version, and goes by the ones it knew when TRCustoms does not answer', async () => {
        await file(81);
        LEVELS[0]!.files.push({ id: 43, version: 3, size: 10 });
        now += 61 * 60_000;
        reachable = false;
        expect((await file(42)).statusCode).toBe(403);
        reachable = true;
        await file(81);
        // Its answer comes while this one goes by the one from before.
        await vi.waitFor(async () => expect((await file(43)).statusCode).toBe(403));
        LEVELS[0]!.files.pop();
        expect((await file(42)).statusCode).toBe(403);
    });

    it('makes no package of one for a handheld', async () => {
        await list({ games: { 4000: { why: 'withdrawn' } } });
        const answer = (await app.inject({ method: 'POST', url: '/api/trcustoms/levels/4000/package', payload: {} })).json<LevelPackageStatus>();
        expect(answer).toMatchObject({ status: 'unplayable', reason: 'The author asked Tombs Nexus not to offer this game.' });
    });
});

describe('the list itself', () => {
    const log = { info: vi.fn(), warn: vi.fn() };

    it('comes without a mistake', async () => {
        const shipped = await createHeldBack(join(fixture.root, 'none.json'), log)();
        expect(heldEverywhere(shipped)).toEqual([3808, 3830]);
        for (const id of shipped.games.keys()) expect(heldBack(shipped, id) ?? noteOn(shipped, id)).toBeDefined();
        expect(log.warn).not.toHaveBeenCalled();
    });

    it.each([
        ['no list', '[]', 'object'],
        ['no level', '{"games":{"abc":{"why":"a"}}}', '"abc"'],
        ['a slip in a word', '{"reasons":{"a":{"card":"A","page":"B"}},"games":{"1":{"why":"a","one":"phone"}}}', '"one"'],
        ['nowhere', '{"reasons":{"a":{"card":"A","page":"B"}},"games":{"1":{"why":"a","on":"phones"}}}', '"phone"'],
        ['no reason', '{"games":{"1":{}}}', 'neither'],
        ['both an offer and a reason', '{"reasons":{"a":{"card":"A","page":"B"}},"games":{"1":{"why":"a","offer":true}}}', '"offer"'],
        ['an unknown reason', '{"games":{"1":{"why":"a"}}}', '"a"'],
        ['a reason without words', '{"reasons":{"a":{"page":"B"}}}', '"a"'],
    ])('is refused with %s, and says where', (_, text, said) => {
        expect(() => parseHeldBack(text)).toThrow(said);
    });

    it('has words for what the converters say', async () => {
        const shipped = await createHeldBack(join(fixture.root, 'none.json'), log)();
        const card = (sentence: string) => heldByVerdict(shipped, 7, sentence).card;
        expect(card('TRX cannot play this level: it is a mod of Tomb Raider I-III Remastered, which comes as a Windows program (a.exe) that runs…')).toBe('Remastered mod');
        expect(card('TRX cannot play this level: it comes as a Windows program (a.exe) and has no level files TRX can read.')).toBe('Windows program only');
        expect(card('TRX cannot play this level: its files hold no level.')).toBe('No level inside');
        expect(card('TRX cannot play this level yet: a.tr2 uses Tomb Raider III objects it does not support (object slot 12).')).toBe('Not playable yet');
        expect(card('This game has no levels.')).toBe('No level inside');
        expect(card('This game only runs in an engine its author changed for it.')).toBe('Needs its own engine');
        expect(heldByVerdict(shipped, 7, 'This game was made for a newer TombEngine than the one in Tombs Nexus.')).toMatchObject({ card: 'Not playable yet', page: expect.stringContaining('newer TombEngine') });
        expect(card("This game was made with an older TombEngine, whose levels can't be played yet: a.ten.")).toBe('Not playable yet');
        expect(heldByVerdict(shipped, 7, 'Something else.')).toEqual({ card: 'Not playable', page: 'Something else.', on: 'all', fileId: 7 });
    });

    it('marks a game by what its files tell, unless the list says otherwise', async () => {
        const shipped = await createHeldBack(join(fixture.root, 'none.json'), log)();
        const game = { id: 7, file: { id: 70 } };
        const gigabyte = 2 ** 30;
        expect(markedByNeeds(shipped, game, undefined)).toEqual({});
        expect(markedByNeeds(shipped, game, { online: false, largestLevel: gigabyte / 4 })).toEqual({});
        expect(markedByNeeds(shipped, game, { online: true, largestLevel: gigabyte })).toMatchObject({
            held: { card: 'Too big for phones', on: 'phone', fileId: 70 },
            note: { card: 'Online play not available' },
        });
        const offered = parseHeldBack('{"games":{"7":{"offer":true}}}', shipped.reasons);
        expect(markedByNeeds(offered, game, { online: true, largestLevel: gigabyte })).toEqual({ note: expect.objectContaining({ card: 'Online play not available' }) });
    });
});
