// The show behind the menu: one flight after another, each through another
// level of the same game, so that its music plays on. The next level is read
// while the last seconds of a flight still run, and takes its place in the
// dark between the two.

import { nextTheme, showTheme } from '../audio';
import type { Stage } from '../stage/Stage';
import { FlybyLayer } from './FlybyLayer';
import { loadPreparedLevel } from './load';
import { markShown, nextFlight, type Flight, type Shown } from './order';
import { flybyGames, type FlybyChoice, type FlybyGame } from './pick';
import { plannedCount, plannedRoutes } from './planned';
import type { PreparedLevel } from './prepare';
import { levelWeather } from './weather';

const SHOWN_KEY = 'trx-suite:flybys-shown';
/** Levels of a game tried before it is given up. */
const TRIES = 8;

/** What was shown on this page, for browsers that store nothing. */
let shownHere: Shown = { flights: [], last: null };

function recall(): Shown {
    try {
        const { flights, last } = JSON.parse(localStorage.getItem(SHOWN_KEY)!) as Shown;
        if (Array.isArray(flights)) return { flights, last };
    } catch {
        // No storage, or nothing in it yet that can be read.
    }
    return shownHere;
}

function remember(shown: Shown): void {
    shownHere = shown;
    try {
        localStorage.setItem(SHOWN_KEY, JSON.stringify(shown));
    } catch {
        // Fine: the next visit may show the same again.
    }
}

/** All flights of a game; a level that has nothing worth showing has none. */
async function flightsOf(game: FlybyGame): Promise<Flight[]> {
    const counts = await Promise.all(game.levels.map((level) => plannedCount(level.mod, level.fileName).catch(() => null)));
    return game.levels.flatMap(({ key }, i): Flight[] => {
        const count = counts[i]!;
        return count === null ? [{ level: key, index: null }] : Array.from({ length: count }, (_, index) => ({ level: key, index }));
    });
}

export interface ShowOptions {
    stage: () => Pick<Stage, 'setBackground'> | null;
    reducedMotion: boolean;
    /** A level begins to fly by. */
    onLevel: (choice: FlybyChoice) => void;
}

export class FlybyShow {
    private stopped = false;
    private layer: FlybyLayer | null = null;
    /** The level on screen. */
    private level: string | null = null;

    private readonly options: ShowOptions;

    constructor(options: ShowOptions) {
        this.options = options;
    }

    /** Begins with a flight of another game than the last one, if there are several. */
    async start(): Promise<void> {
        const last = recall().last?.split('/')[0];
        const games = await flybyGames();
        const isLast = (game: FlybyGame): boolean => game.levels.some((level) => level.mod === last);
        for (const game of [...games.filter((g) => !isLast(g)), ...games.filter(isLast)]) {
            const begin = await this.prepare(game.id);
            if (this.stopped) return;
            if (begin !== null) return begin();
        }
    }

    /** What is on screen goes on flying, through its own level. */
    stop(): void {
        this.stopped = true;
    }

    /** Gets a game's next flight ready; what comes back begins it. Null if there is none to show. */
    private async prepare(gameId: string): Promise<(() => void) | null> {
        // Asked again each time: games come and go while the menu is open.
        const games = await flybyGames();
        const game = games.find(({ id }) => id === gameId) ?? games[0];
        if (game === undefined) return null;
        const all = await flightsOf(game);
        const failed = new Set<string>();
        while (failed.size < TRIES && !this.stopped) {
            const flight = nextFlight(all.filter(({ level }) => !failed.has(level)), recall());
            if (flight === null) return null;
            const index = flight.index ?? 0;
            const { layer } = this;
            if (layer !== null && flight.level === this.level) {
                return () => {
                    layer.fly(index);
                    remember(markShown(all, recall(), flight));
                };
            }
            try {
                const ready = await this.read(game, flight.level);
                if (ready !== null) {
                    return () => {
                        this.show(game.id, flight.level, ready.choice, ready.prepared, index);
                        remember(markShown(all, recall(), flight));
                    };
                }
            } catch (error) {
                console.warn(`[flyby] ${flight.level} could not be shown:`, error);
            }
            failed.add(flight.level);
        }
        return null;
    }

    private async read(game: FlybyGame, key: string): Promise<{ choice: FlybyChoice; prepared: PreparedLevel } | null> {
        const choice = await game.levels.find((level) => level.key === key)!.load();
        if (choice === null || this.stopped) return null;
        // The flights laid through this very file, when it is one of the official games' own.
        const planned = await plannedRoutes(choice.mod, choice.fileName, choice.bytes.length).catch(() => null);
        if (this.stopped || planned?.length === 0) return null;
        // At the start of a show the music of another game fades out while the level loads.
        // Not before: a level passed over must not stop the music of the one still showing.
        if (this.layer === null) nextTheme(choice.theme);
        const prepared = await loadPreparedLevel(choice.bytes, choice.fileName, undefined, planned);
        return prepared.routes.length === 0 ? null : { choice, prepared };
    }

    private show(gameId: string, level: string, choice: FlybyChoice, prepared: PreparedLevel, route: number): void {
        const stage = this.options.stage();
        if (stage === null) return;
        let next: Promise<(() => void) | null> | null = null;
        // The old level goes first: a phone may not have room for both.
        stage.setBackground(null);
        const layer = new FlybyLayer(prepared, {
            reducedMotion: this.options.reducedMotion,
            weather: levelWeather(choice.mod, choice.fileName),
            route: route % prepared.routes.length,
            onEnding: () => {
                if (!this.stopped) next = this.prepare(gameId);
            },
            onEnd: () => {
                void (next ?? Promise.resolve(null))
                    .catch(() => null)
                    .then((begin) => {
                        next = null;
                        if (begin !== null && !this.stopped) begin();
                        // Nothing else to show: this level's flights once more.
                        else layer.flyOn();
                    });
            },
        });
        this.layer = layer;
        this.level = level;
        stage.setBackground(layer);
        this.options.onLevel(choice);
        showTheme(choice.theme);
    }
}
