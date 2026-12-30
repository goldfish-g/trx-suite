// The game flow of an old game, data\tombPC.dat: which of several files the
// original program read, and what it gave Lara beside what the flow says.
import { describe, expect, it } from 'vitest';
import { keepAuthorSettings } from '../../../converter/client/src/converter/authorsettings.ts';
import { nameTracks } from '../../../converter/client/src/converter/cdaudio.ts';
import { processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { readLevelObjects } from '../../../converter/client/src/converter/level.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import { parseJSON5 } from '../../../converter/client/src/converter/json5.ts';
import { flattenStrings } from '../../../converter/client/src/converter/strings.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

// The script's opcodes, and the numbers of some items at the start of a level.
const START = 4, COMPLETE = 6, END = 9, NO_WEAPONS = 14, NO_AMMO = 22, GIVE = 18;
const [PISTOLS, SHOTGUN, SHELLS, FLARE] = [1000, 1001, 1008, 1014];

/** Text as the script holds it, a byte for a letter, and as many texts as asked for. */
const block = (names: string[], count = names.length): number[] => {
    const texts = Array.from({ length: count }, (_, i) => [...(names[i] ?? '')].map((letter) => letter.charCodeAt(0)).concat(0));
    return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
};

/** A script with these levels, their titles, what each entry says before it starts a level, and which one it starts where that is not its own. */
function script(levels: string[], says: Record<number, number[]> = {}, titles = levels, starts: Record<number, number> = {}): Uint8Array {
    // The first sequence is the title's.
    const sequences = [s16(END), ...levels.map((_, i) => s16(...(says[i] ?? []), START, starts[i] ?? i, COMPLETE, END))];
    return Uint8Array.from([
        ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(levels.length), ...zeros(58), // options
        ...block(titles), ...block([]), ...block([]), ...block([]), ...block(levels.map((name) => `data\\${name.toUpperCase()}`)), ...block([]),
        ...s16(...sequences.map((_, i) => sequences.slice(0, i).flat().length)), ...s16(sequences.flat().length), ...sequences.flat(),
    ]);
}

/** A level with nothing in it but these things, by their numbers. */
const level = (game: number, things: number[] = []): Uint8Array => Uint8Array.from([
    ...s32(game === 2 ? 45 : 0xff180038), ...zeros(1792 + 86), ...s32(things.length), ...things.flatMap((thing) => [...s16(thing), ...zeros(22)]), ...zeros(256),
]);
/** The numbers of four puzzle pieces, four keys, two pickups and, in III, four artefacts. */
const things = (game: number): number[] => (game === 2 ? [174, 175, 176, 177, 193, 194, 195, 196, 205, 206] : [205, 206, 207, 208, 224, 225, 226, 227, 236, 237, 240, 241, 242, 243]);
const mod = 'custom-1';

/** The game flow of a game with these levels, those the archive brings, and what the script says. */
async function flow(game: number, levels: string[], says: Record<number, number[]> = {}, brings = levels, upload: MappedFile[] = []) {
    const files = await setupCustomGameflow([
        { path: `games/${mod}/tombpc.dat`, data: script(levels, says) },
        ...brings.map((name) => ({ path: `games/${mod}/levels/${name}`, data: level(game) })),
    ], mod, game, false);
    keepAuthorSettings(files, mod, game, upload);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { levels: out } = JSON.parse(new TextDecoder().decode(files.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data)) as { levels: any[] };
    /** What a level takes from Lara and gives her, in short. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return out.map(({ sequence }) => sequence.filter((event: any) => /^(give|remove)_/.test(event.type)).map((event: any) => (event.type === 'give_item' ? `${event.quantity ?? 1} ${event.object_id.replace('_item', '')}` : event.type)));
}

describe('what Lara has at the start', () => {
    const LEVELS = ['home.tr2', 'one.tr2', 'two.tr2'];
    const MEDICINE = ['1 small_medipack', '1 large_medipack', '2 flare'];

    it('is what the original program gave her in the first level, and nothing at home or later', async () => {
        expect(await flow(2, LEVELS)).toEqual([[], ['1 shotgun', ...MEDICINE], []]);
        expect(await flow(3, LEVELS)).toEqual([[], MEDICINE, []]);
        expect(await flow(2, LEVELS, {}, ['one.tr2', 'two.tr2'])).toEqual([['1 shotgun', ...MEDICINE], []]);
    });

    it('comes on top of what the game flow gives her', async () => {
        expect((await flow(2, LEVELS, { 1: [GIVE, PISTOLS, GIVE, SHELLS, GIVE, FLARE] }))[1])
            .toEqual(['1 pistols', '1 shotgun_ammo', '1 flare', '1 shotgun', ...MEDICINE]);
        expect((await flow(3, LEVELS, { 1: [GIVE, 1016] }))[1]).toEqual(['1 flare', ...MEDICINE]);
    });

    // No archive we know gives the MP5 or its clips, or the Desert Eagle's, but the program knows them by these numbers.
    it('goes by the numbers the program has for the guns of Tomb Raider III and what they are loaded with', async () => {
        const guns = ['pistols', 'shotgun', 'desert_eagle', 'uzis', 'harpoon_gun', 'mp5', 'rocket_gun', 'grenade_gun'];
        const loads = ['pistols', 'shotgun', 'desert_eagle', 'uzis', 'harpoon_gun', 'mp5', 'rocket', 'grenade'].map((gun) => `${gun}_ammo`);
        const all = [...guns, ...loads].map((name) => `1 ${name}`);
        expect((await flow(3, LEVELS, { 1: all.flatMap((_, i) => [GIVE, 1000 + i]) }))[1]).toEqual([...all, ...MEDICINE]);
    });

    it('is all but the weapons where the game flow takes those: the shells of the shotgun stay', async () => {
        expect((await flow(2, LEVELS, { 1: [NO_WEAPONS] }))[1]).toEqual(['remove_weapons', '1 shotgun_ammo', ...MEDICINE]);
        expect((await flow(2, LEVELS, { 1: [NO_WEAPONS, GIVE, SHOTGUN] }))[1]).toEqual(['remove_weapons', '1 shotgun', '1 shotgun_ammo', ...MEDICINE]);
        expect((await flow(3, LEVELS, { 1: [NO_WEAPONS] }))[1]).toEqual(['remove_weapons', ...MEDICINE]);
    });

    it('is nothing where it takes the ammunition too, but for a small medipack in Tomb Raider III', async () => {
        expect((await flow(2, LEVELS, { 1: [NO_WEAPONS, NO_AMMO] }))[1]).toEqual(['remove_weapons', 'remove_ammo']);
        expect((await flow(3, LEVELS, { 1: [NO_WEAPONS, NO_AMMO] }))[1]).toEqual(['remove_weapons', 'remove_ammo', '1 small_medipack']);
        expect((await flow(3, LEVELS, { 1: [NO_AMMO] }))[1]).toEqual(['remove_ammo', '1 small_medipack']);
    });

    // The program has room for 32 rewards for secrets, and the gifts stand right behind them.
    it('comes with what a number past the end of the rewards for secrets gave', async () => {
        expect((await flow(2, LEVELS, { 1: [NO_WEAPONS, GIVE, 32, GIVE, 3] }))[1]).toEqual(['remove_weapons', '1 pistols', '1 shotgun_ammo', ...MEDICINE]);
        expect((await flow(3, LEVELS, { 1: [NO_AMMO, NO_WEAPONS, GIVE, 33, GIVE, 34], 2: [NO_WEAPONS, GIVE, 35, GIVE, 38] })).slice(1))
            .toEqual([['remove_ammo', 'remove_weapons', '1 shotgun', '1 desert_eagle', '1 small_medipack'], ['remove_weapons', '1 uzis', '1 rocket_gun']]);
        expect((await flow(2, LEVELS, { 1: [GIVE, 27, GIVE, 31, GIVE, 59, GIVE, 240, GIVE, 1027] }))[1]).toEqual(['1 shotgun', ...MEDICINE]);
    });

    it('has the pistols again after a level that took them, but not where that takes them too', async () => {
        const levels = ['home.tr2', 'one.tr2', 'two.tr2', 'three.tr2', 'four.tr2'];
        for (const game of [2, 3]) {
            expect((await flow(game, levels, { 1: [NO_WEAPONS], 2: [NO_WEAPONS] })).slice(2)).toEqual([['remove_weapons'], ['1 pistols'], []]);
            expect((await flow(game, levels, { 2: [NO_WEAPONS], 3: [NO_WEAPONS, GIVE, PISTOLS] })).slice(2)).toEqual([['remove_weapons'], ['remove_weapons', '1 pistols'], ['1 pistols']]);
        }
    });

    it('goes with the ammunition in a later level', async () => {
        const all = ['remove_weapons', 'remove_ammo', 'remove_flares', 'remove_medipacks'];
        expect((await flow(2, LEVELS, { 2: [NO_WEAPONS, NO_AMMO, GIVE, PISTOLS] }))[2]).toEqual([...all, '1 pistols']);
        expect((await flow(3, LEVELS, { 2: [NO_WEAPONS, NO_AMMO] }))[2]).toEqual([...all, '1 small_medipack']);
    });

    it('is only what the game flow says where the archive starts at a later level', async () => {
        const levels = ['home.tr2', 'one.tr2', 'two.tr2', 'three.tr2'];
        expect(await flow(2, levels, { 2: [NO_WEAPONS] }, ['two.tr2'])).toEqual([['remove_weapons']]);
        expect(await flow(3, levels, { 3: [GIVE, 1018] }, ['three.tr2'])).toEqual([['1 large_medipack']]);
        expect(await flow(2, levels, {}, ['two.tr2', 'three.tr2'])).toEqual([[], []]);
        expect(await flow(3, levels, {}, ['home.tr2', 'three.tr2'])).toEqual([[], []]);
        expect(await flow(2, levels, { 2: [NO_AMMO] }, ['two.tr2'])).toEqual([['remove_ammo']]);
    });

    describe('is what the builder set in TR2Main.json', () => {
        /** The start with a program that knows these words, and a file that says this. */
        const start = async (words: string[], says: object, does: number[] = []) => (await flow(2, LEVELS, { 1: does }, LEVELS, [
            { path: 'Game/Tomb2.exe', data: encoder.encode('MZ') },
            { path: 'Game/TR2Main.dll', data: encoder.encode(`MZ\0${[...words, 'tr2main.json', 'TR2Main.json'].join('\0')}\0`) },
            { path: 'Game/TR2Main.json', data: encoder.encode(JSON.stringify({ default: says })) },
        ]))[1];

        it('where the program heeds it', async () => {
            const says = { shotgun_ammo_at_start: 0, flares_at_start: 24, smallmedikit_at_start: 3 };
            expect(await start(['flares_at_start', 'BUTTONS.JSON'], says, [NO_WEAPONS])).toEqual(['remove_weapons', '3 small_medipack', '1 large_medipack', '24 flare']);
            expect(await start(['BUTTONS.JSON'], says, [NO_WEAPONS])).toEqual(['remove_weapons', '1 shotgun_ammo', ...MEDICINE]);
        });

        it('in the spelling the program knows, also in a build that shows no buttons yet', async () => {
            const says = { shotgunatstart: false, shotgunammoatstart: 12, flaresatstart: 4, smallmedikitatstart: 0, bigmedikitatstart: 2 };
            const own = ['6 shotgun_ammo', '2 large_medipack', '4 flare'];
            expect(await start(['flaresatstart', 'BUTTONS.JSON'], says)).toEqual(own);
            expect(await start(['flaresatstart'], says)).toEqual(own);
            expect(await start(['flares_at_start'], says)).toEqual(['1 shotgun', ...MEDICINE]);
        });

        it('with the shots a shotgun does not bring along by itself', async () => {
            expect(await start(['flaresatstart'], { shotgunatstart: true, shotgunammoatstart: 2 })).toEqual(['1 shotgun', ...MEDICINE]);
            expect(await start(['flaresatstart'], { shotgunatstart: true, shotgunammoatstart: 6 })).toEqual(['1 shotgun', '2 shotgun_ammo', ...MEDICINE]);
        });
    });
});

