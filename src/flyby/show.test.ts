import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlybyOptions } from './FlybyLayer';
import type { FlybyChoice, FlybyGame } from './pick';

const layers: { options: FlybyOptions; flown: number[]; level: string }[] = [];
let games: FlybyGame[] = [];
let counts: Record<string, number | null> = {};
const broken = new Set<string>();
const themes: string[] = [];

vi.mock('../audio', () => ({ nextTheme: () => undefined, showTheme: (theme: { key: string } | null) => themes.push(theme?.key ?? '') }));
vi.mock('./pick', () => ({ flybyGames: async () => games }));
vi.mock('./weather', () => ({ levelWeather: () => null }));
vi.mock('./planned', () => ({
    plannedCount: async (mod: string, file: string) => counts[`${mod}/${file}`] ?? null,
    plannedRoutes: async (mod: string, file: string) => (counts[`${mod}/${file}`] === undefined ? null : Array.from({ length: counts[`${mod}/${file}`]! }, () => ({}))),
}));
vi.mock('./load', () => ({
    loadPreparedLevel: async (_: Uint8Array, level: string, _seed: undefined, planned: unknown[] | null) => {
        if (broken.has(level)) throw new Error('damaged');
        return { level, routes: planned ?? [{}] };
    },
}));
vi.mock('./FlybyLayer', () => ({
    FlybyLayer: class {
        readonly flown: number[];
        constructor({ level }: { level: string }, options: FlybyOptions) {
            this.flown = [options.route ?? 0];
            layers.push({ options, flown: this.flown, level });
        }
        fly(index: number): void {
            this.flown.push(index);
        }
        flyOn(): void {
            this.flown.push(-1);
        }
    },
}));

const { FlybyShow } = await import('./show');

const game = (mod: string, ...files: string[]): FlybyGame => ({
    id: mod,
    levels: files.map((fileName) => ({
        key: `${mod}/${fileName}`,
        mod,
        fileName,
        load: async (): Promise<FlybyChoice> => ({ bytes: new Uint8Array(1), fileName, mod, caption: fileName, theme: { key: mod } as FlybyChoice['theme'] }),
    })),
});

const settle = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
};
/** Lets the flight on screen come to its end. */
const flyToEnd = async () => {
    const { options } = layers.at(-1)!;
    options.onEnding!();
    await settle();
    options.onEnd!();
    await settle();
};

const backgrounds: unknown[] = [];
const captions: string[] = [];
const begin = async () => {
    const show = new FlybyShow({ stage: () => ({ setBackground: (layer: unknown) => backgrounds.push(layer) }), reducedMotion: false, onLevel: ({ caption }) => captions.push(caption) });
    await show.start();
    return show;
};

describe('the show behind the menu', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        layers.length = backgrounds.length = captions.length = themes.length = 0;
        broken.clear();
        const stored = new Map([['trx-suite:flybys-shown', '{"flights":[],"last":null}']]);
        vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
        games = [game('tr1', 'a.phd', 'b.phd', 'c.phd', 'd.phd')];
        counts = { 'tr1/a.phd': 1, 'tr1/b.phd': 2, 'tr1/c.phd': 0, 'tr1/d.phd': 1 };
    });

    it('goes on through the whole game, level after level, before anything comes again', async () => {
        await begin();
        for (let i = 0; i < 3; i++) await flyToEnd();
        expect(layers.map(({ level, flown }) => `${level}#${flown[0]}`).sort()).toEqual(['a.phd#0', 'b.phd#0', 'b.phd#1', 'd.phd#0']);
        layers.slice(1).forEach(({ level }, i) => expect(level).not.toBe(layers[i]!.level));
        expect(captions).toEqual(layers.map(({ level }) => level));
        // Each new level first clears the old one away.
        expect(backgrounds.filter((layer) => layer === null)).toHaveLength(4);
    });

    it('begins the next visit with another game', async () => {
        games.push(game('tr2', 'x.tr2'));
        counts['tr2/x.tr2'] = 1;
        await begin();
        const first = themes[0];
        await begin();
        expect(themes[1]).not.toBe(first);
    });

    it('passes over a level that cannot be read', async () => {
        broken.add('a.phd').add('b.phd');
        await begin();
        expect(layers[0]!.level).toBe('d.phd');
    });

    it('stays with the level on screen when there is no other', async () => {
        broken.add('a.phd').add('b.phd');
        await begin();
        await flyToEnd();
        expect(layers).toHaveLength(1);
        expect(layers[0]!.flown).toEqual([0, 0]);
    });

    it('flies the other flights of the only level without reading it again', async () => {
        games = [game('tr3', 'house.tr2')];
        counts = { 'tr3/house.tr2': 2 };
        await begin();
        await flyToEnd();
        expect(layers).toHaveLength(1);
        expect([...layers[0]!.flown].sort()).toEqual([0, 1]);
    });

    it('shows a level nobody laid a flight through', async () => {
        games = [game('tr1', 'other.phd')];
        counts = {};
        await begin();
        expect(layers[0]!.level).toBe('other.phd');
    });

    it('lets the level fly on once it is stopped', async () => {
        const show = await begin();
        show.stop();
        await flyToEnd();
        expect(layers).toHaveLength(1);
        expect(layers[0]!.flown.at(-1)).toBe(-1);
    });

    it('shows nothing without any level', async () => {
        games = [];
        await begin();
        expect(layers).toHaveLength(0);
    });
});
