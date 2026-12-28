// Which flight comes next. Flights of the same game mostly follow each other,
// so that its music has time to play. Every flight of a game is shown once
// before any comes again, two through the same level never follow each other if
// the game has others, nor does one flight if there is another, and the order
// is a new one each time. What has been shown is remembered from visit to visit.

/** One flight through a level of a game. */
export interface Flight {
    /** The level it flies through: "tr1/level2.phd". */
    level: string;
    /** Which of the level's flights, or null for any: they count as one, or are only planned when the level is read. */
    index: number | null;
}

/** What has been shown, as it is remembered. */
export interface Shown {
    /** The flights shown since their game began again. */
    flights: string[];
    /** The level shown last. */
    last: string | null;
}

const flightKey = ({ level, index }: Flight): string => (index === null ? level : `${level}#${index}`);

/** The next flight out of all those of a game, or null if it has none. */
export function nextFlight(all: readonly Flight[], shown: Shown, random: () => number = Math.random): Flight | null {
    const seen = new Set(shown.flights);
    const left = all.filter((flight) => !seen.has(flightKey(flight)));
    // All shown: they start again, in another order.
    const pool = left.length > 0 ? left : [...all];
    const levels = new Map<string, Flight[]>();
    for (const flight of pool) levels.set(flight.level, [...(levels.get(flight.level) ?? []), flight]);
    if (levels.size === 0) return null;

    // A level with many flights left has to come often enough, or its last
    // ones would have to follow each other: after a flight through `level`,
    // the others must be enough to go between.
    const leavesRoom = (level: string): boolean => {
        const total = pool.length - 1;
        return [...levels].every(([other, flights]) => {
            const count = flights.length - (other === level ? 1 : 0);
            return count <= total - count + (other === level ? 0 : 1);
        });
    };
    const names = [...levels.keys()];
    const others = names.filter((level) => level !== shown.last);
    const good = others.filter(leavesRoom);
    const choices = good.length > 0 ? good : others.length > 0 ? others : names;
    const pick = <T>(from: readonly T[]): T => from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
    // By flight, not by level, so that a level with more of them comes no later than the rest.
    const open = pool.filter((flight) => choices.includes(flight.level));
    // The only level of a game begins again, too, and not with the flight just shown.
    const fresh = open.filter((flight) => flightKey(flight) !== shown.flights.at(-1));
    return pick(fresh.length > 0 ? fresh : open);
}

/** What has been shown once this flight is, too. One that comes again begins its game anew. */
export function markShown(all: readonly Flight[], shown: Shown, flight: Flight): Shown {
    const key = flightKey(flight);
    const game = new Set(all.map(flightKey));
    const kept = shown.flights.includes(key) ? shown.flights.filter((other) => !game.has(other)) : shown.flights;
    return { flights: [...kept, key], last: flight.level };
}

/** How many flights of one game have followed each other. */
export interface Row {
    game: string;
    flights: number;
}

/** After this many flights of one game, the next one may be of any. */
const LONGEST_ROW = 4;

/**
 * The game the next flight is from: any at first. Then most likely the same,
 * so that its music has time to play, and less and less so the longer its
 * row, until all games are open again.
 */
export function nextGame<T extends { id: string; levels: readonly unknown[] }>(games: readonly T[], row: Row | null, random: () => number = Math.random): T | null {
    const same = games.find(({ id }) => id === row?.game);
    if (same !== undefined && random() < 1 - (row!.flights / LONGEST_ROW) ** 2) return same;
    // By level, not by game: a small one comes less often than a large one.
    let at = random() * games.reduce((sum, { levels }) => sum + levels.length, 0);
    return games.find(({ levels }) => (at -= levels.length) < 0) ?? games.at(-1) ?? null;
}

/** The row once a flight of this game has followed. */
export function addToRow(row: Row | null, game: string): Row {
    return { game, flights: row?.game === game ? row.flights + 1 : 1 };
}
