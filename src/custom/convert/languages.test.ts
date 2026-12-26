// A game's translations. TRX starts in the language of the player's system
// and refuses a strings file that names another number of levels than the
// game flow has, as TRX's own translations do in the archive of a level built
// inside a whole TRX (TRCustoms 3952 in Italian).
import { describe, expect, it } from 'vitest';
import { detectGameVersion, processFiles } from '../../../converter/client/src/converter/gamedata.ts';
import { setupCustomGameflow } from '../../../converter/client/src/converter/gameflow.ts';
import { migrateToCurrentTRX } from '../../../converter/client/src/converter/migrate.ts';
import type { MappedFile } from '../../../converter/client/src/converter/types.ts';

const encoder = new TextEncoder();
const json = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value));
const LEVEL = new Uint8Array(64);
new DataView(LEVEL.buffer).setUint32(0, 0xff180038, true);

const titles = (count: number, name: string) => Array.from({ length: count }, (_, i) => ({ title: `${name} ${i + 1}` }));

async function convert(strings: Record<string, unknown>) {
    const files: MappedFile[] = [
        { path: 'games/tr3/gameflow.json5', data: json({
            title: { path: 'title.tr2', sequence: [{ type: 'exit_to_title' }] },
            levels: ['one.tr2', 'two.tr2'].map((path) => ({ path, sequence: [{ type: 'loop_game' }] })),
        }) },
        ...['title', 'one', 'two'].map((name) => ({ path: `games/tr3/levels/${name}.tr2`, data: LEVEL })),
        ...Object.entries(strings).map(([name, doc]) => ({ path: `games/tr3/${name}`, data: json(doc) })),
    ];
    const mod = 'custom-lang';
    const { mapped } = processFiles(files, mod);
    const version = Number(detectGameVersion(files));
    const { files: out, notes } = await migrateToCurrentTRX(await setupCustomGameflow(mapped, mod, version, false, 'Test'), { modDir: mod, gameVersion: version, upload: files });
    const read = (name: string) => JSON.parse(new TextDecoder().decode(out.find((f) => f.path === `games/${mod}/${name}`)!.data));
    return { read, notes: notes.join('\n') };
}

const own = { levels: titles(2, 'Temple') };

describe('translations of a custom level', () => {
    const LANGUAGES = ['de', 'fr', 'gd', 'it', 'pl', 'ru', 'en-gb', 'pt-br'];

    it('leave out the level names of the original game, in every language', async () => {
        const foreign = { levels: titles(21, 'Giungla'), cutscenes: [{}], objects: { key_1: { name: 'Chiave' } } };
        const { read, notes } = await convert({ 'strings.json5': own, ...Object.fromEntries(LANGUAGES.map((lang) => [`strings-${lang}.json5`, foreign])) });
        for (const lang of LANGUAGES) {
            const strings = read(`strings-${lang}.json5`);
            // The name comes from strings.json5 then, which every translation falls back to.
            expect(strings.levels, lang).toBeUndefined();
            expect(strings.objects.key_1.name, lang).toBe('Chiave');
            // The game has no cutscenes, and TRX does not look at their names.
            expect(strings.cutscenes, lang).toEqual([{}]);
        }
        expect(read('strings.json5').levels).toEqual(own.levels);
        expect(notes).toContain('8 translations (de, en-gb, fr, gd, it, pl, pt-br, ru)');
    });

    it('keep the level names the builder translated', async () => {
        const { read, notes } = await convert({ 'strings.json5': own, 'strings-it.json5': { levels: titles(2, 'Tempio') } });
        expect(read('strings-it.json5').levels).toEqual(titles(2, 'Tempio'));
        expect(notes).not.toContain('translation');
    });
});
