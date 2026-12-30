// Games made for the original programs that said nothing of their own about
// what TRX has to know or takes another way: the order of the levels, which
// tombati.exe has built in, the frame of an animation that has none, the
// colours of plain faces, a sound table longer than usual, a sunset the
// script does not turn on, the light of objects TRX moves into another room,
// cutscenes Lara acts in, films under another ending than the script gives, the
// picture at the start, the names its program has built in, objects the
// original only draws, and a game that is in its archive for a Mac as well.
import { describe, expect, it } from 'vitest';
import { ORIGINAL_LEVELS } from '../../../converter/client/src/converter/basefiles.generated.ts';
import { keepPlainColours } from '../../../converter/client/src/converter/colours.ts';
import { migrateDataFiles } from '../../../converter/client/src/converter/datafiles.ts';
import { addMissingFrames } from '../../../converter/client/src/converter/frames.ts';
import { archiveRoot, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { showLara } from '../../../converter/client/src/converter/larashown.ts';
import { keepObjectLight } from '../../../converter/client/src/converter/objectlight.ts';
import { namePlainObjects } from '../../../converter/client/src/converter/plainobjects.ts';
import { nameAsProgram } from '../../../converter/client/src/converter/programnames.ts';
import { checkPlayable, UnplayableLevelError } from '../../../converter/client/src/converter/references.ts';
import { settleSoundTables } from '../../../converter/client/src/converter/soundtable.ts';
import { keepEndPictures, ORIGINAL_CREDITS } from '../../../converter/client/src/converter/endpictures.ts';
import { countSecretsAsProgram } from '../../../converter/client/src/converter/secretcounts.ts';
import { keepStartPicture, ORIGINAL_NOTICES } from '../../../converter/client/src/converter/startpicture.ts';
import { blobId } from '../../../converter/client/src/converter/stock.ts';
import { endSunsets } from '../../../converter/client/src/converter/sunset.ts';
import { keepTitlePictures, ORIGINAL_LOADING_PICTURES, ORIGINAL_TITLES, pictureAfterFilm } from '../../../converter/client/src/converter/titlepictures.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';
import { convertFiles } from './run.ts';

const mod = 'custom-original';
const TRX_GAME: MappedFile[] = [{ path: 'cfg/tr2/gameflow.json5', data: Uint8Array.of() }];

const s16 = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);
const s32 = (...values: number[]): number[] => values.flatMap((v) => [...s16(v & 65535), ...s16(v >>> 16)]);
const zeros = (n: number): number[] => new Array<number>(n).fill(0);

describe('a Tomb Raider I game without a script', () => {
    async function levels(...names: string[]): Promise<{ path: string; type?: string }[]> {
        const files = names.map((name): MappedFile => ({ path: `games/${mod}/levels/${name}`, data: Uint8Array.of(0x20, 0, 0, 0) }));
        const out = await setupCustomGameflow(files, mod, 1, false, 'Test');
        const flow = JSON.parse(new TextDecoder().decode(out.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data));
        return flow.levels.map(({ path, type }: { path: string; type?: string }) => (type ? { path, type } : { path }));
    }

    it('starts with its first level, not with a cutscene lying beside it (TRCustoms 2512, 3146)', async () => {
        expect(await levels('cut1.phd', 'cut2.phd', 'cut3.phd', 'cut4.phd', 'gym.phd', 'level1.phd', 'title.phd'))
            .toEqual([{ path: 'gym.phd', type: 'gym' }, { path: 'level1.phd' }]);
    });

    it('has its levels in the order of the original program, and others after them (TRCustoms 3358)', async () => {
        expect(await levels('end.phd', 'end2.phd', 'extra.phd', 'level1.phd', 'level10a.phd', 'level2.phd', 'level3a.phd', 'title.phd'))
            .toEqual(['level1.phd', 'level2.phd', 'level3a.phd', 'level10a.phd', 'end.phd', 'end2.phd', 'extra.phd'].map((path) => ({ path })));
    });

    it('plays the music the original program has built in for each level, and its theme at the title (TRCustoms 2846)', async () => {
        const names = ['gym', 'level1', 'level7a', 'level10c', 'end', 'extra', 'title'];
        const files = names.map((name): MappedFile => ({ path: `games/${mod}/levels/${name}.phd`, data: Uint8Array.of(0x20, 0, 0, 0) }));
        const out = await setupCustomGameflow(files, mod, 1, false, 'Test');
        const flow = JSON.parse(new TextDecoder().decode(out.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data));
        expect(flow.title.music_track).toBe(2);
        expect(flow.levels.map((level: { music_track: number }) => level.music_track)).toEqual([0, 57, 58, 60, 60, 0]);
    });
});

describe('a level file on its own, without a script or the program that has it', () => {
    /** A level whose floor plays this track and ends the level with this number. */
    const level = (gameVersion: 1 | 2 | 3, track: number, end: number): Uint8Array => {
        const floor = [0, 0x8004, 0, 8 << 10 | track, 0x8000 | 7 << 10 | end];
        const room = [...zeros(16), ...s32(4), ...s16(0, 0, 0, 0), ...s16(0), ...s16(1, 1), ...s16(1), ...zeros(6), ...zeros([2, 6, 4][gameVersion - 1]!), ...s16(0), ...s16(0), ...zeros(gameVersion === 3 ? 7 : 4)];
        return Uint8Array.from([...s32([32, 45, 0xff180038][gameVersion - 1]!), ...zeros(gameVersion === 1 ? 0 : 1792), ...s32(0, 0), ...s16(1), ...room, ...s32(floor.length), ...s16(...floor), ...zeros(200)]);
    };

    async function converted(name: string, gameVersion: 1 | 2 | 3) {
        const { files } = await convertFiles({ title: 'Test', modId: mod, files: [{ path: name, data: level(gameVersion, 33, 5) }] });
        const text = (path: string): string => new TextDecoder().decode(files.find((file) => file.path === `games/${mod}/${path}`)?.data);
        return { data: files.find((file) => file.path === `games/${mod}/levels/${name.toLowerCase()}`)!.data, flow: JSON.parse(text('gameflow.json5')), text };
    }

    it('plays the music tomb2.exe played for the numbers of its triggers, and ends where the game flow says', async () => {
        // The numbers skip four files.
        expect((await converted('level1.tr2', 2)).data).toEqual(level(2, 29, 0));
        expect((await converted('level1.tr2', 3)).data).toEqual(level(3, 33, 0));
        expect((await converted('LEVEL1.PHD', 1)).data).toEqual(level(1, 33, 0));
    });

    it('ends where the program of Tomb Raider I goes on, with its archive too (TRCustoms 2778), unless it is for TRX', async () => {
        const end = async (...beside: MappedFile[]): Promise<Uint8Array> => {
            const game = [{ path: 'DATA/LEVEL1.PHD', data: level(1, 33, 5) }, { path: 'DATA/LEVEL2.PHD', data: level(1, 33, 1) }];
            const { files } = await convertFiles({ title: 'Test', modId: mod, files: [...game, ...beside] });
            return files.find((file) => file.path === `games/${mod}/levels/level1.phd`)!.data;
        };
        expect(await end({ path: 'TOMB.EXE', data: Uint8Array.of(77, 90) })).toEqual(level(1, 33, 0));
        const flow = new TextEncoder().encode(JSON.stringify({ extends: 'tr1', levels: [{ path: 'level1.phd' }, { path: 'level2.phd' }] }));
        const files: MappedFile[] = [
            { path: 'games/mine/gameflow.json5', data: flow },
            { path: 'games/mine/levels/level1.phd', data: level(1, 33, 5) },
            { path: 'games/mine/levels/level2.phd', data: level(1, 33, 1) },
        ];
        const made = await convertFiles({ title: 'Test', modId: mod, files });
        expect(made.files.find((file) => file.path.endsWith('/levels/level1.phd'))!.data).toEqual(level(1, 33, 5));
    });

    it('starts with the music of the original level whose place it takes on a PC', async () => {
        const music = async (name: string, gameVersion: 2 | 3) => (await converted(name, gameVersion)).flow.levels[0].music_track;
        expect([await music('WALL.TR2', 2), await music('boat.tr2', 2), await music('mylevel.tr2', 2)]).toEqual([29, -1, -1]);
        expect([await music('Jungle.TR2', 3), await music('wall.tr2', 3)]).toEqual([34, -1]);
    });

    it('is played by the rules of that level, and by those for every level under another name', async () => {
        // The shoals of the jungle have a place of their own to swim in.
        expect((await converted('JUNGLE.TR2', 3)).text('scripts/jungle.lua')).toContain('[0] = { x = 10, y = 3, z = 22 }');
        const other = (await converted('mylevel.tr2', 3)).text('scripts/mylevel.lua');
        expect(other).toContain('local shoal_ranges = {  }');
        expect(other).not.toContain('room.cold');
        expect((await converted('ANTARC.TR2', 3)).text('scripts/antarc.lua')).toContain('room.cold = true');
        expect((await converted('level1.tr2', 2)).text('scripts/_game.lua')).toContain('bird_guardian');
    });

    it('is Lara’s home only where it takes its place: the house of Tomb Raider II is a level', async () => {
        const type = async (name: string, gameVersion: 2 | 3) => (await converted(name, gameVersion)).flow.levels[0].type;
        expect([await type('HOUSE.TR2', 2), await type('ASSAULT.TR2', 2), await type('HOUSE.TR2', 3)]).toEqual([undefined, 'gym', 'gym']);
    });
});

describe('a game that is in its archive twice', () => {
    /** Files, each holding its own path, so that a mapped file tells where it came from. */
    const files = (folder: string, ...names: string[]): MappedFile[] => names.map((name) => ({ path: `${folder}${name}`, data: new TextEncoder().encode(`${folder}${name}`) }));
    const from = (entries: MappedFile[]): string[] => processFiles(entries, mod).mapped.map(({ data }) => new TextDecoder().decode(data)).sort();
    const GAME = ['data/title.tr2', 'data/ruin.tr2', 'data/ship.tr2', 'data/tombpc.dat'];
    // The copy for a Mac has more in it, which made it the game before (TRCustoms 2315).
    const MAC = files('Wolf/Wolf (mac)/Wolf (mac)/', ...GAME, 'data/house.tr2', 'data/main.sfx', 'pix/RUIN.PCX', 'audio/cdaudio.mp3');
    const WINDOWS = files('Wolf/Wolf (windows)/', 'tomb3.exe', ...GAME, 'pix/ruin.bmp');

    it('is the one with the Windows program, whichever comes first, with only a level of the other that it lacks', () => {
        for (const entries of [[...MAC, ...WINDOWS], [...WINDOWS, ...MAC]]) {
            expect(archiveRoot(entries)).toBe('Wolf/Wolf (windows)/');
            const used = from(entries);
            expect(used).toContain('Wolf/Wolf (windows)/data/ruin.tr2');
            expect(used.filter((path) => path.includes('(mac)'))).toEqual(['Wolf/Wolf (mac)/Wolf (mac)/data/house.tr2']);
        }
    });

    it('stays where it was with a program beside it, without one anywhere, and beside another game', () => {
        const other = files('Other/', 'tomb3.exe', 'data/title.tr2', 'data/jungle.tr2');
        const setup = files('Setup/', 'setup.exe', 'data/setup.bmp');
        const large = files('', 'tomb3.exe', ...GAME, 'data/house.tr2');
        const extra = files('extras/no enemies/', 'tomb3.exe', 'data/ruin.tr2');
        expect(archiveRoot([...MAC, ...other])).toBe('Wolf/Wolf (mac)/Wolf (mac)/');
        expect(archiveRoot([...MAC, ...setup])).toBe('Wolf/Wolf (mac)/Wolf (mac)/');
        expect(archiveRoot(MAC)).toBe('Wolf/Wolf (mac)/Wolf (mac)/');
        expect(archiveRoot([...extra, ...large])).toBe('');
        expect(from([...MAC, ...setup])).toContain('Wolf/Wolf (mac)/Wolf (mac)/data/ruin.tr2');
    });

    it('is not taken for a directory without a level, such as the manuals of DOSBox (TRCustoms 2235, 2492, 3130 and others)', () => {
        const game = files('Tomb/', 'TOMB.EXE', 'DATA/TITLE.PHD', 'DATA/LEVEL1.PHD');
        const dosbox = files('Tomb/dosbox/', 'data/a.txt', 'data/b.txt', 'music/c.txt', 'music/d.txt', 'dosbox.exe');
        for (const entries of [[...dosbox, ...game], [...game, ...dosbox]]) expect(archiveRoot(entries)).toBe('Tomb/');
        // Where no level lies in such a directory at all, the fullest one is still it.
        expect(archiveRoot([...dosbox, ...files('Tomb/', 'level1.phd')])).toBe('Tomb/dosbox/');
    });
});