describe('an entry that starts another level than its own', () => {
    const MUSIC = 10, TRACK = (n: number): number[] => [MUSIC, n];
    /** The levels as TRX has them: file, music, title, and what is done in them besides playing. */
    async function played(levels: string[], says: Record<number, number[]>, starts: Record<number, number>, brings: string[]) {
        const files = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: script(levels, says, levels.map((_, i) => `Title ${i}`), starts) },
            ...brings.map((name) => ({ path: `games/${mod}/levels/${name}`, data: level(3) })),
        ], mod, 3, false);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const read = (name: string): any => JSON.parse(new TextDecoder().decode(files.find((file) => file.path === `games/${mod}/${name}`)!.data));
        const titles = read('strings.json5').levels;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return read('gameflow.json5').levels.map((entry: any, i: number) => [
            entry.path, entry.music_track, titles[i].title,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ...entry.sequence.filter((event: any) => !/^(play_music|level_stats)$/.test(event.type)).map((event: any) => event.object_id ?? event.type),
        ]);
    }
    const LEVELS = ['home.tr2', 'one.tr2', 'two.tr2', 'three.tr2'];
    const PLAY = 'loop_game', ON = 'level_complete';

    it('is the one "New Game" plays, not the one left over behind it', async () => {
        expect(await played(LEVELS, { 1: [...TRACK(5), GIVE, 17], 3: [...TRACK(9), GIVE, 18] }, { 1: 3 }, ['three.tr2']))
            .toEqual([['three.tr2', 5, 'Title 3', 'small_medipack_item', PLAY, ON]]);
    });

    it('goes on to the entry of the number behind the level played, not to the next entry', async () => {
        const says = { 1: TRACK(5), 2: TRACK(6), 3: TRACK(7), 4: TRACK(8) };
        expect((await played([...LEVELS, 'four.tr2'], says, { 1: 3, 2: 4 }, ['three.tr2', 'four.tr2'])).map((entry: unknown[]) => entry.slice(0, 3)))
            .toEqual([['three.tr2', 5, 'Title 3'], ['four.tr2', 8, 'Title 4']]);
        expect((await played([...LEVELS, 'four.tr2'], says, { 2: 3, 3: 4 }, ['one.tr2', 'three.tr2', 'four.tr2'])).map((entry: unknown[]) => entry.slice(0, 3)))
            .toEqual([['one.tr2', 5, 'Title 1'], ['three.tr2', 6, 'Title 3'], ['four.tr2', 8, 'Title 4']]);
    });

    it('does not count when it starts a level again that was played before', async () => {
        expect((await played(LEVELS, { 1: TRACK(5), 3: TRACK(9) }, { 3: 1 }, ['one.tr2', 'two.tr2'])).map((entry: unknown[]) => entry.slice(0, 3)))
            .toEqual([['one.tr2', 5, 'Title 1'], ['two.tr2', -1, 'Title 2']]);
    });

    // A save knows its level by the place in the list. So the second copy, which
    // an earlier conversion played, stays there as it was, behind the end.
    it('plays a level that stands in the list twice once, and keeps the second copy', async () => {
        const levels = ['home.tr2', 'one.tr2', 'none.tr2', 'one.tr2'];
        expect(await played(levels, { 1: [...TRACK(5), GIVE, 1018], 3: TRACK(9) }, { 1: 3 }, ['one.tr2'])).toEqual([
            ['one.tr2', 5, 'Title 3', 'large_medipack_item', PLAY, 'exit_to_title'],
            ['one.tr2', 5, 'Title 3', 'large_medipack_item', PLAY, ON],
        ]);
    });

    it('leaves the list alone where another level follows the second copy', async () => {
        const levels = ['home.tr2', 'one.tr2', 'none.tr2', 'one.tr2', 'two.tr2'];
        expect((await played(levels, { 1: TRACK(5), 3: TRACK(9), 4: TRACK(10) }, { 1: 3 }, ['one.tr2', 'two.tr2'])).map((entry: unknown[]) => entry.slice(1, 3)))
            .toEqual([[-1, 'Title 1'], [5, 'Title 3'], [10, 'Title 4']]);
    });

    it('leaves the list alone where "New Game" does not come to every level of the archive', async () => {
        const levels = ['home.tr2', 'one.tr2', 'two.tr2', 'one.tr2', 'none.tr2', 'two.tr2'];
        expect((await played(levels, { 1: TRACK(7), 3: TRACK(9), 5: TRACK(10) }, { 1: 3, 2: 5 }, ['one.tr2', 'two.tr2'])).map((entry: unknown[]) => entry.slice(1, 3)))
            .toEqual([[-1, 'Title 1'], [-1, 'Title 2'], [7, 'Title 3'], [10, 'Title 5']]);
    });

    it('leaves a level alone that stands in the flow twice and is played twice', async () => {
        expect((await played(['home.tr2', 'one.tr2', 'two.tr2', 'one.tr2'], { 1: TRACK(5), 3: TRACK(9) }, {}, ['one.tr2', 'two.tr2'])).map((entry: unknown[]) => entry.slice(1, 3)))
            .toEqual([[5, 'Title 1'], [-1, 'Title 2'], [9, 'Title 3']]);
    });
});

