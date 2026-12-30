// How the custom levels screen words what TRCustoms says about a level.

import type { CustomLevelSummary } from '../../shared/api.ts';
import { findOfficialGame } from '../../shared/games.ts';
import type { AnyGame } from '../../shared/kinds.ts';
import type { GameDataRecord } from '../gamedata/types';
import { ENGINE_NAMES, findGame, type EngineNumber, type Game } from '../games/catalog';
import { hasSaves, type ProfileRecord } from '../profiles/types';

/** The tabs of the custom levels screen: a Tomb Raider, or TombEngine, whose games belong to none. */
export type LevelTab = EngineNumber | 'ten';

export function tabOf(level: AnyGame): LevelTab {
    return level.engineKind === 'ten' ? 'ten' : level.engine;
}

/** Whether to speak of a level's saves: some of TombEngine's games never make any, so theirs count once there are. */
export function keepsSaves(record: GameDataRecord, profiles: readonly ProfileRecord[]): boolean {
    return record.engineKind !== 'ten' || profiles.some((profile) => profile.gamedataId === record.id && hasSaves(profile));
}

/** The short name of a tab: TR1, or TEN. */
export function tabName(tab: LevelTab): string {
    return tab === 'ten' ? 'TEN' : ENGINE_NAMES[tab];
}

/** "Long (3+ hours)" reads "3+ hours"; a length without hours keeps its name. */
export function lengthLabel(duration: string | null): string | null {
    if (duration === null) return null;
    const hours = /\(([^)]+)\)/.exec(duration)?.[1];
    return hours?.replace(/^</, 'Under ') ?? duration;
}

/** How a rating class is coloured: glowing for the best, red below the middle. */
export function ratingTone(position: number): 'best' | 'good' | 'mixed' | 'bad' {
    if (position >= 4) return 'best';
    if (position > 0) return 'good';
    if (position === 0) return 'mixed';
    return 'bad';
}

export function gameTitle(engine: LevelTab): string {
    if (engine === 'ten') return 'TombEngine';
    return findGame(`tr${engine}`)?.title ?? `TR${engine}`;
}

/**
 * What a lone level file takes from the original game it was made for when it
 * plays through the engine's own trN-level: music always, and the sounds of
 * Tomb Raider II and III, whose levels keep theirs in the game's main.sfx.
 * Converted levels fetch what they use of the original from the server.
 */
export function loneLevelNotice(engine: EngineNumber): string {
    const [what, it] = engine === 2 || engine === 3 ? ['sounds and music', 'them'] : ['music', 'it'];
    return `A lone level file takes its ${what} from ${gameTitle(engine)}, which isn’t in your library. Add that game to hear ${it}.`;
}

/** Where an original game picked as a custom level belongs. The menu has no place for the demo. */
export function originalGameNotice(game: Game, inLibrary: boolean): string {
    const what = 'This is the original game, not a custom level.';
    if (findOfficialGame(game.mod) === undefined) return what;
    if (inLibrary) return `${what} You have it already, in the main menu.`;
    return `${what} Add it from the main menu: open ${game.title} and choose “Use your own copy”.`;
}

export function authorsLine(level: Pick<CustomLevelSummary, 'authors'>): string | null {
    const { authors } = level;
    if (authors.length === 0) return null;
    if (authors.length <= 2) return `by ${authors.join(' and ')}`;
    return `by ${authors[0]} and ${authors.length - 1} others`;
}


/**
 * For buttons only a mouse or a finger uses, such as tabs: pressing one
 * leaves the focus where it was, so a gamepad picks up from the levels.
 */
export function keepFocus(event: { preventDefault(): void }): void {
    event.preventDefault();
}

/**
 * A level's name from its archive's: TRCustoms names downloads
 * <id>-<Name>-[V<n>-]<authors>.zip, with the name in CamelCase, so
 * 4332-CrusadersDuty-V4-Shadoofus.zip is "Crusaders Duty". Other names
 * lose only their extension.
 */
export function levelNameFromArchive(fileName: string): string {
    const base = fileName.replace(/\.(zip|rar|tar|tar\.gz|tgz)$/i, '');
    const name = /^\d+-(.+?)(?:-V\d+)?-[^-]+$/.exec(base)?.[1];
    if (name === undefined) return base;
    return name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
}