describe('the secrets in the statistics', () => {
    const STOCK = [0, 3, 3, 5, 3, 4, 3, 3, 3, 2, 3, 3, 1, 3, 3, 3];
    const text = (words: string): Uint8Array => new TextEncoder().encode(words);

    /** A program for Windows with these numbers: as bytes, as longs in the one of the add-on, or as Tomb Raider III has them. */
    function program(numbers: number[], kind: 'first' | 'add-on' | 'third' | 'community' = 'first'): Uint8Array {
        const table = numbers.flatMap((number) => (kind === 'first' ? [number] : kind === 'add-on' ? s32(number) : s16(number)));
        const list = s32(0x453000 + 8);
        const code = [0x66, 0xd1, 0x2d, ...s32(0x45bb12), ...{
            first: [0x49, 0x75, 0xed, 0x0f, 0xbe, 0x8d, ...list],
            'add-on': [0x49, 0x75, 0xed, 0x8b, 0x0c, 0xad, ...list],
            // One that reads another list comes before it.
            third: [0x66, 0x8b, 0x04, 0x45, ...s32(0x453000), 0x90, 0x66, 0x8b, 0x04, 0x45, ...list, 0x66, 0x3b, 0xc6, 0x74, 0x25],
            community: [0x0f, 0xb7, 0x04, 0x45, ...list, 0x66, 0x85, 0xc0, 0x74, 0x6d],
        }[kind]];
        const header = [0x4d, 0x5a, ...zeros(58), ...s32(64), ...s32(0x4550), ...s16(0x14c, 2), ...zeros(12), ...s16(56, 0), ...zeros(28), ...s32(0x400000), ...zeros(24)];
        const section = (at: number, size: number, file: number): number[] => [...zeros(8), ...s32(size), ...s32(at), ...s32(size), ...s32(file), ...zeros(16)];
        const start = header.length + 80;
        return Uint8Array.from([...header, ...section(0x1000, code.length, start), ...section(0x53000, 8 + table.length, start + code.length), ...code, ...zeros(8), ...table]);
    }

    /** A level with so many secrets, the last of them counted by two triggers, and with these dragons. */
    const level = (secrets: number, dragons: number[] = []): Uint8Array => {
        if (dragons.length > 0) {
            const items = dragons.flatMap((id) => [...s16(id), ...zeros(22)]);
            return Uint8Array.from([...s32(0x2d), ...zeros(1792), ...s32(0, 0), ...s16(0), ...zeros(19 * 4), ...s32(dragons.length), ...items]);
        }
        const floor = Array.from({ length: secrets + 1 }, (_, i) => [0x8004, 0, 0x8000 | (secrets === 0 ? 0 : 10 << 10 | Math.min(i, secrets - 1))]);
        const sectors = floor.flatMap((_, i) => [...s16(1 + i * 3), ...zeros(6)]);
        const room = [...zeros(16), ...s32(0), ...s16(0), ...s16(floor.length, 1), ...sectors, ...zeros(2), ...s16(0), ...s16(0), ...zeros(4)];
        return Uint8Array.from([...s32(0x20), ...zeros(8), ...s16(1), ...room, ...s32(1 + floor.length * 3), ...s16(0), ...s16(...floor.flat()), ...zeros(72), ...s32(0), ...zeros(64)]);
    };

    /** What the game's script says in place of TRX's own count. */
    async function said(programs: Record<string, Uint8Array>, secrets: Record<string, number>, gameVersion = 1): Promise<Record<string, number> | null> {
        const levels = Object.entries(secrets).map(([name, count]) => ({ name: `${name}.phd`, data: level(count) }));
        const files: MappedFile[] = [
            { path: `games/${mod}/gameflow.json5`, data: text(JSON.stringify({ levels: levels.map(({ name }) => ({ path: name, type: name === 'gym.phd' ? 'gym' : undefined })) })) },
            ...levels.map(({ name, data }) => ({ path: `games/${mod}/levels/${name}`, data })),
        ];
        const upload = [...Object.entries(programs).map(([path, data]) => ({ path, data })), ...levels.map(({ name, data }) => ({ path: `data/${name}`, data }))];
        const notes = countSecretsAsProgram(files, mod, gameVersion, upload, '-- as shipped\n');
        const script = files.find(({ path }) => path === `games/${mod}/scripts/_game.lua`);
        expect(notes).toHaveLength(script === undefined ? 0 : 1);
        if (script === undefined) return null;
        const lua = new TextDecoder().decode(script.data);
        expect(lua).toMatch(/^-- as shipped\ndo\n/);
        return Object.fromEntries([...lua.matchAll(/^ {4}\["([^"]+)"\] = (-?\d+),$/gm)].map(([, name, number]) => [name, Number(number)]));
    }

    it('are as many as the original program has for that file, however many lie there (TRCustoms 2235, 2242)', async () => {
        for (const programs of [{ 'tombati.exe': program(STOCK) }, { 'tomb.exe': text('MZ for DOS') }, {}] as Record<string, Uint8Array>[]) {
            expect(await said(programs, { gym: 1, level1: 0, level2: 4, level3a: 5, own: 2 })).toEqual({ level1: 3, level2: 3 });
        }
    });

    it('are as many as the author wrote into the program, and none as well, which TRX says nothing of (TRCustoms 3316, 3358)', async () => {
        const own = [0, 0, 21, 0, ...STOCK.slice(4)];
        expect(await said({ 'tombati.exe': program(own) }, { level1: 0, level2: 21, level3a: 1, level3b: 3 })).toEqual({ level1: 0, level3a: 0 });
        expect(await said({ 'tombati.exe': program(own), 'tombub.exe': program([3, 4, 6, 1], 'add-on') }, { level1: 1, end: 2, end2: 1 })).toEqual({ level1: 0, end: 6 });
    });

    it('are those of the program for DOS, unless the one for Windows is there (TRCustoms 2492)', async () => {
        const dos = Uint8Array.from([0x4d, 0x5a, ...zeros(200), ...s16(...Array.from({ length: 22 }, (_, i) => i), -1), 0, 3, 2, ...STOCK.slice(3), 0, 0, 0x47, 0xf9]);
        expect(await said({ 'TOMB.EXE': dos }, { level1: 3, level2: 4 })).toEqual({ level2: 2 });
        expect(await said({ 'TOMB.EXE': dos, 'tombati.exe': program(STOCK) }, { level1: 3, level2: 4 })).toEqual({ level2: 3 });
        // One that breaks off there says nothing.
        expect(await said({ 'TOMB.EXE': dos.slice(0, -10) }, { level1: 3, level2: 4 })).toEqual({ level2: 3 });
    });

    it('are left alone where the level has that many', async () => {
        expect(await said({ 'tombati.exe': program(STOCK) }, { level1: 3, level3a: 5 })).toBeNull();
    });

    /** What a game with a script says after its levels, and at the end: how many there are, and the levels it looks in. */
    async function scripted(gameVersion: 2 | 3, programs: Record<string, Uint8Array>, secrets: Record<string, number | number[]>, places: Record<string, number[]>, demos = 0) {
        const names = Object.keys(places);
        // The first sequence is that of the program's start, and the last level ends the game.
        const tombpc = tomb3Script('data\\title.pcx', [], names, [s16(9), ...names.map((name, i) => s16(...places[name]!, 4, i, i === names.length - 1 ? 15 : 6, 9))]);
        tombpc.set(s16(demos), 262 + 74);
        const levels = Object.entries(secrets).map(([name, count]) => ({ name: `${name}.tr2`, data: typeof count === 'number' ? level(count) : level(0, count) }));
        const files: MappedFile[] = [
            { path: `games/${mod}/tombpc.dat`, data: tombpc },
            { path: `games/${mod}/gameflow.json5`, data: text(JSON.stringify({ levels: levels.map(({ name }, i) => ({ path: name, sequence: [{ type: 'loop_game' }, { type: i === levels.length - 1 ? 'total_stats' : 'level_stats' }] })) })) },
            ...levels.map(({ name, data }) => ({ path: `games/${mod}/levels/${name}`, data })),
        ];
        countSecretsAsProgram(files, mod, gameVersion, Object.entries(programs).map(([path, data]) => ({ path, data })), '-- as shipped\n');
        const script = files.find(({ path }) => path === `games/${mod}/scripts/_game.lua`);
        if (script === undefined) return null;
        const lua = new TextDecoder().decode(script.data);
        return {
            after: Object.fromEntries([...lua.matchAll(/^ {4}\["([^"]+)"\] = (-?\d+),$/gm)].map(([, name, number]) => [name, Number(number)])),
            all: /maxes\.secrets = "(\d+)"/.exec(lua)?.[1],
            within: /within = \{ (.*) \}/.exec(lua)?.[1]?.match(/\w+(?="\])/g),
        };
    }

    it('are as many as the program of Tomb Raider III has for that place in the list, and at the end all of them (TRCustoms 2026, 3322)', async () => {
        const places = { home: [], one: [], two: [], three: [], four: [] };
        // The original's 6, 4, 5 and 0. Two levels of the list did not come with the game.
        for (const programs of [{ 'tomb3.exe': program([0, 6, 4, 5, 0], 'third') }, {}] as Record<string, Uint8Array>[]) {
            expect(await scripted(3, programs, { one: 0, two: 4 }, places)).toEqual({ after: { one: 6 }, all: '15' });
        }
        // An author's, with a level that says "None", and a demo, which the end leaves out.
        expect(await scripted(3, { 'tomb3.exe': program([0, 0, 2, 1, 7], 'third') }, { one: 0, two: 2, three: 3 }, places, 1)).toEqual({ after: { one: 0, three: 1 }, all: '3' });
        expect(await scripted(3, { 'tomb3.exe': program([0, 1, 2, 0, 0], 'third') }, { one: 1, two: 2 }, places)).toBeNull();
    });

    it('are those of the script with the community\'s program for Tomb Raider III (TRCustoms 3524, 3574)', async () => {
        const places = { home: [], one: [20, 3], two: [], three: [20, 0] };
        const secrets = { one: 3, two: 1, three: 0 };
        expect(await scripted(3, { 'tomb3.exe': program([0, 6, 4, 5], 'community') }, secrets, places)).toEqual({ after: { two: 4, three: 0 }, all: '7' });
        // The original does not read it.
        expect(await scripted(3, { 'tomb3.exe': program([0, 6, 4, 5], 'third') }, secrets, places)).toEqual({ after: { one: 6, two: 4, three: 5 }, all: '15' });
    });

    it('are the dragons found in Tomb Raider II, or none, and three for each level at the end (TRCustoms 2996, 3764)', async () => {
        const places = { home: [], one: [], two: [], three: [20, 0], four: [20, 0], five: [], six: [] };
        const secrets = { one: [190, 191, 192], two: 0, three: 0, four: [191], five: 2, six: [190] };
        const after = { two: 3, four: 0, five: 3 };
        // The original leaves out the last two levels of the list.
        expect(await scripted(2, { 'tomb2.exe': text('MZ') }, secrets, places)).toEqual({ after, all: '12', within: ['one', 'two', 'three', 'four'] });
        expect(await scripted(2, { 'tomb2.exe': text('MZ'), 'tr2main.dll': text('one of the first') }, secrets, places)).toMatchObject({ all: '12' });
        expect(await scripted(2, { 'tomb2.exe': text('MZ'), 'tr2main.dll': text('StatsBackgroundMode') }, secrets, places)).toEqual({ after, all: '12', within: ['one', 'two', 'three', 'four', 'five', 'six'] });
        // TR2Main takes the script's numbers, other than the original.
        const numbers = { home: [], one: [20, 1], two: [20, 2], three: [] };
        expect(await scripted(2, { 'tr2main.dll': text('StatsBackgroundMode') }, { one: [190], two: [190, 191] }, numbers)).toEqual({ after: {}, all: '6', within: ['one', 'two', 'three'] });
        expect(await scripted(2, { 'tr2main.dll': text('StatsBackgroundMode') }, { one: [190], two: [190, 191], three: [190, 191, 192] }, numbers)).toBeNull();
        expect(await scripted(2, { 'tomb2.exe': text('MZ') }, { one: [190] }, { home: [], one: [] })).toEqual({ after: {}, all: '0', within: null });
    });
});

describe('the names in a Tomb Raider I game', () => {
    const TITLES = ["Lara's Home", 'Caves', 'City of Vilcabamba', 'Lost Valley', 'Tomb of Qualopec', "St. Francis' Folly", 'Colosseum', 'Palace Midas', 'The Cistern',
        'Tomb of Tihocan', 'City of Khamoon', 'Obelisk of Khamoon', 'Sanctuary of the Scion', "Natla's Mines", 'Atlantis', 'The Great Pyramid'];
    const SCENES = ['Cut Scene 1', 'Cut Scene 2', 'Cut Scene 3', 'Cut Scene 4', 'Title', 'Current Position'];
    const THINGS = ['Gold Idol', 'Machine Cog', 'Gold Bar', 'Eye of Horus', 'Ankh', 'Fuse', 'Scarab', 'Pyramid Key', 'Seal of Anubis', 'Silver Key', 'Neptune Key',
        'Rusty Key', 'Gold Key', 'Saphire Key', 'Atlas Key', 'Damocles Key', 'Thor Key'];
    const CARRIED = ['Compass', 'Pistols', 'Shotgun', 'Magnums', 'Uzis', 'Pistol Clips', 'Shotgun Shells', 'Magnum Clips', 'Uzi Clips', 'Grenade', 'Small Medi Pack',
        'Large Medi Pack', 'Lead Bar', 'Pickup', 'Scion', 'Puzzle', 'Key', 'Game', 'Detail Levels', 'Demo Mode', 'Sound', 'Controls', 'Gamma', "Lara's Home"];

    /** A program with these names, each with the room the original's has, and the author's written over some of them. */
    function program(windows: boolean, own: Record<string, string>): Uint8Array {
        const names = (list: string[], step: number): string => list.map((name) => {
            const room = Math.ceil((name.length + 1) / step) * step;
            return ((list === CARRIED && TITLES.includes(name) ? undefined : own[name]) ?? name).padEnd(room, '\0').slice(0, room);
        }).join('');
        const levels = [...TITLES, ...SCENES, '', ...THINGS];
        const text = windows
            ? `MZ\x90\0Inventory\0${names(CARRIED, 8)}\0\x24\x45\0${names(levels.filter((name) => name !== '').reverse(), 4)}%5d A\0`
            : `MZ\x90\0${names(CARRIED, 1)}savegame.%d\0rb\0${names(levels, 4)}%5d B\0`;
        return Uint8Array.from(text, (sign) => sign.charCodeAt(0));
    }

    /** A level with these things in it: 110 and 111 are puzzle pieces, 129 to 132 keys, 141 a pickup. */
    const level = (...things: number[]): Uint8Array => Uint8Array.from([...s32(0x20), ...zeros(86), ...s32(things.length), ...things.flatMap((thing) => [...s16(thing), ...zeros(20)]), ...zeros(64)]);

    /** What the strings files say of the levels and of what Lara carries, one after another in every language. */
    async function named(programs: Record<string, Uint8Array>, levels: Record<string, Uint8Array>): Promise<{ notes: string[]; says: string[][] }> {
        const upload = Object.entries({ ...programs, ...Object.fromEntries(Object.entries(levels).map(([name, data]) => [`data/${name}`, data])) }).map(([path, data]): MappedFile => ({ path, data }));
        const out = await setupCustomGameflow(Object.entries(levels).map(([name, data]) => ({ path: `games/${mod}/levels/${name}`, data })), mod, 1, false, 'Test');
        const notes = nameAsProgram(out, mod, 1, upload);
        const says = out.filter(({ path }) => /\/strings[^/]*\.json5$/.test(path)).map(({ data }) => {
            const doc = JSON.parse(new TextDecoder().decode(data)) as { levels: { title: string; objects?: Record<string, { name: string }> }[]; objects?: Record<string, { name: string }> };
            const things = (objects: Record<string, { name: string }> = {}): string[] => Object.entries(objects).map(([thing, { name }]) => `${thing}: ${name}`);
            return [...doc.levels.flatMap(({ title, objects }) => [title, ...things(objects)]), ...things(doc.objects)];
        });
        return { notes, says };
    }

    it('are the original program\'s where the author left them, also where the archive brings no program (TRCustoms 2846, 2233)', async () => {
        for (const programs of [{ 'tombati.exe': program(true, {}) }, { 'tomb.exe': program(false, {}) }, {}] as Record<string, Uint8Array>[]) {
            const { notes, says } = await named(programs, { 'level1.phd': level(), 'level2.phd': level(110, 129), 'extra.phd': level() });
            expect(notes).toEqual([]);
            expect(says).toHaveLength(10);
            for (const said of says) expect(said).toEqual(['Caves', 'City of Vilcabamba', 'puzzle_item_1: Gold Idol', 'key_item_1: Silver Key', 'extra']);
        }
    });

    it('are the author\'s where they wrote them into the program, in every language (TRCustoms 3146, 3246, 3316)', async () => {
        const own = { Caves: 'Bored', 'City of Vilcabamba': 'Run of the Mill', 'Silver Key': 'Currency', 'Lead Bar': 'Raw Meat', Scion: 'Prize', 'Gold Idol': '' };
        for (const windows of [true, false]) {
            const { notes, says } = await named({ [windows ? 'tombati.exe' : 'tomb.exe']: program(windows, own) }, { 'level1.phd': level(), 'level2.phd': level(110, 129) });
            expect(notes).toEqual(['Has the names its author wrote into the program.']);
            expect(says).toHaveLength(10);
            for (const said of says) expect(said).toEqual(['Bored', 'Run of the Mill', 'puzzle_item_1:  ', 'key_item_1: Currency', 'lead_bar_item: Raw Meat', 'scion_item_1: Prize']);
        }
    });

    it('are read where the author wiped out most of them (TRCustoms 3381)', async () => {
        const own = Object.fromEntries([...TITLES, ...THINGS].map((name) => [name, '']));
        const { says } = await named({ 'tombati.exe': program(true, own) }, { 'gym.phd': level() });
        expect(says[0]).toEqual([' ']);
    });

    it('are those of the program for Windows where the archive has both, and of Unfinished Business\'s own for its levels (TRCustoms 3358)', async () => {
        const { says } = await named({ 'tomb.exe': program(false, { Caves: 'Old' }), 'tombati.exe': program(true, { Caves: 'Ruins' }) }, { 'level1.phd': level(), 'end.phd': level() });
        expect(says[0]).toEqual(['Ruins', 'Atlantean Stronghold']);
    });

    it('are left away for a thing the program names in no such level, which TRX would number', async () => {
        const { says } = await named({ 'tombati.exe': program(true, {}) }, { 'level1.phd': level(129, 141) });
        for (const said of says) expect(said).toEqual(['Caves', 'key_item_1:  ', 'pickup_item_1:  ']);
    });

    it('stay as they are in a game made for TRX', async () => {
        const files: MappedFile[] = [{ path: `games/${mod}/gameflow.json5`, data: new TextEncoder().encode('{ levels: [{ path: "level1.phd" }] }') }];
        expect(nameAsProgram(files, mod, 1, TRX_GAME)).toEqual([]);
        expect(files).toHaveLength(1);
    });
});

describe('an animation without a frame', () => {
    const FRAME = [...zeros(18), ...s16(0x4000)];

    /** A level with nothing but two objects of one mesh and an animation each, and the frames of these. */
    function level(game: 1 | 2 | 3, ...frames: number[][]): Uint8Array {
        const animation = (i: number): number[] => [...s32(i * 20), 1, 10, ...zeros(26)];
        const object = (i: number): number[] => [...s32(i), ...s16(1, 0), ...s32(0, i * 20), ...s16(i)];
        return Uint8Array.from([
            ...s32({ 1: 0x20, 2: 45, 3: 0xff180038 }[game]), ...(game === 1 ? [] : zeros(1792)), ...s32(0, 0), ...s16(0), // palettes, pages, rooms
            ...s32(0, 0, 0), ...s32(2), ...animation(0), ...animation(1), ...s32(0, 0, 0, 0), // floor data to animations, and up to bones
            ...s32(frames.length * 10), ...frames.flat(), ...s32(2), ...object(0), ...object(1), 1, 2, 3, 4,
        ]);
    }

    function complete(data: Uint8Array) {
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }, { path: `games/${mod}/images/a.webp`, data }];
        const notes = addMissingFrames(files, mod);
        return { level: files[0]!.data, picture: files[1]!.data, notes };
    }

    it('gets one that leaves the object as it is, where it is the last (TRCustoms 2059)', () => {
        for (const game of [2, 3] as const) {
            const data = level(game, zeros(20));
            const done = complete(data);
            expect(done.level).toEqual(level(game, zeros(20), FRAME));
            expect(done.picture).toBe(data);
            expect(done.notes).toEqual(['Gave the last animation of a.tr2 the frame the level does not have.']);
        }
    });

    it('is left alone in Tomb Raider I and where every animation has a frame', () => {
        for (const data of [level(1, zeros(20)), level(3, zeros(20), zeros(20)), Uint8Array.of(1, 2, 3)]) {
            expect(complete(data)).toEqual({ level: data, picture: data, notes: [] });
        }
    });
});

describe('a sound table longer than usual', () => {
    const JUMP = [2, 0, 0], ON_LAND = 0x4000;

    /**
     * A Tomb Raider III level with nothing but sounds: which of them it has, in the order of their
     * details, and what plays them, the commands of its animations and its sound sources.
     */
    function level(size: number, has: number[], commands: number[][] = [], sources: number[] = [], behind: number[] = []): Uint8Array {
        const words = commands.flat();
        const table = Array.from({ length: size }, (_, sound) => has.indexOf(sound));
        return Uint8Array.from([
            ...s32(0xff180038), ...zeros(1792), ...s32(0, 0), ...s16(0), ...s32(0, 0, 0), // palettes, pages, rooms, floor data, meshes
            ...s32(commands.length),
            ...commands.flatMap((own, i) => [...zeros(28), ...s16(own.length / 3, commands.slice(0, i).flat().length)]),
            ...s32(0, 0, words.length), ...s16(...words), ...s32(0, 0, 0, 0, 0, 0, 0), // changes, ranges; bones to cameras
            ...s32(sources.length), ...sources.flatMap((sound) => [...s32(1, 2, 3), ...s16(sound, 0)]),
            ...s32(0, 0, 0, 0, 0), ...zeros(8192), ...s16(0, 0), // boxes to items, light map, cinematic frames, demo data
            ...s16(...table), ...s32(has.length), ...has.flatMap((_, i) => [...s16(i), 255, 10, 0, 0, ...s16(0x6004)]),
            ...s32(has.length), ...has.flatMap((_, i) => s32(i)), ...behind,
        ]);
    }

    function settle(data: Uint8Array) {
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }, { path: `games/${mod}/images/a.webp`, data }];
        const notes = settleSoundTables(files, mod);
        return { level: files[0]!.data, picture: files[1]!.data, notes };
    }

    it('gets its usual size (TRCustoms 3643)', () => {
        const data = level(373, [0, 361]);
        expect(settle(data)).toEqual({
            level: level(370, [0, 361]),
            picture: data,
            notes: ['Gave a.tr2, which has room for more sounds than usual, a sound table of the size TRX reads.'],
        });
    });

    it('keeps the sounds added to it under numbers nothing else has or plays (TRCustoms 3722)', () => {
        // 369 the level has, 367 something in it plays although the level does not have it.
        const data = level(373, [5, 369, 370, 372], [[5, 9, 370], [...JUMP, 5, 1, ON_LAND | 372], [5, 0, 5]], [372, 367, 369]);
        expect(settle(data).level).toEqual(level(370, [5, 369, 368, 366], [[5, 9, 368], [...JUMP, 5, 1, ON_LAND | 366], [5, 0, 5]], [366, 367, 369]));
    });

    it('is left alone where it is as long as usual, whatever follows the level', () => {
        for (const data of [level(370, [0, 361]), level(370, [0, 369], [], [], zeros(6)), level(370, [0]).slice(0, -1), Uint8Array.of(1, 2, 3)]) {
            expect(settle(data)).toEqual({ level: data, picture: data, notes: [] });
        }
    });
});

describe('the colour of a plain face', () => {
    /** The 16-bit palette: black, but for these entries. */
    const palette = (entries: Record<number, number[]>): number[] => Array.from({ length: 256 }, (_, i) => [...(entries[i] ?? [0, 0, 0]), 0]).flat();

    /** A level with one mesh, whose plain triangles have these colours. */
    function level(game: 1 | 2 | 3, colours: number[], entries: Record<number, number[]> = {}): Uint8Array {
        const mesh = [...zeros(10), ...s16(0, 0, 0, 0, 0), ...s16(colours.length), ...colours.flatMap((colour) => [...zeros(6), ...s16(colour)])];
        return Uint8Array.from([
            ...s32({ 1: 0x20, 2: 45, 3: 0xff180038 }[game]), ...(game === 1 ? [] : [...zeros(768), ...palette(entries)]), ...s32(0, 0), ...s16(0), // palettes, pages, rooms
            ...s32(0), ...s32(mesh.length / 2), ...mesh, ...s32(2, 0, 0), ...zeros(7 * 4), // floor data, the mesh and two pointers to it, animations to objects
        ]);
    }

    function keep(data: Uint8Array, gameVersion: number, upload: MappedFile[] = []) {
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }];
        const notes = keepPlainColours(files, mod, gameVersion, upload);
        return { data: files[0]!.data, notes };
    }

    const RED = [255, 0, 0], GREY = [169, 169, 169];

    it('moves from the upper half of the palette to an entry TRX reads (TRCustoms 2211)', () => {
        for (const game of [2, 3] as const) {
            const data = level(game, [0xfe07, 0x0102, 0xfe08, 0xfc09], { 1: GREY, 254: RED, 252: GREY });
            const done = keep(data, game);
            expect(done.data).toEqual(level(game, [0x0207, 0x0102, 0x0208, 0x0109], { 1: GREY, 2: RED, 254: RED, 252: GREY }));
            expect(done.notes).toEqual(['Kept the colour of 3 plain faces of a.tr2, which TRX takes for another.']);
        }
    });

    it('becomes the nearest one where every entry is taken', () => {
        const colours = Array.from({ length: 127 }, (_, i) => (i + 1) << 8);
        const entries = { 9: [250, 0, 0], 200: RED };
        expect(keep(level(2, [...colours, 200 << 8], entries), 2).data).toEqual(level(2, [...colours, 9 << 8], entries));
    });

    it('is the low byte in Tomb Raider I (TRCustoms 3205)', () => {
        expect(keep(level(1, [0x1093, 5]), 1, TRX_GAME)).toEqual({ data: level(1, [0x93, 5]), notes: ['Kept the colour of 1 plain face of a.tr2, which TRX takes for another.'] });
    });

    it('stays as the builder saw it in a game made with TRX, and where TRX reads it right', () => {
        const data = level(2, [0xfe07], { 254: RED });
        expect(keep(data, 2, TRX_GAME)).toEqual({ data, notes: [] });
        for (const fine of [level(1, [255]), level(2, [0x7f07]), Uint8Array.of(1, 2, 3)]) expect(keep(fine, 2)).toEqual({ data: fine, notes: [] });
    });
});