describe('the names of keys, puzzle pieces and pickups', () => {
    const LEVELS = ['home.tr2', 'one.tr2', 'two.tr2'];
    // The lists of names in the script's order, each with a name for every level.
    const LISTS = ['puzzle_1', 'puzzle_2', 'puzzle_3', 'puzzle_4', 'pickup_1', 'pickup_2', 'key_1', 'key_2', 'key_3', 'key_4'];
    const tail = (names: Record<string, string[]>, levels: number): number[] =>
        [...s16(2), ...block(['Inventory', 'Option']), ...block([], 41), ...LISTS.flatMap((list) => block(names[list] ?? [], levels))];

    /** What the strings files of a game say of its levels, in short. They all say the same. */
    async function named(names: Record<string, string[]>, { game = 2, titles = LEVELS, levels = LEVELS, starts = {}, brings = LEVELS, cut = 0, lying = things(game) } = {}) {
        const end = tail(names, levels.length);
        const files = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: Uint8Array.from([...script(levels, {}, titles, starts), ...end.slice(0, end.length - cut)]) },
            ...brings.map((name) => ({ path: `games/${mod}/levels/${name}`, data: level(game, lying) })),
        ], mod, game, false);
        const strings = files.filter(({ path }) => /\/strings[^/]*\.json5$/.test(path)).map(({ data }) => JSON.stringify(JSON.parse(new TextDecoder().decode(data)).levels));
        expect(strings.length).toBeGreaterThan(1);
        expect(new Set(strings).size).toBe(1);
        const said = JSON.parse(strings[0]) as { title: string; objects?: Record<string, { name: string }> }[];
        return said.map(({ title, objects }) => [title, ...Object.entries(objects ?? {}).filter(([, { name }]) => name !== ' ').map(([thing, { name }]) => `${thing.replace('_item', '')}: ${name}`)]);
    }

    async function levelNames(names: Record<string, string[]>): Promise<Record<string, string>[]> {
        const files = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: Uint8Array.from([...script(LEVELS, {}, LEVELS, {}), ...tail(names, LEVELS.length)]) },
            ...LEVELS.map((name) => ({ path: `games/${mod}/levels/${name}`, data: level(2, things(2)) })),
        ], mod, 2, false);
        const strings = JSON.parse(new TextDecoder().decode(files.find(({ path }) => path.endsWith('/strings.json5'))!.data)) as { levels: { objects?: Record<string, { name: string }> }[] };
        return strings.levels.map(({ objects }) => Object.fromEntries(Object.entries(objects ?? {}).map(([thing, { name }]) => [thing, name])));
    }

    it('are the author\'s, level by level and in every language', async () => {
        const names = { key_1: ['K1', 'Guardhouse Key', 'Rusty Key'], puzzle_3: ['P3', 'P3', 'Infada Stone '], pickup_2: ['', 'Gong Hammer'] };
        const said = [['home.tr2', 'puzzle_3: P3', 'key_1: K1'], ['one.tr2', 'puzzle_3: P3', 'pickup_2: Gong Hammer', 'key_1: Guardhouse Key'], ['two.tr2', 'puzzle_3: Infada Stone', 'key_1: Rusty Key']];
        expect(await named(names)).toEqual(said);
        expect(await named(names, { game: 3 })).toEqual(said);
        expect(await named(names, { brings: ['two.tr2'] })).toEqual([said[2]]);
    });

    it('go by the number of the level played, like its title', async () => {
        const levels = ['home.tr2', 'one.tr2', 'none.tr2', 'three.tr2'];
        expect(await named({ key_4: ['a key', 'b key', 'c key', 'd key'] }, { levels, titles: levels, starts: { 1: 3 }, brings: ['three.tr2'] })).toEqual([['three.tr2', 'key_4: d key']]);
    });

    it('have the accents and signs the old fonts drew, and so have the titles', async () => {
        const titles = ['L\')epave assi)eg)ee', 'Attaque $a l\'usine', 'Sierra Espu)na (NEW)'];
        const names = { key_1: ['Cl)e de l\'entrep(ot', 'Eiserner Schl~ussel', 'Monk\xb4s Drum'], key_2: ['Gro=e T~ur', '(etage', 'Lock; <A> # B'], key_3: ['\xe9t\xe9', '5$ (', '$ Key'], key_4: ['Up [ or ]', 'C|D\\', '(m)'] };
        expect(await named(names, { titles })).toEqual([
            ['L\'épave assiégée', 'key_1: Clé de l\'entrepôt', 'key_2: Große Tür', 'key_3: t', 'key_4: Up \\{arrow up} or \\{arrow down}'],
            ['Attaque à l\'usine', 'key_1: Eiserner Schlüssel', 'key_2: êtage', 'key_3: 5\\{grave accent} \\{circumflex accent}', 'key_4: C\\{icon music}D©'],
            ['Sierra Espuńa \\{circumflex accent}NEW\\{acute accent}', 'key_1: Monks Drum', 'key_2: Lock: "A+ & B', 'key_3: \\{grave accent} Key', 'key_4: \\{circumflex accent}m\\{acute accent}'],
        ]);
    });

    it('are the placeholders of the script and nothing at all where it has no more, as on a PC', async () => {
        const names = { key_1: ['k1', ' P4 ', '\x02\x1f'], puzzle_1: ['P1', '', 'P10'] };
        expect(await named(names)).toEqual([['home.tr2', 'puzzle_1: P1', 'key_1: k1'], ['one.tr2', 'key_1: P4'], ['two.tr2', 'puzzle_1: P10']]);
        const [, one, two] = await levelNames(names);
        expect([one.puzzle_item_1, one.key_item_1, two.key_item_1, two.key_item_2]).toEqual([' ', 'P4', undefined, ' ']);
    });

    it('are left out where a tool wrote the placeholder and the level has no such thing', async () => {
        const names = { key_1: ['K1', 'K1', 'Rusty Key'], puzzle_1: ['P1', '', 'P1'] };
        expect(await named(names, { lying: [193] })).toEqual([['home.tr2', 'key_1: K1'], ['one.tr2', 'key_1: K1'], ['two.tr2', 'key_1: Rusty Key']]);
        expect(await named(names, { lying: [174] })).toEqual([['home.tr2', 'puzzle_1: P1'], ['one.tr2'], ['two.tr2', 'puzzle_1: P1', 'key_1: Rusty Key']]);
    });

    it('stay TRX\'s own where the script is cut short', async () => {
        const names = { key_1: ['k1', 'P4'], puzzle_1: ['P1', 'P5', 'P10'] };
        expect(await named(names, { cut: 1 })).toEqual([['home.tr2'], ['one.tr2'], ['two.tr2']]);
        expect(await named({}, { cut: 1000 })).toEqual([['home.tr2'], ['one.tr2'], ['two.tr2']]);
    });
});

