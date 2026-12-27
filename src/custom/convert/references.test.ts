// The files a converted game flow names, settled against what the game
// brings: TRX reads no game flow at all when one of its levels is missing,
// finds injections by name, and tells case apart.
import { describe, expect, it } from 'vitest';
import { checkHasLevels, settleReferences, UnplayableLevelError, type BaseNeed } from '../../../converter/client/src/converter/references.ts';
import { createOutputZip } from '../../../converter/client/src/converter/zip.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const mod = 'custom-refs';
const file = (path: string): MappedFile => ({ path: `games/${mod}/${path}`, data: new Uint8Array([1]) });

function settle(flow: unknown, others: string[]): { flow: any; notes: string[] } {
    const files = [{ path: `games/${mod}/gameflow.json5`, data: encoder.encode(JSON.stringify(flow)) }, ...others.map(file)];
    const notes = settleReferences(files, mod, 2);
    return { flow: JSON.parse(new TextDecoder().decode(files[0].data)), notes };
}

describe('level files', () => {
    it('makes a level the game does not bring a stand-in, keeping the numbers after it', () => {
        const { flow, notes } = settle({
            title: { path: 'title.tr2', sequence: [] },
            levels: [
                { type: 'gym', path: 'assault.tr2', sequence: [] },
                { path: 'mine.tr2', sequence: [] },
                { path: 'boat.tr2', sequence: [] },
                { path: 'other.tr2', sequence: [] },
            ],
            cutscenes: [{ path: 'cut1.tr2', sequence: [] }],
            demos: [{ path: 'keel.tr2', sequence: [] }],
        }, ['levels/mine.tr2', 'levels/Other.tr2']);
        // A title the game does not bring is the original game's where the
        // player has it, else a level of its own; a home it does not bring
        // is a stand-in, as a player need not have the original.
        expect(flow.title.path).toEqual(['title.tr2', 'mine.tr2']);
        expect(flow.levels[0]).toEqual({ type: 'dummy', sequence: [] });
        expect(flow.levels[1].path).toBe('mine.tr2');
        expect(flow.levels[2]).toEqual({ type: 'dummy', sequence: [] });
        expect(flow.levels[3].path).toBe('Other.tr2');
        expect(flow.cutscenes).toEqual([{ type: 'dummy', sequence: [] }]);
        expect(flow.demos).toBeUndefined();
        expect(notes.join(' ')).toMatch(/stand-ins/);
    });

    it('finds a level by its name alone, as TR2X named them by their path', () => {
        const { flow } = settle({ levels: [{ path: 'data/Mine.TR2', sequence: [] }] }, ['levels/mine.tr2']);
        expect(flow.levels[0].path).toBe('mine.tr2');
    });

    it('finds a TR3 cutscene where TRX looks for it, in cuts/', () => {
        const { flow } = settle({ levels: [], cutscenes: [{ path: 'cut6.tr2', sequence: [] }] }, ['cuts/cut6.tr2']);
        expect(flow.cutscenes[0].path).toBe('cut6.tr2');
    });
});

describe('injections', () => {
    it('names them as TRX finds them, and leaves out what neither the game nor TRX has', () => {
        const { flow, notes } = settle({
            injections: ['data/injections/font.bin', 'data/injections/mine.bin', 'gone.bin'],
            levels: [{ path: 'mine.tr2', sequence: [], injections: ['data/injections/winston_model.bin'] }],
        }, ['levels/mine.tr2', 'injections/Mine.bin']);
        expect(flow.injections).toEqual(['font.bin', 'Mine.bin']);
        expect(flow.levels[0].injections).toEqual(['winston_model.bin']);
        expect(notes.join(' ')).toMatch(/gone\.bin/);
    });
});

describe('pictures, videos and sound', () => {
    it('spells a name as the file is, trying the other extensions TRX tries', () => {
        const { flow } = settle({
            main_menu_picture: 'Title.png',
            sfx_path: 'MAIN.SFX',
            fmvs: [{ path: 'Ending.mp4' }],
            levels: [{ path: 'mine.tr2', sequence: [{ type: 'loading_screen', path: 'Canada.png' }, { type: 'total_stats', background_path: 'END.PCX' }] }],
        }, ['levels/mine.tr2', 'images/title.webp', 'main.sfx', 'fmv/ending.mp4', 'images/canada.png', 'images/end.png']);
        expect(flow.main_menu_picture).toBe('title.webp');
        expect(flow.sfx_path).toBe('main.sfx');
        expect(flow.fmvs[0].path).toBe('ending.mp4');
        expect(flow.levels[0].sequence[0].path).toBe('canada.png');
        expect(flow.levels[0].sequence[1].background_path).toBe('end.png');
    });
});