describe('a sunset', () => {
    /** A level with rooms lit these ways. */
    const level = (...modes: number[]): Uint8Array => Uint8Array.from([
        ...s32(45), ...zeros(1792), ...s32(0, 0), ...s16(modes.length),
        ...modes.flatMap((mode) => [...zeros(16), ...s32(1), ...s16(3, 0, 1, 1), ...zeros(8), ...s16(3, 3, mode, 0, 0), ...zeros(4)]), 3, 0, 3, 0,
    ]);

    function end(data: Uint8Array, { gameVersion = 2, upload = [] as MappedFile[], sequence = ['loop_game'] } = {}) {
        const flow = { levels: [{ path: 'A.tr2', sequence: sequence.map((type) => ({ type })) }] };
        const files: MappedFile[] = [{ path: `games/${mod}/gameflow.json5`, data: new TextEncoder().encode(JSON.stringify(flow)) }, { path: `games/${mod}/levels/a.tr2`, data }];
        const notes = endSunsets(files, mod, gameVersion, upload);
        return { data: files[1]!.data, notes };
    }

    it('does not fall in rooms marked for one where the script does not turn it on (TRCustoms 2203)', () => {
        expect(end(level(3, 1, 3, 2, 0))).toEqual({
            data: level(0, 1, 0, 2, 0),
            notes: ['Keeps the light of a.tr2 as it is: its rooms are marked for a sunset its script does not turn on.'],
        });
    });

    it('falls where the script says so, and in a game made with TRX', () => {
        const data = level(3, 0);
        for (const options of [{ sequence: ['enable_sunset', 'loop_game'] }, { upload: TRX_GAME }, { gameVersion: 3 }]) expect(end(data, options)).toEqual({ data, notes: [] });
        expect(end(level(0, 1)).notes).toEqual([]);
        expect(end(Uint8Array.of(1, 2, 3)).notes).toEqual([]);
    });

    it('falls only the second time where the script plays a level without it and then with it (TRCustoms 2188)', () => {
        const play = (path: string, ...types: string[]) => ({ path, sequence: types.map((type) => ({ type })) });
        const flow = { name: 'Venice', levels: [play('Venice.tr2', 'loop_game'), play('Venice.tr2', 'enable_sunset', 'loop_game')] };
        const files: MappedFile[] = [{ path: `games/${mod}/gameflow.json5`, data: new TextEncoder().encode(JSON.stringify(flow)) }, { path: `games/${mod}/levels/venice.tr2`, data: level(3, 1) }];
        expect(endSunsets(files, mod, 2, [])).toEqual(['Keeps the light of venice.tr2 as it is where its script turns no sunset on.']);
        expect(files.slice(1)).toEqual([{ path: `games/${mod}/levels/venice.tr2`, data: level(3, 1) }, { path: `games/${mod}/levels/venice-day.tr2`, data: level(0, 1) }]);
        expect(JSON.parse(new TextDecoder().decode(files[0]!.data))).toEqual({ ...flow, levels: [play('venice-day.tr2', 'loop_game'), flow.levels[1]] });
    });

    it('falls in a level that takes the place of Bartoli\'s Hideout and brings no script', async () => {
        const names = ['level1.tr2', 'Venice.tr2'];
        const files = names.map((name): MappedFile => ({ path: `games/${mod}/levels/${name}`, data: level(3) }));
        const out = await setupCustomGameflow(files, mod, 2, false, 'Test');
        const notes = endSunsets(out, mod, 2, []);
        expect(names.map((name) => out.find((file) => file.path === `games/${mod}/levels/${name}`)!.data)).toEqual([level(0), level(3)]);
        expect(notes).toHaveLength(1);
    });
});