describe('the words of the program an author wrote anew', () => {
    const LEVELS = ['home.tr2', 'one.tr2'];
    // As many texts as the programs of II and III have, those of the English original where the test uses them.
    const texts = (count: number, own: Record<number, string>): string[] => Array.from({ length: count }, (_, i) => own[i] ?? `Text ${i}`);
    const ENGLISH = { 0: 'INVENTORY', 4: 'Load Game', 36: 'Pistols', 51: 'Small Medi Pack', 53: 'Small Medi Pack', 76: 'of', 78: 'of' };

    async function words(game: number, own: Record<number, string>, ownPc: Record<number, string> = {}, lying: number[] = []) {
        const list = game === 3 ? texts(92, { ...ENGLISH, ...own }) : texts(89, { ...ENGLISH, ...own });
        const end = [...s16(list.length), ...block(list), ...block(texts(41, { 1: 'Demo Mode', ...ownPc })), ...Array.from({ length: 10 }).flatMap(() => block([], LEVELS.length))];
        const files = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: Uint8Array.from([...script(LEVELS, {}, LEVELS, {}), ...end]) },
            ...LEVELS.map((name) => ({ path: `games/${mod}/levels/${name}`, data: level(game, lying) })),
        ], mod, game, false);
        return Object.fromEntries(files.filter(({ path }) => /\/strings[^/]*\.json5$/.test(path)).map(({ path, data }) => [/strings-?(.*)\.json5$/.exec(path)![1], flattenStrings(parseJSON5(new TextDecoder().decode(data)))]));
    }

    it('are what a player reads, in every language TRX has', async () => {
        const said = await words(2, { 0: 'INVENTAR', 36: 'Rost;ge Pistolen', 51: 'Kleiner Verbandskasten', 76: 'von' }, { 1: 'Vorf~uhrung' });
        expect(Object.keys(said).sort()).toEqual(['', 'de', 'en-gb', 'es', 'fr', 'gd', 'it', 'pl', 'ru', 'uk']);
        for (const strings of Object.values(said)) {
            expect(strings.get('general/inventory_ring/heading_inventory')).toBe('INVENTAR');
            expect(strings.get('objects/pistols_item/name')).toBe('Rost:ge Pistolen');
            expect(strings.get('objects/small_medipack_item/name')).toBe('Kleiner Verbandskasten');
            expect(strings.get('general/stats/detail_fmt')).toBe('%d von %d');
            expect(strings.get('general/misc/demo_mode')).toBe('Vorführung');
        }
    });

    it('are TRX\'s own where they are those of the original, in the language of the player', async () => {
        for (const [game, medipack] of [[2, 51], [3, 53]]) {
            for (const strings of Object.values(await words(game, { [medipack]: 'SMALL MEDI-PACK' }))) {
                for (const path of ['general/inventory_ring/heading_inventory', 'general/passport/load_game', 'objects/pistols_item/name', 'objects/small_medipack_item/name', 'general/stats/detail_fmt', 'general/misc/demo_mode']) {
                    expect(strings.has(path), path).toBe(false);
                }
            }
        }
    });

    it('stand in other places in Tomb Raider III, which has artefacts too', async () => {
        const own = { 41: 'P90', 53: 'Mazzo di cure', 81: 'Ora Dagger', 82: 'The Eye Of Isis', 83: '' };
        const strings = (await words(3, own, {}, things(3)))[''];
        expect(strings.get('objects/mp5_item/name')).toBe('P90');
        expect(strings.has('objects/m16_item/name')).toBe(false);
        expect(strings.get('objects/small_medipack_item/name')).toBe('Mazzo di cure');
        expect(strings.get('objects/quest_item_2/name')).toBe('Ora Dagger');
        expect(strings.has('objects/quest_item_3/name')).toBe(false);
        expect(strings.get('objects/quest_item_4/name')).toBe(' ');
        // Nobody reads the names of artefacts in a game without them.
        const without = (await words(3, own, {}, things(2)))[''];
        expect(without.get('objects/mp5_item/name')).toBe('P90');
        expect([...without.keys()].filter((path) => path.startsWith('objects/quest_item_'))).toEqual([]);
    });
});

