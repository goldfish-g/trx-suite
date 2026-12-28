// Which of a level's objects the background shows.

import type { Item, Level, MoveableDef } from '../../../shared/level/types.ts';

const LARA = 0;
/** The dome each game draws around the camera instead of in the level. */
export const SKYBOX: Record<number, number> = { 1: 184, 2: 254, 3: 355, 4: 459 };
/** Items of TR1 to TR3 with this flag wait unseen until the game calls them. */
const UNSEEN = 0x0100;

function kinds(...runs: (number | readonly [number, number])[]): ReadonlySet<number> {
    return new Set(runs.flatMap((run) => (typeof run === 'number' ? [run] : Array.from({ length: run[1] - run[0] + 1 }, (_, i) => run[0] + i))));
}

/**
 * Everything alive, by the kinds of object of each game: enemies, and also
 * the animals and people that do Lara no harm. In the background nothing
 * runs, so they would stand there like stuffed ones.
 *
 * These stay, because a player sees a part of the place in them: the
 * centaurs of stone (TR1: 161), Qualopec's mummy, which only falls over
 * (24), the jade warriors before they wake (TR2: 41 to 44), the statues of
 * Shiva (TR3: 70) and Horus (TR4: 345), and the dead: carcasses, skeletons
 * and the fallen that TR3 and TR4 keep among their animated decoration.
 */
const ALIVE: Record<number, ReadonlySet<number>> = {
    // The other Lara; wolf to centaur; mutants, Larson, Pierre, Natla and her men; actors; Winston.
    1: kinds(6, [7, 23], [25, 34], [77, 80], 191),
    // Dogs, Bartoli's men, mice, the dragon; sharks to tigers and Bartoli; yeti to monks; actors; the T-Rex; a dying monk; Winston, bear, wolf, monk.
    2: kinds([15, 23], [25, 40], [45, 54], [123, 132], 214, 256, 260, [265, 267]),
    // Tribesmen to vultures; a dying mutant; crocodiles to mercenaries; workers to the police, their robots and the prisoners; cobras, monkeys, Tony; actors; dinosaurs; fish; Winston; dolphins.
    3: kinds([20, 23], [25, 29], [31, 37], [39, 46], [49, 65], 69, [71, 73], [148, 157], 287, 288, 338, 339, 360, 361, 429),
    // The jeep that hunts Lara, skeletons that walk, everybody from the guide to the demigods, beetles, wraiths, bats to scorpions, locusts; sentry guns.
    4: kinds([34, 107], 162),
};

/** Everything Lara can pick up, with what each game calls a save crystal. TR1 and TR2 draw most of it as flat pictures, which the background leaves out anyway. */
const PICKUPS: Record<number, ReadonlySet<number>> = {
    1: kinds(83, [84, 94], [110, 113], 126, [129, 132], [141, 144], 187, 193, [241, 246], 248, 249, [251, 256]),
    2: kinds([135, 152], [174, 177], [190, 196], 205, 206, 263, 269, 282, 283, 288, 289, 293, 294, 299, 300),
    3: kinds([160, 180], [205, 208], [221, 227], 236, 237, [240, 243], 364, 381, 382, 386, 387, 391, 392),
    // Puzzle pieces, keys, notes and tools, with the torch and the beetle; waterskins; weapons and what goes with them.
    4: kinds([175, 257], [296, 305], [349, 359], [361, 364], [366, 373]),
};

/**
 * TR3 and TR4 have kinds that each level fills with a decoration of its own.
 * Nearly all of it belongs to the place, but these are alive, or fly and
 * would hang in the air: the fish of an aquarium; the helicopters over the
 * castle and above the tunnel; fish, a lizard, a rat, a wounded soldier.
 */
const FILLED_BY_THE_LEVEL: Record<string, ReadonlySet<number>> = {
    'office.tr2': kinds([350, 353]),
    'scotland.tr2': kinds(352),
    'willsden.tr2': kinds(352),
    'chunnel.tr2': kinds(351),
    'alexhub2.tr4': kinds(453),
    'ang_race.tr4': kinds(449),
    'bikebit.tr4': kinds(435),
    'joby3a.tr4': kinds(443),
};

/** TR2's jade warriors are placed as the men they turn into, and look like these statues until they do. */
const STATUES: Record<number, Record<number, number>> = { 2: { 41: 42, 43: 44 } };

/** Whether an object is one of those that are alive or lie there to be picked up. */
export function isLeftOut(engine: number, objectId: number, fileName = ''): boolean {
    return ALIVE[engine]!.has(objectId) || PICKUPS[engine]!.has(objectId) || (FILLED_BY_THE_LEVEL[fileName]?.has(objectId) ?? false);
}

/** What to draw for an item, or null for nothing. */
export function shownObject(level: Level, item: Item): MoveableDef | null {
    if (item.objectId === LARA || item.objectId === SKYBOX[level.engine]) return null;
    if (level.engine !== 4 && item.flags & UNSEEN) return null;
    if (isLeftOut(level.engine, item.objectId, level.fileName)) return null;
    const statue = STATUES[level.engine]?.[item.objectId];
    const def = (statue === undefined ? undefined : level.moveables.get(statue)) ?? level.moveables.get(item.objectId);
    return def === undefined || def.meshCount === 0 ? null : def;
}
