// The levels the menu can fly through: those of the official games and
// expansions in the library. Players without any get the levels the server
// gives everyone (Croft Manor by default).

import type { FlybyLevel, FlybyManifest } from '../../shared/api.ts';
import { findOfficialGame, OFFICIAL_GAMES } from '../../shared/games.ts';
import { libraryTheme, serverTheme, type MenuTheme } from '../audio/themes';
import { findDamagedGameData } from '../gamedata/damaged';
import { getGameDataFile, listGameData, listGameDataPaths } from '../gamedata/store';
import { LEVEL_TITLES } from '../games/levels';
import { isScenic } from './scenic';

export interface FlybyChoice {
    bytes: Uint8Array;
    fileName: string;
    /** The game it is from. */
    mod: string;
    /** "Lara's Home · Tomb Raider III", for the caption. */
    caption: string;
    /** The main theme of its game, for the menu to play while it flies by. */
    theme: MenuTheme | null;
}

/** A level to read when its turn comes. */
export interface FlybySource {
    /** "tr1/LEVEL2.PHD" */
    key: string;
    mod: string;
    fileName: string;
    load(): Promise<FlybyChoice | null>;
}

/** The levels of one game, or all those the server gives everyone. */
export interface FlybyGame {
    id: string;
    levels: FlybySource[];
}

const OFFICIAL_MODS = new Set(OFFICIAL_GAMES.map((game) => game.mod));

function caption(mod: string, fileName: string): string {
    const game = findOfficialGame(mod);
    const title = LEVEL_TITLES[mod]?.[fileName] ?? (fileName.startsWith('title') ? 'Title' : fileName.replace(/\.[^.]+$/, ''));
    return game === undefined ? title : `${title} · ${game.title}`;
}

function shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j]!, items[i]!];
    }
    return items;
}

async function libraryGames(): Promise<FlybyGame[]> {
    // Never a level, or music, from a game stored damaged.
    await findDamagedGameData();
    const records = (await listGameData()).filter(
        (record) => record.status === 'ready' && record.layout === 'game' && OFFICIAL_MODS.has(record.mod),
    );
    const games: FlybyGame[] = [];
    for (const { id, mod } of records) {
        const files = await listGameDataPaths(id);
        const theme = libraryTheme(id, mod, files);
        const levels: FlybySource[] = [];
        for (const path of files) {
            const fileName = path.slice(path.lastIndexOf('/') + 1);
            if (!path.includes('/levels/') || !isScenic(fileName)) continue;
            levels.push({
                key: `${mod}/${fileName}`,
                mod,
                fileName,
                async load() {
                    const blob = await getGameDataFile(id, path);
                    if (blob === undefined) return null;
                    return { bytes: new Uint8Array(await blob.arrayBuffer()), fileName, mod, caption: caption(mod, fileName), theme };
                },
            });
        }
        if (levels.length > 0) games.push({ id: mod, levels });
    }
    return games;
}

async function serverLevels(): Promise<FlybySource[]> {
    // The service worker keeps the manifest and its levels for offline use.
    const response = await fetch('/flyby/manifest.json');
    if (!response.ok) return [];
    const manifest = (await response.json()) as FlybyManifest;
    return manifest.levels.map((level: FlybyLevel) => ({
        key: `${level.mod}/${level.file}`,
        mod: level.mod,
        fileName: level.file,
        async load() {
            const file = await fetch(level.url);
            if (!file.ok) return null;
            return {
                bytes: new Uint8Array(await file.arrayBuffer()),
                fileName: level.file,
                mod: level.mod,
                caption: `${level.name} · ${findOfficialGame(level.mod)?.title ?? ''}`.replace(/ · $/, ''),
                theme: level.music === undefined ? null : serverTheme(level.mod, level.music),
            };
        },
    }));
}

/** The games to choose from, in any order. */
export async function flybyGames(): Promise<FlybyGame[]> {
    const games = await libraryGames().catch(() => []);
    if (games.length > 0) return shuffle(games);
    const levels = await serverLevels().catch(() => []);
    return levels.length > 0 ? [{ id: 'server', levels }] : [];
}