describe('files of the original game', () => {
    const settleFetching = (flow: unknown, others: string[]) => {
        const files = [{ path: `games/${mod}/gameflow.json5`, data: encoder.encode(JSON.stringify(flow)) }, ...others.map(file)];
        const needs: BaseNeed[] = [];
        settleReferences(files, mod, 2, { fetchBase: true, needs });
        return { flow: JSON.parse(new TextDecoder().decode(files[0].data)), needs };
    };

    it('takes from the server what the game plays and does not bring, up to the level that ends it', () => {
        const { flow, needs } = settleFetching({
            title: { path: 'title.tr2', music_track: 64, sequence: [] },
            levels: [
                { type: 'gym', path: 'assault.tr2', lara_outfit: 'level_default', sequence: [] },
                { path: 'mine.tr2', lara_outfit: 'level_default', sequence: [{ type: 'loop_game' }, { type: 'level_complete' }] },
                { path: 'data/venice.tr2', lara_outfit: 'level_default', music_track: 33, sequence: [{ type: 'play_cutscene', cutscene_id: 0 }, { type: 'total_stats' }] },
                { path: 'opera.tr2', sequence: [] },
            ],
            cutscenes: [{ path: 'cut1.tr2', sequence: [] }, { path: 'cut2.tr2', sequence: [] }],
        }, ['levels/mine.tr2']);
        const levels = needs.filter((n) => n.kind === 'level').map((n) => n.to);
        expect(levels).toEqual(['levels/title.tr2', 'levels/assault.tr2', 'levels/venice.tr2', 'levels/cut1.tr2']);
        // The original's levels wear TRX's outfits of the original.
        expect(flow.levels[0].lara_outfit).toBe('tr2_gym');
        expect(flow.levels[2]).toMatchObject({ path: 'venice.tr2', lara_outfit: 'tr2_classic' });
        // Past the end, and a cutscene nothing plays, stay stand-ins.
        expect(flow.levels[3]).toEqual({ type: 'dummy', sequence: [] });
        expect(flow.cutscenes[1]).toEqual({ type: 'dummy', sequence: [] });
        // TR2 plays every sound from its sound file.
        expect(needs).toContainEqual({ kind: 'sfx', name: 'main.sfx', to: 'main.sfx' });
        expect(flow.sfx_path).toBe('main.sfx');
        // Music: what the flow names, the original's levels play and the engine plays by itself.
        const tracks = needs.filter((n) => n.kind === 'music').map((n) => Number(n.name));
        expect(tracks).toEqual(expect.arrayContaining([33, 43]));
        // A track the original does not have is not asked for.
        expect(tracks).not.toContain(64);
        expect(needs.find((n) => n.name === '33')?.to).toBe('music/33');
    });

    it('takes nothing a game brings, and no music when it brings all it plays', () => {
        const { needs } = settleFetching({
            title: { path: 'title.tr2', music_track: 64, sequence: [] },
            sfx_path: 'MAIN.SFX',
            levels: [{ path: 'mine.tr2', music_track: 33, sequence: [] }],
        }, ['levels/mine.tr2', 'levels/title.tr2', 'main.sfx', 'music/cdaudio.wad']);
        expect(needs).toEqual([]);
    });

    // A game flow made from the stock one, whose title and levels play the
    // original's films, and one film of the game's own.
    const withFilms = (level: string, others: string[]) => settleFetching({
        title: { path: 'mine.tr2', sequence: [{ type: 'play_fmv', fmv_id: 0 }] },
        fmvs: [{ path: 'LOGO.AVI', legal: true }, { path: 'data/fmv/ancient.rpl', intro: true }, { path: 'MODERN.AVI' }, { path: 'landing.avi' }, { path: 'own.mp4' }],
        levels: [
            { type: 'gym', path: 'assault.tr2', sequence: [] },
            { path: 'mine.tr2', sequence: [{ type: 'play_fmv', fmv_id: 2 }, { type: 'play_fmv', fmv_id: 4 }, { type: 'play_cutscene', cutscene_id: 0 }] },
            { path: level, sequence: [{ type: 'total_stats' }] },
        ],
        cutscenes: [{ path: 'cut1.tr2', sequence: [] }],
    }, ['levels/mine.tr2', 'levels/other.tr2', 'main.sfx', 'music/cdaudio.wad', ...others]);
    const films = (needs: BaseNeed[]) => needs.filter((n) => n.kind === 'fmv').map((n) => n.to);

    it('takes the films of the original with its levels, but for those the game brings', () => {
        const { flow, needs } = withFilms('venice.tr2', ['fmv/own.mp4', 'fmv/modern.mp4']);
        expect(films(needs)).toEqual(['fmv/logo.rpl', 'fmv/ancient.rpl']);
        expect(flow.fmvs.map((fmv: { path: string }) => fmv.path)).toEqual(['logo.rpl', 'ancient.rpl', 'modern.mp4', 'landing.avi', 'own.mp4']);
    });

    it('takes no film for a game with levels of its own, though it borrows the home and a cutscene', () => {
        const { flow, needs } = withFilms('other.tr2', ['fmv/own.mp4', 'fmv/modern.mp4']);
        expect(needs.map((n) => n.to)).toEqual(expect.arrayContaining(['levels/assault.tr2', 'levels/cut1.tr2']));
        expect(films(needs)).toEqual([]);
        // The player's own copy of the original does not bring them back either.
        expect(flow.fmvs).toEqual([
            { path: 'not-brought/logo.rpl', legal: true }, { path: 'not-brought/ancient.rpl', intro: true },
            { path: 'modern.mp4' }, { path: 'not-brought/landing.rpl' }, { path: 'own.mp4' },
        ]);
        // The films keep their numbers, and the events that play them stay.
        expect(flow.levels[1].sequence[0]).toEqual({ type: 'play_fmv', fmv_id: 2 });
    });
});