describe('the light of an animating object', () => {
    const NONE = 255;
    type Light = { at: [number, number, number]; color: number[]; intensity: number; falloff: number };
    type Room = { ambient: number; z?: number; floor: number; ceiling: number; below?: number; above?: number; behind?: number; split?: boolean; lights?: Light[]; sun?: number[]; water?: boolean };
    type Box = [number, number, number, number, number, number];

    /** A Tomb Raider III level of rooms three blocks wide and long, and objects of a slot, a room, a place and a light of their own or none. Slot 351 has a box around it. */
    function level(rooms: Room[], objects: [number, number, [number, number, number], number?][], box?: Box, turn = 0): Uint8Array {
        // Floor data: nothing, then two words for the wall into each room, then two for a split floor.
        const floorData = [0, ...rooms.flatMap((_, i) => [0x8001, i]), 0x8007, 0];
        const room = ({ ambient, z = 0, floor, ceiling, below = NONE, above = NONE, behind, split, lights = [], sun, water }: Room): number[] => [
            ...s32(0, z, 0, 0, 0), ...s16(0), ...s16(3, 3), // place, mesh, portals, size
            ...Array.from({ length: 9 }, (_, i) => [
                // The wall at the far end leads into the room behind it.
                ...s16(split ? 1 + rooms.length * 2 : i % 3 === 2 && behind !== undefined ? 1 + behind * 2 : 0, 0), below, (floor / 256) & 255, above, (ceiling / 256) & 255,
            ]).flat(),
            ...s16(ambient, 0, lights.length + (sun ? 1 : 0)),
            ...lights.flatMap((light) => [...s32(...light.at), ...light.color, 0, ...s32(light.intensity, light.falloff)]),
            ...(sun ? [...s32(0, 0, 0), ...sun, 1, ...s16(0, 1000, 0, 0)] : []),
            ...s16(0, -1, water ? 1 : 0), ...zeros(3),
        ];
        return Uint8Array.from([
            ...s32(0xff180038), ...zeros(1792), ...s32(0, 0), ...s16(rooms.length), ...rooms.flatMap(room),
            ...s32(floorData.length), ...s16(...floorData), ...zeros(4 * 2), // meshes
            ...s32(box ? 1 : 0), ...(box ? zeros(32) : []), ...zeros(4 * 4), // animations, and what belongs to them
            ...s32(box ? 6 : 0), ...s16(...(box ?? [])), // frames
            ...s32(box ? 1 : 0), ...(box ? [...s32(351), ...zeros(14)] : []), ...zeros(4 * 9), // objects, and up to the textures
            ...s32(objects.length), ...objects.flatMap(([id, at, place, shade = -1]) => [...s16(id, at), ...s32(...place), ...s16(turn, shade, -1, 0x3e00)]),
        ]);
    }

    const LAMP: Light = { at: [1536, -512, 1536], color: [128, 64, 0], intensity: 8191, falloff: 4096 };
    const lit: Room = { ambient: 0x1fff - 32 * 63, floor: 0, ceiling: -1024, above: 1, lights: [LAMP] };
    const dark: Room = { ambient: 0x1fff, floor: -1024, ceiling: -2048, below: 0 };
    const UNDER_THE_CEILING: [number, number, number] = [1536, -1024, 1536];

    function keep(data: Uint8Array, upload: MappedFile[] = [], game = 3, water_color?: string) {
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }];
        const notes = keepObjectLight(files, mod, game, upload, { levels: [{ file: 'a.tr2', conditions: { water_color } }], cutscenes: [], brightRain: false });
        return { data: files[0]!.data, notes };
    }

    it('stays that of the room it was put into, where TRX finds a dark one above it (TRCustoms 3603)', () => {
        const done = keep(level([lit, dark], [[351, 0, UNDER_THE_CEILING], [100, 0, UNDER_THE_CEILING]]));
        // 64 from everywhere, 61 from the lamp a half block away, and half of the lamp's colour, in steps of eight.
        const [red, green, blue] = [187, 155.9, 125].map((part) => Math.round(part / 8));
        expect(done.data).toEqual(level([lit, dark], [[351, 0, UNDER_THE_CEILING, red! | (green! << 5) | (blue! << 10)], [100, 0, UNDER_THE_CEILING]]));
        expect(done.notes).toEqual(['Kept the light of 1 animating object of a.tr2, which TRX moves into another room.']);
    });

    it('stays the same behind the wall of its room, and counts the sun', () => {
        const rooms: Room[] = [{ ...lit, above: NONE, lights: [], sun: [80, 80, 80], behind: 1 }, { ...dark, z: 1024, floor: 0, ceiling: -1024, below: NONE }];
        const behind: [number, number, number] = [1536, -512, 2560];
        const part = Math.round((64 + 40) / 8);
        expect(keep(level(rooms, [[349, 0, behind]])).data).toEqual(level(rooms, [[349, 0, behind, part * 0x421]]));
    });

    it('is that at the middle of the object, however it is turned', () => {
        const long: Box = [0, 0, -512, -512, 0, 2048];
        const at = (x: number): Room => ({ ...lit, lights: [{ ...LAMP, at: [x, -1536, 1536] }] });
        const [near, far] = [at(2560), at(512)].map((room) => keep(level([room, dark], [[351, 0, UNDER_THE_CEILING]], long, 0x4000)).data);
        // The lamp is right at the middle: 64 and 64 from everywhere, and half of its colour.
        const [red, green, blue] = [191.9, 159.9, 127.9].map((part) => Math.round(part / 8));
        expect(near).toEqual(level([at(2560), dark], [[351, 0, UNDER_THE_CEILING, red! | (green! << 5) | (blue! << 10)]], long, 0x4000));
        expect(far).not.toEqual(level([at(512), dark], [[351, 0, UNDER_THE_CEILING, red! | (green! << 5) | (blue! << 10)]], long, 0x4000));
    });

    it('makes up for the colour of the water under an object, and not of the water it is in (3643, 3079)', () => {
        const dry: Room = { ...dark, ambient: lit.ambient, below: 1 };
        const flooded: Room = { ambient: 0x1fff, floor: 0, ceiling: -1024, above: 0, water: true };
        const low: [number, number, number] = [1536, -896, 1536];
        const over = (box: Box, color?: string) => keep(level([dry, flooded], [[351, 0, low]], box), [], 3, color).data;
        const [above, inside]: Box[] = [[0, 0, -1024, 0, 0, 0], [0, 0, 0, 512, 0, 0]];
        const own = (red: number, green: number, blue: number, box: Box) => level([dry, flooded], [[351, 0, low, red | (green << 5) | (blue << 10)]], box);
        expect(over(above!, '#CCFF80')).toEqual(own(10, 8, 16, above!));
        expect(over(above!)).toEqual(own(16, 9, 8, above!));
        expect(over(inside!, '#CCFF80')).toEqual(own(8, 8, 8, inside!));
    });

    it('is left alone where TRX has the same light, or the object its own', () => {
        const same: Room = { ...dark, ambient: lit.ambient, lights: [LAMP] };
        for (const data of [
            level([lit, same], [[351, 0, UNDER_THE_CEILING]]),
            level([lit, dark], [[351, 0, UNDER_THE_CEILING, 0x1234]]),
            level([lit, dark], [[351, 0, [1536, -512, 1536]], [355, 0, UNDER_THE_CEILING]]),
            level([{ ...lit, split: true }, dark], [[351, 0, UNDER_THE_CEILING]]),
            Uint8Array.of(1, 2, 3),
        ]) expect(keep(data)).toEqual({ data, notes: [] });
    });

    it('is up to the author in a game made with TRX', () => {
        const data = level([lit, dark], [[351, 0, UNDER_THE_CEILING]]);
        expect(keep(data, TRX_GAME)).toEqual({ data, notes: [] });
        expect(keep(data, [], 2)).toEqual({ data, notes: [] });
    });
});

