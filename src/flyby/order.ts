// Which flight comes next. Every flight of a game is shown once before any
// comes again, two through the same level never follow each other if the game
// has others, and the order is a new one each time. What has been shown is
// remembered from visit to visit.

/** One flight through a level of a game. */
export interface Flight {
    /** The level it flies through: "tr1/level2.phd". */
    level: string;
    /** Which of the level's flights, or null for a level whose flights are only planned when it is read. */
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
    return pick(pool.filter((flight) => choices.includes(flight.level)));
}

/** What has been shown once this flight is, too. One that comes again begins its game anew. */
export function markShown(all: readonly Flight[], shown: Shown, flight: Flight): Shown {
    const key = flightKey(flight);
    const game = new Set(all.map(flightKey));
    const kept = shown.flights.includes(key) ? shown.flights.filter((other) => !game.has(other)) : shown.flights;
    return { flights: [...kept, key], last: flight.level };
}