describe('the game flow of an archive with more than one', () => {
    const file = (path: string, data: Uint8Array): MappedFile => ({ path, data });
    const LEVELS = ['home.tr2', 'one.tr2', 'two.tr2'];
    const brought = LEVELS.map((name) => file(`Game/data/${name}`, level(2)));
    const titled = (title: string, levels = LEVELS): Uint8Array => script(levels, {}, levels.map(() => title));
    const taken = (files: MappedFile[]): string => new TextDecoder('latin1').decode(processFiles([file('Game/Tomb2.exe', encoder.encode('MZ')), ...brought, ...files], mod).mapped.find((f) => f.path === `games/${mod}/tombpc.dat`)!.data);

    it('is the one the program reads, in data', () => {
        for (const files of [[file('Game/tombpc.dat', titled('Venice')), file('Game/data/tombpc.dat', titled('Temple'))], [file('Game/data/tombpc.dat', titled('Temple')), file('Game/tombpc.dat', titled('Venice'))]]) {
            expect(taken(files)).toContain('Temple');
        }
    });

    it('is another where that one names fewer of the levels', () => {
        expect(taken([file('Game/tombpc.dat', titled('Temple')), file('Game/data/tombpc.dat', titled('Venice', ['wall.tr2', 'boat.tr2']))])).toContain('Temple');
    });

    // 2081 has its title level in data\frontend.trn.
    it('names its levels, whatever they end in', async () => {
        const names = ['home.tr2', 'one.trn', 'two.tr2'];
        const { mapped } = processFiles([file('Game/Tomb2.exe', encoder.encode('MZ')), file('Game/data/tombpc.dat', script(names)), ...[...names, 'other.trn'].map((name) => file(`Game/data/${name}`, level(2)))], mod);
        expect(mapped.map(({ path }) => path).filter((path) => path.includes('/levels/')).sort()).toEqual(names.map((name) => `games/${mod}/levels/${name}`).sort());
        const files = await setupCustomGameflow(mapped, mod, 2, false);
        const { levels } = JSON.parse(new TextDecoder().decode(files.find(({ path }) => path.endsWith('/gameflow.json5'))!.data)) as { levels: { path: string }[] };
        expect(levels.map(({ path }) => path)).toEqual(names);
    });
});