describe('a cutscene', () => {
    const LEVELS = ['data\\HOME.TR2', 'data\\ONE.TR2'];

    /** The original program's script with these cutscenes, and nothing to play but what it does when it starts. */
    function script(scenes: string[], atStart: number[] = []): Uint8Array {
        const block = (names: string[]): number[] => {
            const texts = names.map((name) => [...new TextEncoder().encode(name), 0]);
            return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
        };
        return Uint8Array.from([
            ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(LEVELS.length, 0, 0, 0, scenes.length), ...zeros(50), // options
            ...block(LEVELS), ...block([]), ...block([]), ...block([]), ...block(LEVELS), ...block(scenes),
            ...s16(0, ...LEVELS.map(() => atStart.length * 2)), ...s16(atStart.length * 2 + 2, ...atStart, 9), // where each level's sequence starts, and one that ends at once
        ]);
    }

    /** Such a game converted: its game flow, and the scripts it comes with. */
    async function convert(gameVersion: number, names: string[], data = Uint8Array.of(1, 2, 3), atStart: number[] = []) {
        const files: MappedFile[] = [
            { path: `games/${mod}/tombpc.dat`, data: script(names.map((name) => `data\\${name.toUpperCase()}`), atStart) },
            ...['home.tr2', 'one.tr2', ...names].map((name): MappedFile => ({ path: `games/${mod}/levels/${name}`, data })),
        ];
        const out = await setupCustomGameflow(files, mod, gameVersion, false, 'Test');
        const text = (path: string): string => new TextDecoder().decode(out.find((file) => file.path === `games/${mod}/${path}`)!.data);
        const scripts = out.map((file) => file.path.split('/scripts/')[1]).filter((name) => name !== undefined);
        return { flow: JSON.parse(text('gameflow.json5')), scripts, text };
    }

    /** The same, where every file of the game is this scene of the original one. */
    async function convertOriginal(gameVersion: number, scene: string, names: string[]) {
        const data = Uint8Array.of(4, 5, 6);
        const known = ORIGINAL_LEVELS[gameVersion]!;
        const before = known[scene]!;
        known[scene] = await blobId(data);
        try {
            return await convert(gameVersion, names, data);
        } finally {
            known[scene] = before;
        }
    }

    it('keeps the animations Lara acts by, which TRX\'s own would replace (TRCustoms 2745, 3225)', async () => {
        for (const gameVersion of [2, 3]) {
            const { flow, scripts } = await convert(gameVersion, ['cut3.tr2', 'cut8.tr2', 'mine.tr2']);
            expect(flow.injections).toContain('lara_animations.bin');
            expect(flow.cutscenes.map((scene: { path: string }) => scene.path)).toEqual(['cut3.tr2', 'cut8.tr2', 'mine.tr2']);
            for (const scene of flow.cutscenes) {
                expect(scene.inherit_injections).toBe(false);
                expect(scene.injections).toEqual(expect.arrayContaining(['font.bin', 'lara_outfits.bin', 'misc_sprites.bin']));
                expect(scene.injections.filter((name: string) => /animations|extra|setup/.test(name))).toEqual([]);
            }
            expect(scripts).toEqual([]);
        }
    });

    it('of the original game gets what TRX plays its actors by, under any name (TRCustoms 2551, 3535)', async () => {
        const { flow, scripts } = await convertOriginal(2, 'cut2.tr2', ['cut2.tr2', 'mine.tr2']);
        expect(flow.cutscenes).toHaveLength(2);
        for (const scene of flow.cutscenes) expect(scene.injections[0]).toBe('cut2_setup.bin');
        expect(scripts).toEqual([]);
    });

    it('plays when the program starts, where the script says so (TRCustoms 2224)', async () => {
        const [track, scene] = [10, 5];
        const { flow } = await convert(3, ['mine.tr2', 'dream.tr2'], undefined, [track, 66, scene, 1]);
        expect(flow.title.sequence).toEqual([{ type: 'play_cutscene', cutscene_id: 1 }, { type: 'exit_to_title' }]);
        expect(flow.cutscenes.map(({ path, music_track }: { path: string; music_track: number }) => [path, music_track])).toEqual([['mine.tr2', -1], ['dream.tr2', 66]]);
        // One the game does not bring is left out.
        expect((await convert(3, ['mine.tr2'], undefined, [scene, 1])).flow.title.sequence).toEqual([{ type: 'exit_to_title' }]);
    });

    it('that changes Lara\'s clothes, or puts a can into her hand, still does (TRCustoms 2551, 3065)', async () => {
        const rig = await convertOriginal(2, 'cut3.tr2', ['rig.tr2']);
        expect(rig.scripts).toEqual(['rig.lua']);
        expect(rig.text('scripts/rig.lua')).toMatch(/outfit = "tr2_classic"[^]*outfit = "tr2_diving_suit"/);

        const crates = await convertOriginal(3, 'cut8.tr2', ['cut8.tr2']);
        expect(crates.scripts).toEqual(['cut8.lua']);
        expect(crates.text('scripts/cut8.lua')).toContain('trx.lara.set_mesh(hand, trx.catalog.objects.lara_pistols, hand)');
    });
});

