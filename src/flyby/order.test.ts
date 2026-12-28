import { describe, expect, it } from 'vitest';
import { seeded } from './prepare';
import { addToRow, markShown, nextFlight, nextGame, type Flight, type Row, type Shown } from './order';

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

    it.each([2, 3, 4])('shows all %i flights of an only level before one comes again, and none twice in a row', (count) => {
        for (let seed = 0; seed < 50; seed++) {
            const names = watch(game('tr3', count), count * 5, seed).flights.map((flight) => flight.index);
            for (let round = 0; round < 5; round++) expect(new Set(names.slice(round * count, (round + 1) * count)).size).toBe(count);
            names.slice(1).forEach((name, i) => expect(name).not.toBe(names[i]));
        }
    });

    it('shows the only flight there is again', () => {
        expect(watch(game('tr3', 1), 3, 1).flights.map((flight) => flight.index)).toEqual([0, 0, 0]);
    });

    it('has nothing to show of a game without flights', () => {
        expect(nextFlight([], NOTHING)).toBeNull();
    });
});

describe('the game of the next flight', () => {
    // The levels of the four games with their expansions.
    const games = Object.entries({ tr1: 19, tr2: 21, tr3: 24, tr4: 22 }).map(([id, count]) => ({ id, levels: Array.from({ length: count }) }));

    /** How often the game after a row of this many flights is the same. */
    const stays = (flights: number): number => {
        const random = seeded(flights);
        const times = 4000;
        return Array.from({ length: times }, () => nextGame(games, { game: 'tr2', flights }, random)!.id).filter((id) => id === 'tr2').length / times;
    };

    it('is any at the start of a visit', () => {
        const random = seeded(1);
        const firsts = Array.from({ length: 200 }, () => nextGame(games, null, random)!.id);
        for (const { id } of games) expect(firsts.filter((first) => first === id).length).toBeGreaterThan(20);
    });

    it('is mostly the same at first, and any after a long row', () => {
        const chances = [1, 2, 3, 4, 8].map(stays);
        expect(chances[0]).toBeGreaterThan(0.93);
        chances.slice(1, 4).forEach((chance, i) => expect(chance).toBeLessThan(chances[i]!));
        for (const chance of chances.slice(-2)) expect(chance).toBeCloseTo(21 / 86, 1);
    });

    it('leaves the music time to play', () => {
        const random = seeded(7);
        const rows: number[] = [];
        let row: Row | null = null;
        for (let i = 0; i < 20000; i++) {
            const next: Row = addToRow(row, nextGame(games, row, random)!.id);
            if (row !== null && next.game !== row.game) rows.push(row.flights);
            row = next;
        }
        expect(rows.reduce((sum, flights) => sum + flights, 0) / rows.length).toBeGreaterThan(3);
        expect(rows.filter((flights) => flights >= 2).length / rows.length).toBeGreaterThan(0.9);
    });

    it('is another one when the last is gone, and none without any', () => {
        expect(nextGame(games.slice(1, 2), { game: 'tr1', flights: 1 })!.id).toBe('tr2');
        expect(nextGame([], null)).toBeNull();
    });
});