// 2271 and 2280: jungle.tr2 of either has no model at all for the inventory. tomb3.exe gave Lara her pistols,
// medipacks and flares there, and the ring had their names with nothing to see above them.
describe('what a level has no model of for the inventory', () => {
    const LARA = 0, PISTOL_MOVES = 1, SHOTGUN_MOVES = 3;
    const PISTOLS = 185, SHOTGUN = 186, SMALL = 201, LARGE = 202, FLARES = 203, STOPWATCH = 146, KEY = 228, SHELLS_OPTION = 194;
    const ALWAYS = [STOPWATCH, SMALL, LARGE, FLARES];
    const LEVELS = ['home.tr2', 'one.tr2', 'two.tr2'];

    /** A level with nothing but these objects, of as many meshes as Lara has, all of them the same, and things lying in it. */
    const holding = (game: number, objects: number[], lying: number[]): Uint8Array => Uint8Array.from([
        ...s32(game === 2 ? 45 : 0xff180038), ...zeros(1792), ...s32(0, 0), ...s16(0), ...s32(0), // palettes, pages, rooms, floor data
        ...s32(12), ...zeros(24), ...s32(15), ...zeros(15 * 4), ...s32(0, 0, 0, 0, 0, 0), // the mesh, and up to the frames
        ...s32(objects.length), ...objects.flatMap((id) => [...s32(id), ...s16(15, 0), ...s32(0, 0), ...s16(0xffff)]),
        ...zeros(4 * 9), ...s32(lying.length), ...lying.flatMap((id) => [...s16(id), ...zeros(22)]), ...zeros(9000),
    ]);

    /** The models each level of a game has that it did not bring, for levels with these objects and things lying in them. */
    async function added(game: number, has: number[][], lying: number[][] = [[], [], []], says: Record<number, number[]> = {}) {
        const upload = [
            { path: `games/${mod}/tombpc.dat`, data: script(LEVELS, says) },
            ...LEVELS.map((name, i) => ({ path: `games/${mod}/levels/${name}`, data: holding(game, [LARA, ...has[i]!, ...lying[i]!], lying[i]!) })),
        ];
        const { files } = await migrateToCurrentTRX(await setupCustomGameflow(upload, mod, game, false), { modDir: mod, gameVersion: game, upload });
        return LEVELS.map((name, i) => readLevelObjects(files.find((file) => file.path === `games/${mod}/levels/${name}`)!.data)!.objects
            .map(({ id }) => id).filter((id) => id < 300 && id !== LARA && !has[i]!.includes(id) && !lying[i]!.includes(id)).sort((a, b) => a - b));
    }

    it('is hers all the same, but for the home: the pistols where she has moves with them, medipacks and flares', async () => {
        expect(await added(3, [[], [PISTOL_MOVES], [PISTOL_MOVES, PISTOLS, ...ALWAYS]])).toEqual([[STOPWATCH], [STOPWATCH, PISTOLS, SMALL, LARGE, FLARES], []]);
    });

    it('is hers where it lies in the level, and what stays with her in the other levels too', async () => {
        const moves = [PISTOL_MOVES, PISTOLS, SHOTGUN_MOVES, ...ALWAYS];
        expect(await added(3, [moves, moves, moves], [[], [161, 224], []])).toEqual([[], [SHOTGUN, KEY], [SHOTGUN]]);
    });

    it('is hers where the script gives it', async () => {
        const moves = [PISTOL_MOVES, PISTOLS, SHOTGUN_MOVES, ...ALWAYS];
        expect(await added(3, [moves, moves, moves], undefined, { 1: [GIVE, 1009] })).toEqual([[], [SHELLS_OPTION], [SHELLS_OPTION]]);
    });

    it('is left alone in Tomb Raider II', async () => {
        expect(await added(2, [[], [PISTOL_MOVES], []])).toEqual([[], [], []]);
    });
});