describe('the picture its own program shows when it starts', () => {
    const text = (...words: string[]): Uint8Array => new TextEncoder().encode(words.join('\0'));
    const TOMB2 = text('data\\title.pcx', 'data\\legal.pcx');
    const TOMB3 = text('pix\\legal.bmp');
    const TR2MAIN = text('pix', '.png', 'data\\legal.pcx');
    const OWN = Uint8Array.of(1, 2, 3);
    const OTHER = Uint8Array.of(4, 5, 6);

    /** What the title begins with, and the picture it finds under that name. */
    async function start(gameVersion: number, upload: Record<string, Uint8Array>, sequence: object[] = [{ type: 'exit_to_title' }]) {
        const flow = { path: `games/${mod}/gameflow.json5`, data: text(JSON.stringify({ title: { sequence } })) };
        const files: MappedFile[] = [flow, { path: `games/${mod}/images/legal.pcx`, data: OTHER }];
        const all = { 'My game/data/one.tr2': OTHER, ...upload };
        const notes = await keepStartPicture(files, mod, gameVersion, Object.entries(all).map(([path, data]) => ({ path, data })));
        const events = JSON.parse(new TextDecoder().decode(flow.data)).title.sequence as { type: string; path?: string }[];
        expect(events.slice(-sequence.length)).toEqual(sequence);
        expect(notes).toHaveLength(events.length - sequence.length);
        const [event] = events.slice(0, -sequence.length);
        return event && { event, data: files.find((file) => file.path === `games/${mod}/images/${event.path}`)?.data };
    }

    it('is shown first, before the films, for as long as there', async () => {
        const film = [{ type: 'play_fmv', fmv_id: 0 }, { type: 'exit_to_title' }];
        expect(await start(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/LEGAL.PCX': OWN }, film))
            .toEqual({ event: { type: 'display_picture', path: 'legal.pcx', display_time: 3, legal: true }, data: OWN });
        expect(await start(3, { 'My game/tomb3.exe': TOMB3, 'My game/Pix/Legal.bmp': OWN }))
            .toEqual({ event: { type: 'display_picture', path: 'legal.bmp', display_time: 5, legal: true }, data: OWN });
        // The program of Tomb Raider I adds the ending itself.
        expect(await start(1, { 'My game/tombati.exe': text('data\\titleh', 'data\\eidospc', ''), 'My game/data/EIDOSPC.PCX': OWN }))
            .toEqual({ event: { type: 'display_picture', path: 'eidospc.pcx', display_time: 1, legal: true }, data: OWN });
    });

    it('is the one TR2Main takes for a 16:9 window', async () => {
        const all = { 'My game/Tomb2.exe': TOMB2, 'My game/data/legal.pcx': OTHER, 'My game/pix/legal.pcx': OTHER, 'My game/pix/4x3/legal.png': OTHER, 'My game/pix/16x9/legal.png': OWN };
        expect((await start(2, { ...all, 'My game/TR2Main.dll': TR2MAIN }))).toMatchObject({ event: { path: 'legal.png' }, data: OWN });
        expect((await start(2, { 'My game/TR2Main.dll': TR2MAIN, 'My game/data/legal.pcx': OTHER, 'My game/pix/legal.pcx': OWN }))).toMatchObject({ event: { path: 'legal.pcx' }, data: OWN });
        // The original program, and the first builds of TR2Main, know no other place.
        expect((await start(2, all))).toMatchObject({ event: { path: 'legal.pcx' }, data: OTHER });
        expect((await start(2, { ...all, 'My game/TR2Main.dll': text('data\\legal.pcx') }))).toMatchObject({ event: { path: 'legal.pcx' }, data: OTHER });
    });

    it('is left out where it is the original game\'s, and where no program shows one', async () => {
        const id = await blobId(OWN);
        ORIGINAL_NOTICES.add(id);
        try {
            expect(await start(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/legal.pcx': OWN })).toBeUndefined();
            // The builder's own that TR2Main passes over for the original's is not shown there either.
            expect(await start(2, { 'My game/TR2Main.dll': TR2MAIN, 'My game/pix/16x9/legal.png': OWN, 'My game/data/legal.pcx': OTHER })).toBeUndefined();
        } finally {
            ORIGINAL_NOTICES.delete(id);
        }
        expect(await start(3, { 'My game/tomb3.exe': TOMB3, 'My game/data/legal.pcx': OWN })).toBeUndefined();
        expect(await start(2, { 'My game/data/legal.pcx': OWN })).toBeUndefined();
        expect(await start(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/legal.pcx': new Uint8Array() })).toBeUndefined();
        expect(await start(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/legal.pcx': OWN, 'My game/cfg/TR2X_gameflow.json5': OWN })).toBeUndefined();
    });
});

/** A script of Tomb Raider III with these levels, whose title and loading pictures are these. The first level is Lara's home, the first sequence the title's. */
function tomb3Script(title: string, pictures: string[], levels: string[], sequences: number[][]): Uint8Array {
    const block = (words: string[]): number[] => {
        const texts = words.map((word) => [...new TextEncoder().encode(word), 0]);
        return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
    };
    return Uint8Array.from([
        ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(levels.length, pictures.length, 2, 1, 0), ...zeros(50), // options
        ...block(levels), ...block(pictures), ...block(['data\\title.tr2', title]), ...block(['fmv\\one.rpl']), ...block(levels.map((level) => `data\\${level.toUpperCase()}.TR2`)), ...block([]),
        ...s16(...sequences.map((_, i) => sequences.slice(0, i).flat().length), sequences.flat().length), ...sequences.flat(),
    ]);
}

describe('the pictures of the builder behind the title menu and while a level loads', () => {
    const text = (...words: string[]): Uint8Array => new TextEncoder().encode(words.join('\0'));
    const TOMB2 = text('data\\title.pcx', 'data\\legal.pcx');
    const TR2MAIN = text('pix', '.png', 'data\\title.pcx');
    const [OWN, OTHER, ORIGINAL] = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6), Uint8Array.of(7, 8, 9)];

    async function keep(gameVersion: number, upload: Record<string, Uint8Array>, files: MappedFile[] = [], levels: object[] = []) {
        const flow = { path: `games/${mod}/gameflow.json5`, data: text(JSON.stringify({ main_menu_picture: 'title_eu.webp', levels })) };
        const all = { 'My game/data/one.tr2': OTHER, ...upload };
        const id = await blobId(ORIGINAL);
        const lists = [ORIGINAL_TITLES[gameVersion]!, ORIGINAL_LOADING_PICTURES];
        for (const list of lists) list.add(id);
        try {
            files.push(flow);
            await keepTitlePictures(files, mod, gameVersion, Object.entries(all).map(([path, data]) => ({ path, data })));
        } finally {
            for (const list of lists) list.delete(id);
        }
        const images = Object.fromEntries(files.filter(({ path }) => path.includes('/images/')).map(({ path, data }) => [path.split('/images/')[1], data]));
        return { flow: JSON.parse(new TextDecoder().decode(flow.data)), images, files };
    }

    it('take the place of the original title in Tomb Raider II', async () => {
        const { flow, images } = await keep(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/TITLE.PCX': OWN });
        expect(flow.main_menu_picture).toBe('title.pcx');
        expect(images).toEqual({ 'title.pcx': OWN });
        expect((await keep(2, { 'My game/Tomb2.exe': TOMB2, 'My game/data/title.pcx': ORIGINAL })).flow.main_menu_picture).toBe('title_eu.webp');
        // What TR2Main shows in place of the builder's stays there as well.
        expect((await keep(2, { 'My game/Tomb2.exe': TOMB2, 'My game/TR2Main.dll': TR2MAIN, 'My game/data/title.pcx': OWN, 'My game/pix/title.png': ORIGINAL })).flow.main_menu_picture).toBe('title_eu.webp');
    });

    it('take the place of the original title in Tomb Raider I (TRCustoms 3207, 3223, 3246, 3257, 3316, 3381, 3591)', async () => {
        const program = { 'My game/tombati.exe': text('data\\titleh', 'data\\eidospc', '') };
        const { flow, images } = await keep(1, { ...program, 'My game/DATA/TITLEH.PCX': OWN });
        expect(flow.main_menu_picture).toBe('titleh.pcx');
        expect(images).toEqual({ 'titleh.pcx': OWN });
        expect((await keep(1, { ...program, 'My game/data/titleh.pcx': ORIGINAL })).flow.main_menu_picture).toBe('title_eu.webp');
        expect((await keep(1, { ...program, 'My game/data/titleh.pcx': OWN, 'My game/gameflow.json5': OTHER })).flow.main_menu_picture).toBe('title_eu.webp');
    });

    it('have the colours of the title level in Tomb Raider I, as its program shows them (TRCustoms 3207, 3223, 3246, 3257)', async () => {
        const picture = Uint8Array.from([10, 5, 1, 8, 7, 7, 12, ...new Array<number>(768).fill(200)]);
        const colours = [63, 0, 63, ...Array.from({ length: 765 }, (_, i) => i % 64)];
        // Its items, the light map and the colours are all a level needs here.
        const level = Uint8Array.from([...s32(0x20), ...zeros(86), ...s32(1), ...zeros(22), ...zeros(32 * 256), ...colours, ...zeros(8)]);
        const program = { 'My game/tombati.exe': text('data\\titleh', 'data\\eidospc', ''), 'My game/data/titleh.pcx': picture };
        const shown = (await keep(1, { ...program, 'My game/data/TITLE.PHD': level })).images['titleh.pcx']!;
        expect([...shown.subarray(0, 7)]).toEqual([...picture.subarray(0, 7)]);
        expect([...shown.subarray(7, 16)]).toEqual([0, 0, 0, 0, 4, 8, 12, 16, 20]);
        expect(shown).toHaveLength(picture.length);
        // Without a title level of its own, or with one that breaks off, it stays as it is.
        expect((await keep(1, program)).images['titleh.pcx']).toEqual(picture);
        expect((await keep(1, { ...program, 'My game/data/title.phd': level.slice(0, 5000) })).images['titleh.pcx']).toEqual(picture);
    });

    it('show for each shape of screen the builder drew one for, and win over an original in another', async () => {
        const program = { 'My game/Tomb2.exe': TOMB2, 'My game/TR2Main.dll': TR2MAIN, 'My game/data/title.pcx': ORIGINAL };
        const both = await keep(2, { ...program, 'My game/pix/16x9/title.png': OWN, 'My game/pix/4x3/title.png': OTHER, 'My game/pix/3x2/title.png': OWN });
        expect(both.flow.main_menu_picture).toBe('title.png');
        expect(both.images).toEqual({ 'title.png': OWN, '4x3/title.png': OTHER });
        const one = await keep(2, { ...program, 'My game/pix/16x9/title.png': ORIGINAL, 'My game/pix/4x3/title.png': OWN });
        expect(one.images).toEqual({ 'title.png': OWN });
    });

    /** A script of Tomb Raider III with a home and two levels, whose title and loading pictures are these. The first plays a film before it starts, the second names no picture. */
    async function convert(title: string, pictures: string[], upload: Record<string, Uint8Array>, two = [4, 2, 6, 9]) {
        const script = tomb3Script(title, pictures, ['Home', 'One', 'Two'], [s16(9), s16(12, 0, 4, 0, 6, 9), s16(10, 34, 12, 1, 3, 0, 4, 1, 6, 9), s16(...two)]);
        const set = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: script },
            ...['levels/home.tr2', 'levels/one.tr2', 'levels/two.tr2', 'fmv/one.mp4'].map((name): MappedFile => ({ path: `games/${mod}/${name}`, data: OTHER })),
        ], mod, 3, false, 'Test');
        const { files } = await migrateDataFiles(set, mod, 3, null);
        const flowFile = files.splice(files.findIndex((file) => file.path === `games/${mod}/gameflow.json5`), 1)[0]!;
        const { levels } = JSON.parse(new TextDecoder().decode(flowFile.data));
        const out = await keep(3, { 'My game/data/tombpc.dat': script, ...upload }, files, levels);
        const shown = out.flow.levels.map(({ sequence }: { sequence: { type: string; path?: string }[] }) => sequence.filter(({ type }) => /^(?:loading_screen|play_fmv|loop_game)$/.test(type)).map(({ type, path }) => path ?? type));
        const behind = out.flow.levels.map(({ sequence }: { sequence: { type: string; background_path?: string }[] }) => sequence.find(({ type }) => type === 'level_stats')?.background_path);
        return { title: out.flow.main_menu_picture, shown, behind, images: out.images, always: out.files.some(({ path, data }) => /settings/.test(path) && new TextDecoder().decode(data).includes('"loading_screens": "always"')) };
    }

    it('are the ones the script of Tomb Raider III names', async () => {
        const pictures = ['pix\\house.bmp', 'pix\\castle.bmp'];
        const upload = { 'My game/pix/TitleUK.bmp': OWN, 'My game/Pix/HOUSE.bmp': ORIGINAL, 'My game/Pix/Castle.bmp': OTHER };
        const out = await convert('pix\\titleuk.bmp', pictures, upload);
        expect(out).toMatchObject({ title: 'titleuk.bmp', always: true, images: { 'titleuk.bmp': OWN, 'castle.bmp': OTHER } });
        // The original's stays out. The builder's shows as the level loads, and for the next one too, which names none.
        expect(out.shown).toEqual([['loop_game'], ['play_fmv', 'castle.bmp', 'loop_game'], ['castle.bmp', 'loop_game']]);
        // A name in data\ stands in the game flow without the folder.
        const inData = await convert('pix\\titleuk.bmp', ['data\\house.bmp', 'data\\castle.bmp'], { 'My game/DATA/HOUSE.bmp': ORIGINAL, 'My game/DATA/Castle.bmp': OTHER });
        expect(inData.shown).toEqual(out.shown);
        const none = await convert('pix\\titleuk.bmp', pictures, { 'My game/pix/titleuk.bmp': ORIGINAL, 'My game/Pix/HOUSE.bmp': ORIGINAL });
        expect(none).toMatchObject({ title: 'title_eu.webp', shown: [['loop_game'], ['play_fmv', 'loop_game'], ['loop_game']], images: {}, always: false });
    });

    it('stand behind the statistics that come after a film in Tomb Raider III (TRCustoms 1940, 2110, 2315)', async () => {
        const pictures = ['pix\\house.bmp', 'pix\\castle.bmp'];
        const film = [12, 1, 4, 2, 3, 0, 6, 9];
        const own = { 'My game/Pix/HOUSE.bmp': ORIGINAL, 'My game/Pix/Castle.bmp': OTHER };
        // Without a film between them it is the level itself, as TRX has it: a film before the level does not count.
        expect((await convert('pix\\titleuk.bmp', pictures, own)).behind).toEqual([undefined, undefined, undefined]);
        expect((await convert('pix\\titleuk.bmp', pictures, own, film)).behind).toEqual([undefined, undefined, 'castle.bmp']);
        // The original's as well, which is TRX's own. One that is not there leaves the statistics on nothing.
        const original = await convert('pix\\titleuk.bmp', pictures, { 'My game/Pix/Castle.bmp': ORIGINAL }, film);
        expect(original).toMatchObject({ behind: [undefined, undefined, 'castle.webp'], images: {}, always: false });
        expect((await convert('pix\\titleuk.bmp', pictures, {}, film)).behind).toEqual([undefined, undefined, undefined]);
        // The program does not ask whether the film is there.
        const missing = await convert('pix\\titleuk.bmp', pictures, own, [12, 1, 4, 2, 3, 7, 6, 9]);
        expect(missing).toMatchObject({ behind: [undefined, undefined, 'castle.bmp'], shown: [['loop_game'], expect.anything(), ['castle.bmp', 'loop_game']] });
    });

    it('stand there by what the script says of the level, as its program reads it', () => {
        const [picture, loop, film, scene, stats] = [{ type: 'loading_screen', path: 'a.bmp' }, { type: 'loop_game' }, { type: 'play_fmv' }, { type: 'play_cutscene' }, { type: 'level_stats' }];
        const seen = (number: number, ...after: object[]) => pictureAfterFilm([picture, loop, ...after], number);
        expect(seen(1, film, stats)).toBe('a.bmp');
        expect(seen(1, film, scene, stats)).toBe('a.bmp');
        expect(seen(1, scene, stats)).toBeUndefined();
        expect(seen(1, stats, film)).toBeUndefined();
        // Two in a row are an opening, which the program does not count.
        expect(seen(1, film, film, stats)).toBeUndefined();
        expect(seen(1, film, scene, film, stats)).toBe('a.bmp');
        // A film before the level, and the two places in the list that never stand on it.
        expect(pictureAfterFilm([film, picture, loop, stats], 1)).toBeUndefined();
        expect([15, 16, 17, 20].map((number) => seen(number, film, stats))).toEqual(['a.bmp', undefined, 'a.bmp', undefined]);
    });
});

describe('the pictures at the end of the game', () => {
    const text = (...words: string[]): Uint8Array => new TextEncoder().encode(words.join('\0'));
    const TOMB2 = { 'My game/Tomb2.exe': text('data\\credit0?.pcx') };
    const TR2MAIN = { ...TOMB2, 'My game/TR2Main.dll': text('.png', 'data\\credit%02d.pcx', 'data\\end.pcx') };
    const TOMB3 = { 'My game/tomb3.exe': text('pix\\theend.bmp', 'pix\\credit0?.bmp') };
    const [OWN, OTHER, ORIGINAL] = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6), Uint8Array.of(7, 8, 9)];
    const LOOP = { type: 'loop_game' };

    /** What the last level goes on with, in short, and the pictures the game gets. The original's first credits are ORIGINAL. */
    async function end(gameVersion: number, upload: Record<string, Uint8Array>, { complete = true, script = true, statistics = true, behind = undefined as string | undefined, loads = [] as string[] } = {}) {
        const stats = { type: 'total_stats', background_path: gameVersion === 2 ? 'end.webp' : 'theend2.webp' };
        const levels = [{ path: 'one.tr2', sequence: [LOOP, { type: 'level_complete' }] }, { path: 'two.tr2', sequence: [LOOP, statistics ? { type: 'level_stats', background_path: behind } : { type: 'level_complete' }, ...(complete ? [stats] : [])] }];
        const flow = { path: `games/${mod}/gameflow.json5`, data: text(JSON.stringify({ levels })) };
        const files: MappedFile[] = [flow, ...(script ? [{ path: `games/${mod}/tombpc.dat`, data: loads.length > 0 ? tomb3Script('pix\\title.bmp', loads, ['one', 'two'], [s16(9), s16(12, 0, 4, 0, 6, 9), s16(12, 1, 4, 1, 15, 9)]) : OTHER }] : [])];
        const ids = ORIGINAL_CREDITS[gameVersion]!['credit01.webp']!;
        const original = await blobId(ORIGINAL);
        ids.push(original);
        ORIGINAL_LOADING_PICTURES.add(original);
        let notes: string[];
        try {
            notes = await keepEndPictures(files, mod, gameVersion, Object.entries({ 'My game/data/one.tr2': OTHER, ...upload }).map(([path, data]) => ({ path, data })));
        } finally {
            ids.pop();
            ORIGINAL_LOADING_PICTURES.delete(original);
        }
        const made = JSON.parse(new TextDecoder().decode(flow.data)).levels as { sequence: Record<string, unknown>[] }[];
        expect(made[0]).toEqual(levels[0]);
        const events = made[1]!.sequence.slice(2);
        const images = Object.fromEntries(files.filter(({ path }) => path.includes('/images/')).map(({ path, data }) => [path.split('/images/')[1], data]));
        const shown = events.map((event) => (event.type === 'play_music' ? `track ${event.music_track}` : event.type === 'total_stats' ? `statistics on ${event.background_path}` : event.stats_backdrop ? `${event.path ?? 'the level'} in grey` : event.path ?? 'black'));
        return { events, shown, images, notes };
    }

    const lasts = (event: Record<string, unknown>): number => ['fade_in_time', 'display_time', 'fade_out_time'].reduce((sum, key) => sum + (event[key] as number), 0);

    it('are the builder\'s, in the order of the program, and then the final statistics on black in Tomb Raider II', async () => {
        const { events, shown, images, notes } = await end(2, { ...TOMB2, 'My game/data/CREDIT02.pcx': OTHER, 'My game/data/credit01.pcx': OWN, 'My game/data/credit04.pcx': new Uint8Array(), 'My game/data/end.pcx': OWN });
        expect(shown).toEqual(['track 48', 'credit01.pcx', 'credit02.pcx', 'black', 'statistics on black.png']);
        expect(images).toMatchObject({ 'credit01.pcx': OWN, 'credit02.pcx': OTHER });
        expect([...images['black.png']!.slice(1, 4)]).toEqual([...text('PNG')]);
        for (const event of events.slice(1, -1)) expect(event).toMatchObject({ type: 'display_picture', credit: true });
        expect(notes).toEqual(['Shows the 2 pictures of its own at the end of the game, as on a PC.']);
    });

    it('end on a picture with TR2Main, which has them for each shape of screen', async () => {
        const all = { ...TR2MAIN, 'My game/data/credit01.pcx': OTHER, 'My game/pix/16x9/credit01.png': OWN, 'My game/pix/4x3/credit01.png': OTHER, 'My game/pix/credit03.jpg': OTHER, 'My game/pix/end.png': OWN };
        const { shown, images } = await end(2, all);
        expect(shown).toEqual(['track 48', 'credit01.png', 'credit03.jpg', 'statistics on end.png']);
        expect(images).toEqual({ 'credit01.png': OWN, '4x3/credit01.png': OTHER, 'credit03.jpg': OTHER, 'end.png': OWN });
        // Its first builds leave the end to the original program.
        expect((await end(2, { ...all, 'My game/TR2Main.dll': text('Direct3D') })).shown).toEqual(['track 48', 'credit01.pcx', 'black', 'statistics on black.png']);
    });

    it('begin and end with one more in Tomb Raider III', async () => {
        const { shown, events } = await end(3, { ...TOMB3, 'My game/Pix/TheEnd.bmp': OWN, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`My game/pix/credit0${n}.bmp`, n === 2 ? ORIGINAL : OTHER])), 'My game/pix/theend2.bmp': OWN });
        expect(shown).toEqual(['track 121', 'theend.bmp', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (n === 2 ? 'credit01.webp' : `credit0${n}.bmp`)), 'statistics on theend2.bmp']);
        for (const event of events.slice(1, -1)) expect(lasts(event)).toBeCloseTo(5.2);
    });

    it('stay for as long in Tomb Raider III where some are not there, behind the one before the last (seen on TRCustoms 3059, 2589, 2264, 2031)', async () => {
        const some = await end(3, { ...TOMB3, 'My game/pix/theend.bmp': OWN, 'My game/pix/credit01.bmp': OTHER, 'My game/pix/credit02.bmp': OTHER, 'My game/pix/credit08.bmp': OTHER, 'My game/pix/credit09.bmp': OTHER });
        expect(some.shown).toEqual(['track 121', 'theend.bmp', 'credit01.bmp', 'credit02.bmp', 'credit01.bmp', 'credit08.bmp', 'credit09.bmp', 'statistics on credit09.bmp']);
        expect(lasts(some.events[4]!)).toBeCloseTo(5 * 5.2);
        // The statistics come over what is on the screen by then.
        const few = await end(3, { ...TOMB3, 'My game/pix/theend.bmp': OWN, 'My game/pix/credit01.bmp': OTHER, 'My game/pix/credit02.bmp': OTHER });
        expect(few.shown).toEqual(['track 121', 'theend.bmp', 'credit01.bmp', 'credit02.bmp', 'credit01.bmp', 'statistics on credit01.bmp']);
        // Behind "theend" there is only the picture of the level itself, the builder's or the original's.
        const loads = ['pix\\house.bmp', 'pix\\Castle.bmp'];
        const ends = { ...TOMB3, 'My game/pix/theend.bmp': OWN, 'My game/pix/theend2.bmp': OWN };
        expect((await end(3, { ...ends, 'My game/pix/castle.bmp': OTHER }, { loads })).shown).toEqual(['track 121', 'theend.bmp', 'castle.bmp', 'statistics on theend2.bmp']);
        expect((await end(3, { ...ends, 'My game/pix/castle.bmp': ORIGINAL }, { loads })).shown).toEqual(['track 121', 'theend.bmp', 'castle.webp', 'statistics on theend2.bmp']);
        expect((await end(3, { ...TOMB3, 'My game/pix/credit01.bmp': OTHER, 'My game/pix/castle.bmp': OTHER }, { loads })).shown.slice(0, 3)).toEqual(['track 121', 'the level in grey', 'credit01.bmp']);
        const none = await end(3, TOMB3, { loads });
        expect(none.shown).toEqual(['track 121', 'the level in grey', 'black', 'statistics on black.png']);
        expect(none.events.slice(1, 3).map(lasts)).toEqual([expect.closeTo(5.2), expect.closeTo(9 * 5.2)]);
        const unseen = await end(3, TOMB3, { loads, statistics: false });
        expect(unseen.shown).toEqual(['track 121', 'black', 'statistics on black.png']);
        expect(lasts(unseen.events[1]!)).toBeCloseTo(10 * 5.2);
    });

    it('are the picture of the last level in Tomb Raider III where none of them is there, behind the statistics of the level as well (seen on TRCustoms 2026, 2080)', async () => {
        const loads = ['pix\\house.bmp', 'pix\\Castle.bmp'];
        const upload = { ...TOMB3, 'My game/pix/castle.bmp': OTHER };
        const after = await end(3, upload, { loads });
        expect(after.shown).toEqual(['track 121', 'the level in grey', 'castle.bmp', 'statistics on castle.bmp']);
        expect(after.events.slice(1, 3).map(lasts)).toEqual([expect.closeTo(5.2), expect.closeTo(9 * 5.2)]);
        // After a film those statistics stood on that picture, which is then what stays in grey.
        expect((await end(3, upload, { loads, behind: 'castle.bmp' })).shown).toEqual(['track 121', 'castle.bmp in grey', 'castle.bmp', 'statistics on castle.bmp']);
        // Without those statistics it comes at once.
        const at = await end(3, upload, { loads, statistics: false });
        expect(at.shown).toEqual(['track 121', 'castle.bmp', 'statistics on castle.bmp']);
        expect(lasts(at.events[1]!)).toBeCloseTo(10 * 5.2);
        expect((await end(3, { ...TOMB3, 'My game/pix/castle.bmp': ORIGINAL }, { loads })).shown).toEqual(['track 121', 'the level in grey', 'castle.webp', 'statistics on castle.webp']);
    });

    it('are TRX\'s where they are the original\'s, and in a game that is played with the original\'s program', async () => {
        expect((await end(2, { ...TOMB2, 'My game/data/credit01.pcx': ORIGINAL })).shown).toEqual(['track 48', 'credit01.webp', 'black', 'statistics on black.png']);
        const bare = await end(2, { 'My game/data/credit02.pcx': OWN });
        expect(bare.shown).toEqual(['track 48', 'credit01.webp', 'credit02.pcx', ...[3, 4, 5, 6, 7, 8].map((n) => `credit0${n}.webp`), 'end.webp', 'black', 'statistics on black.png']);
        expect((await end(3, {})).shown).toEqual(['track 121', 'theend.webp', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `credit0${n}.webp`), 'statistics on theend2.webp']);
        expect(bare.notes).toEqual(['Shows the picture of its own at the end of the game, as on a PC.']);
    });

    it('do not come where the script does not end the game, nor in a game made with TRX', async () => {
        const all = { ...TOMB2, 'My game/data/credit01.pcx': OWN };
        expect((await end(2, all, { complete: false })).shown).toEqual([]);
        expect((await end(2, all, { script: false })).shown).toEqual(['statistics on end.webp']);
        expect((await end(2, { ...all, 'My game/cfg/TR2X_gameflow.json5': OWN })).shown).toEqual(['statistics on end.webp']);
    });
});

