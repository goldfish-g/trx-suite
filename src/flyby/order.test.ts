import { describe, expect, it } from 'vitest';
import { seeded } from './prepare';
import { markShown, nextFlight, type Flight, type Shown } from './order';

/** A game with this many flights through each of its levels. */
const game = (mod: string, ...counts: number[]): Flight[] => counts.flatMap((count, level) => Array.from({ length: count }, (_, index) => ({ level: `${mod}/level${level}`, index })));

const NOTHING: Shown = { flights: [], last: null };
const key = ({ level, index }: Flight) => `${level}#${index}`;

function watch(all: Flight[], times: number, seed: number, shown = NOTHING): { flights: Flight[]; shown: Shown } {
    const random = seeded(seed);
    const flights: Flight[] = [];
    for (let i = 0; i < times; i++) {
        const flight = nextFlight(all, shown, random)!;
        flights.push(flight);
        shown = markShown(all, shown, flight);
    }
    return { flights, shown };
}

describe('the order of the flights', () => {
    const tr1 = game('tr1', 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 2);
    const tr4 = game('tr4', 1, 3, 1, 3, 3, 2, 2, 1, 1, 1);

    it.each([['one game', tr1], ['a game with many flights through few levels', tr4], ['a small one', game('tr1-ub', 2, 1, 2, 2)]])('shows every flight of %s before one comes again', (_, all) => {
        for (let seed = 0; seed < 50; seed++) {
            const { flights } = watch(all, all.length * 3, seed);
            for (let round = 0; round < 3; round++) {
                const part = flights.slice(round * all.length, (round + 1) * all.length);
                expect(new Set(part.map(key)).size).toBe(all.length);
            }
        }
    });

    it('never flies through the same level twice in a row, not even as a game begins again', () => {
        for (const all of [tr1, tr4, game('tr1-ub', 2, 1, 2, 2)]) {
            for (let seed = 0; seed < 50; seed++) {
                const { flights } = watch(all, all.length * 3, seed);
                flights.slice(1).forEach((flight, i) => expect(flight.level).not.toBe(flights[i]!.level));
            }
        }
    });

    it('begins with another flight each time', () => {
        const first = Array.from({ length: 60 }, (_, seed) => key(watch(tr1, 1, seed).flights[0]!));
        expect(new Set(first).size).toBeGreaterThan(10);
    });

    it('goes on where the last visit ended', () => {
        const { flights, shown } = watch(tr1, 5, 1);
        const later = watch(tr1, tr1.length - 5, 2, shown).flights;
        expect(new Set([...flights, ...later].map(key)).size).toBe(tr1.length);
    });

    it('keeps what was shown of the other games', () => {
        const { shown } = watch(tr1, 3, 1);
        const after = watch(tr4, tr4.length + 1, 1, shown).shown;
        expect(after.flights.filter((flight) => flight.startsWith('tr1/'))).toHaveLength(3);
        expect(after.flights.filter((flight) => flight.startsWith('tr4/'))).toHaveLength(1);
    });

    it('takes turns where there is only one level', () => {
        const names = watch(game('tr2', 2), 6, 3).flights.map((flight) => flight.index);
        expect(names[0]).not.toBe(names[1]);
        expect(names[2]).not.toBe(names[3]);
    });

    it('has nothing to show of a game without flights', () => {
        expect(nextFlight([], NOTHING)).toBeNull();
    });
});