describe('the music of a game made for the original program', () => {
    it('is the tune that program plays under the statistics of a level', async () => {
        for (const [game, track] of [[2, 37], [3, 14]] as const) { // Tomb Raider II asks for 41, which is its file 37 (tombpc.ts tr2RealTrack).
            const files = await setupCustomGameflow([
                { path: `games/${mod}/tombpc.dat`, data: script(['home.tr2', 'one.tr2']) },
                { path: `games/${mod}/levels/one.tr2`, data: level(game) },
            ], mod, game, false);
            const { levels } = JSON.parse(new TextDecoder().decode(files.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data)) as { levels: { sequence: { type: string }[] }[] };
            const { sequence } = levels[0]!;
            expect(sequence[sequence.findIndex(({ type }) => type === 'level_stats') - 1]).toEqual({ type: 'play_music', music_track: track });
        }
    });

    it('has the names TRX looks for, also where they start with a zero', () => {
        const named = (...names: string[]): string[] => {
            const files = names.map((name) => ({ path: `games/${mod}/${name}`, data: new Uint8Array(1) }));
            nameTracks(files, mod);
            return files.map(({ path }) => path.slice(`games/${mod}/`.length));
        };
        expect(named('music/07.wma', 'music/10.wma', 'music/track05.ogg', 'images/01.png')).toEqual(['music/7.wma', 'music/10.wma', 'music/track05.ogg', 'images/01.png']);
        expect(named('music/07.mp3', 'music/7.mp3')).toEqual(['music/07.mp3', 'music/7.mp3']);
    });
});