describe('a film', () => {
    /** The game flow of a game with two levels, whose script names these films, plays some at the program's start and some before the second level. */
    async function convert(films: string[], atStart: number[], before: number[], brings: string[], data = Uint8Array.of(1, 2, 3)) {
        const block = (names: string[]): number[] => {
            const texts = names.map((name) => [...new TextEncoder().encode(name), 0]);
            return [...s16(...texts.map((_, i) => texts.slice(0, i).flat().length)), ...s16(texts.flat().length), ...texts.flat()];
        };
        const play = (ids: number[]): number[] => ids.flatMap((id) => [3, id]);
        const [start, home, level] = [s16(...play(atStart), 9), s16(4, 0, 6, 9), s16(...play(before), 4, 1, 6, 9)];
        const script = Uint8Array.from([
            ...s32(3), ...zeros(256), ...s16(124), ...zeros(64), ...s16(2, 0, 0, films.length, 0), ...zeros(50), // options
            ...block(['Home', 'One']), ...block([]), ...block([]), ...block(films), ...block(['data\\HOME.TR2', 'data\\ONE.TR2']), ...block([]),
            ...s16(0, start.length, start.length + home.length, start.length + home.length + level.length), ...start, ...home, ...level,
        ]);
        const out = await setupCustomGameflow([
            { path: `games/${mod}/tombpc.dat`, data: script },
            ...['levels/home.tr2', 'levels/one.tr2', ...brings].map((name): MappedFile => ({ path: `games/${mod}/${name}`, data })),
        ], mod, 2, false, 'Test');
        const flow = JSON.parse(new TextDecoder().decode(out.find((file) => file.path === `games/${mod}/gameflow.json5`)!.data));
        const played = (sequence: { type: string; fmv_id: number }[]): string[] => sequence.filter(({ type }) => type === 'play_fmv').map(({ fmv_id }) => flow.fmvs[fmv_id].path);
        return { files: flow.fmvs.map(({ path }: { path: string }) => path), title: played(flow.title.sequence), level: played(flow.levels[1].sequence), last: flow.title.sequence.at(-1).type };
    }

    it('plays under the ending its file has (TRCustoms 3768, 3926)', async () => {
        expect(await convert(['FMV\\LOGO.RPL', 'FMV\\INTRO.RPL', 'FMV\\2.RPL'], [], [1, 2], ['fmv/intro.mp4', 'fmv/2.avi', 'images/logo.png']))
            .toEqual({ files: ['intro.mp4', '2.avi'], title: [], level: ['intro.mp4', '2.avi'], last: 'exit_to_title' });
        expect(await convert(['FMV\\INTRO.RPL'], [], [0], ['fmv/intro.rpl', 'fmv/intro.mp4'])).toMatchObject({ files: ['intro.mp4'] });
        expect(await convert(['FMV\\JEEP.RPL'], [], [0], ['fmv/jeep.rpl'])).toMatchObject({ files: ['jeep.rpl'] });
    });

    it('plays when the program starts, where the script says so (TRCustoms 3617)', async () => {
        expect(await convert(['FMV\\LOGO.RPL', 'FMV\\INTRO.RPL'], [0, 1], [0], ['fmv/logo.mp4']))
            .toEqual({ files: ['logo.mp4'], title: ['logo.mp4'], level: ['logo.mp4'], last: 'exit_to_title' });
    });

    it('is left out where TRX could only play its sound: in HEVC above Full HD (TRCustoms 3859)', async () => {
        const track = (format: string, width: number, height: number) =>
            Uint8Array.from([...zeros(9), ...new TextEncoder().encode(`stsd\0\0\0\0\0\0\0\x01\0\0\0\0${format}`), ...zeros(24), width >> 8, width & 255, height >> 8, height & 255]);
        const plays = async (data: ReturnType<typeof track>): Promise<string[]> => (await convert(['FMV\\LOGO.RPL'], [0], [], ['fmv/logo.mp4'], data)).title;
        expect(await plays(track('hvc1', 2534, 1080))).toEqual([]);
        expect(await plays(track('hvc1', 1920, 1080))).toEqual(['logo.mp4']);
        expect(await plays(track('avc1', 2534, 1080))).toEqual(['logo.mp4']);
    });
});