describe('games with no level', () => {
    const upload = (path: string, data = new Uint8Array([1])): MappedFile => ({ path, data });
    // A self-extracting program: the program, then a ZIP of its files.
    const program = (names: string[]): Uint8Array<ArrayBuffer> => {
        const zip = createOutputZip(names.map((name) => ({ path: name, data: new Uint8Array([1]) })));
        const out = new Uint8Array(4096 + zip.length);
        out.set([0x4d, 0x5a]);
        out.set(zip, 4096);
        return out;
    };
    const stop = (files: MappedFile[], mapped: MappedFile[] = []): string => {
        try {
            checkHasLevels(files, mapped);
        } catch (error) {
            expect(error).toBeInstanceOf(UnplayableLevelError);
            return (error as Error).message;
        }
        return '';
    };

    it('plays a game that brings a level', () => {
        expect(stop([upload('DATA/LEVEL1.PHD')], [file('levels/level1.phd')])).toBe('');
        expect(stop([upload('data/mine.TR2')], [file('levels/mine.TR2')])).toBe('');
    });

    it('says so of a mod of Tomb Raider I-III Remastered shipped as a program (TRCustoms 3972)', () => {
        const exe = upload('TombRaiderOutbreak.exe', program(['zm_level.txt', '3/DATA/SEWER.TR2', '3\\tomb3.dll', 'winmm.dll']));
        expect(stop([exe])).toBe('TRX cannot play this level: it is a mod of Tomb Raider I-III Remastered, which comes as a '
            + 'Windows program (TombRaiderOutbreak.exe) that runs the Remastered games with their own code changed.');
    });

    it('says so of an installer TRX cannot open', () => {
        expect(stop([upload('Setup.exe', program(['game/data/level1.phd']))])).toBe(
            'TRX cannot play this level: it comes as a Windows program (Setup.exe) and has no level files TRX can read.');
        expect(stop([upload('readme.txt'), upload('sub/Install.EXE', new Uint8Array(100))])).toContain('(Install.EXE)');
    });

    it('says so of files with no level', () => {
        expect(stop([upload('readme.txt'), upload('music/02.ogg')], [file('music/02.ogg')])).toBe(
            'TRX cannot play this level: its files hold no level.');
    });
});