describe('objects the original Tomb Raider III only draws', () => {
    const OLD_GAME: MappedFile[] = [{ path: 'data/a.tr2', data: Uint8Array.of() }];

    /** A Tomb Raider III level with nothing but these objects standing in it. */
    const level = (...objects: number[]): Uint8Array => Uint8Array.from([
        ...s32(0xff180038), ...zeros(1792), ...s32(0, 0), ...s16(0), // palettes, pages, rooms
        ...zeros(19 * 4), // floor data to object textures
        ...s32(objects.length), ...objects.flatMap((slot) => [...s16(slot), ...zeros(22)]),
        ...zeros(8192), ...s16(0, 0), ...zeros(370 * 2), ...s32(0, 0), // light map, cinematic frames, demo data, sounds
    ]);

    /** The game's own table of objects, if it gets one, and whether TRX plays the game with it. */
    function convert(data: Uint8Array, upload = OLD_GAME) {
        const flow = new TextEncoder().encode('{"levels": [{"path": "a.tr2"}]}');
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }, { path: `games/${mod}/gameflow.json5`, data: flow }];
        const notes = namePlainObjects(files, mod, 3, upload);
        const table = files.find((file) => file.path === `games/${mod}/catalog_objects.csv`);
        let refused: unknown;
        try {
            checkPlayable(files, mod, 3, upload);
        } catch (error) {
            refused = error;
        }
        return { notes, table: table && new TextDecoder().decode(table.data), refused };
    }

    it('are named beside all TRX knows, so that it draws them too (TRCustoms 2109, 2447, 2516, 2764, 3584)', () => {
        const { notes, table, refused } = convert(level(0, 267, 109, 43, 43));
        expect(table).toMatch(/^0, +lara$/m);
        expect(table).toMatch(/^49, +willard$/m); // the one Lara fights
        expect(table).toMatch(/\n43, original:43\n109, original:109\n267, original:267\n$/);
        expect(notes).toEqual(['Named 3 objects the original only draws, which TRX\'s own table leaves out.']);
        expect(refused).toBeUndefined();
    });

    it('get no table where a level has none of them', () => {
        expect(convert(level(0, 49))).toEqual({ notes: [], table: undefined, refused: undefined });
    });

    it('are left as they are in a game made for TRX, which refuses them', () => {
        const { table, refused } = convert(level(0, 43), TRX_GAME);
        expect(table).toBeUndefined();
        expect(refused).toBeInstanceOf(UnplayableLevelError);
    });

    it('do not make a game playable whose program has objects of its own (TRCustoms 3722)', () => {
        const { refused } = convert(level(0, 43, 376));
        expect(refused).toBeInstanceOf(UnplayableLevelError);
        expect(String(refused)).toContain('376');
    });
});

describe('a Lara marked as invisible', () => {
    const OLD_GAME: MappedFile[] = [{ path: 'data/a.tr2', data: Uint8Array.of() }];

    /** A Tomb Raider III level with these objects, each with its flags. */
    const level = (...items: [slot: number, flags: number][]): Uint8Array => Uint8Array.from([
        ...s32(0xff180038), ...zeros(1792), ...s32(0, 0), ...s16(0), ...zeros(19 * 4),
        ...s32(items.length), ...items.flatMap(([slot, flags]) => [...s16(slot), ...zeros(20), ...s16(flags)]),
        ...zeros(8192), ...s16(0, 0), ...zeros(370 * 2), ...s32(0, 0),
    ]);
    function show(data: Uint8Array, upload = OLD_GAME) {
        const files: MappedFile[] = [{ path: `games/${mod}/levels/a.tr2`, data }];
        const notes = showLara(files, mod, 3, upload);
        return { notes, data: files[0]!.data };
    }

    it('is seen all the same, as in the original (TRCustoms 2084, 2085, 2098 to 2102)', () => {
        const { notes, data } = show(level([0, 0x8100], [49, 0x0100]));
        expect(data).toEqual(level([0, 0x8000], [49, 0x0100]));
        expect(notes).toEqual(['Shows Lara in a.tr2, which marks her as invisible; the original program shows her all the same.']);
    });

    it('stays as she is where she is not the one who is played, or in a game made with TRX', () => {
        for (const [data, upload] of [[level([0, 0x8100], [0, 0]), OLD_GAME], [level([0, 0]), OLD_GAME], [level([0, 0x8100]), TRX_GAME]] as const) {
            expect(show(data, upload)).toEqual({ notes: [], data });
        }
    });
});
