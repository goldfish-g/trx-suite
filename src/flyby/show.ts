// The show behind the menu: one flight after another, each through another
// level, mostly of the same game, so that its music plays on. The next level
// is read while the last seconds of a flight still run, and takes its place in
// the dark between the two. If it is from another game, the music fades out
// with the picture, and the other game's starts with the next one.

import { loadTheme, nextTheme, showTheme, type MenuTheme } from '../audio';
import type { Stage } from '../stage/Stage';
import { FlybyLayer } from './FlybyLayer';
import { loadPreparedLevel } from './load';
import { addToRow, markShown, nextFlight, nextGame, type Flight, type Row, type Shown } from './order';
import { flybyGames, type FlybyChoice, type FlybyGame } from './pick';
import { plannedCount, plannedRoutes } from './planned';
import type { PreparedLevel } from './prepare';
import { levelWeather } from './weather';

const SHOWN_KEY = 'trx-suite:flybys-shown';
/** Levels of a game tried before it is given up. */
const TRIES = 8;
/**
 * The level of players without own games, which has a few flights for them. In
 * a whole game they count as one, so that it comes no more often than others.
 */
const MANOR = 'tr3/house.tr2';
/** The music of a game goes out with its last picture. */
const MUSIC_FADE_SECONDS = 2.8;

/** What was shown on this page, for browsers that store nothing. */
let shownHere: Shown = { flights: [], last: null };
/** How long the menu has been with one game. A new visit begins with any. */
let row: Row | null = null;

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
        return count === null || (key.toLowerCase() === MANOR && game.levels.length > 1) ? [{ level: key, index: null }] : Array.from({ length: count }, (_, index) => ({ level: key, index }));
    });
}

/** Any of a level's flights; the first where they are only planned when it is read. */
async function anyOf(game: FlybyGame, key: string): Promise<number> {
    const { mod, fileName } = game.levels.find((level) => level.key === key)!;
    const count = await plannedCount(mod, fileName).catch(() => null);
    return Math.floor(Math.random() * (count ?? 1));
}

export interface ShowOptions {
    stage: () => Pick<Stage, 'setBackground' | 'loading'> | null;
    reducedMotion: boolean;
    /** A level begins to fly by. */
    onLevel: (choice: FlybyChoice) => void;
}

/** A flight that is ready to be shown. */
interface Next {
    theme: MenuTheme | null;
    begin: () => void;
}

export class FlybyShow {
    private stopped = false;
    private layer: FlybyLayer | null = null;
    /** The level on screen, and its theme. */
    private level: string | null = null;
    private theme: MenuTheme | null = null;

    private readonly options: ShowOptions;

    constructor(options: ShowOptions) {
        this.options = options;
    }

    /** Begins with the first flight, or goes on to another if one is showing. */
    async start(): Promise<void> {
        const next = await this.prepare();
        if (!this.stopped) next?.begin();
    }

    /** What is on screen goes on flying, through its own level. */
    stop(): void {
        this.stopped = true;
    }

    /** Gets the next flight ready. Null if there is none to show. */
    private async prepare(): Promise<Next | null> {
        // Asked again each time: games come and go while the menu is open.
        let games = await flybyGames();
        while (!this.stopped) {
            const game = nextGame(games, row);
            if (game === null) return null;
            const next = await this.prepareOf(game);
            if (next !== null) return next;
            games = games.filter((other) => other !== game);
        }
        return null;
    }

    private async prepareOf(game: FlybyGame): Promise<Next | null> {
        const all = await flightsOf(game);
        const failed = new Set<string>();
        while (failed.size < TRIES && !this.stopped) {
            const flight = nextFlight(all.filter(({ level }) => !failed.has(level)), recall());
            if (flight === null) return null;
            const index = flight.index ?? (await anyOf(game, flight.level));
            const next = (theme: MenuTheme | null, fly: () => void): Next => ({
                theme,
                begin: () => {
                    fly();
                    row = addToRow(row, game.id);
                    remember(markShown(all, recall(), flight));
                },
            });
            const { layer } = this;
            if (layer !== null && flight.level === this.level) return next(this.theme, () => layer.fly(index));
            try {
                this.setLoading(true);
                const ready = await this.read(game, flight.level).finally(() => this.setLoading(false));
                if (ready !== null) return next(ready.choice.theme, () => this.show(flight.level, ready.choice, ready.prepared, index));
            } catch (error) {
                console.warn(`[flyby] ${flight.level} could not be shown:`, error);
            }
            failed.add(flight.level);
        }
        return null;
    }

    private setLoading(loading: boolean): void {
        const stage = this.options.stage();
        if (stage !== null) stage.loading = loading;
    }

    private async read(game: FlybyGame, key: string): Promise<{ choice: FlybyChoice; prepared: PreparedLevel } | null> {
        const choice = await game.levels.find((level) => level.key === key)!.load();
        if (choice === null || this.stopped) return null;
        // The flights laid through this very file, when it is one of the official games' own.
        const planned = await plannedRoutes(choice.mod, choice.fileName, choice.bytes.length).catch(() => null);
        if (this.stopped || planned?.length === 0) return null;
        // At the start of a show the music of another game fades out while the level loads,
        // later as the flight before comes to its end.
        if (this.layer === null) nextTheme(choice.theme);
        else loadTheme(choice.theme);
        const prepared = await loadPreparedLevel(choice.bytes, choice.fileName, undefined, planned);
        return prepared.routes.length === 0 ? null : { choice, prepared };
    }

    private show(level: string, choice: FlybyChoice, prepared: PreparedLevel, route: number): void {
        const stage = this.options.stage();
        if (stage === null) return;
        let next: Promise<Next | null> = Promise.resolve(null);
        // Nothing else to show, and the music plays on.
        const fadeMusic = (coming: Next | null) => {
            if (coming !== null && !this.stopped) nextTheme(coming.theme, MUSIC_FADE_SECONDS);
        };
        // The old level goes first: a phone may not have room for both.
        stage.setBackground(null);
        const layer = new FlybyLayer(prepared, {
            reducedMotion: this.options.reducedMotion,
            weather: levelWeather(choice.mod, choice.fileName),
            route: route % prepared.routes.length,
            onEnding: () => {
                next = this.stopped ? Promise.resolve(null) : this.prepare().catch(() => null);
            },
            onLeaving: () => void next.then(fadeMusic),
            onEnd: () => {
                void next.then((coming) => {
                    if (coming !== null && !this.stopped) coming.begin();
                    // Nothing else to show: this level's flights once more.
                    else layer.flyOn();
                });
            },
        });
        this.layer = layer;
        this.level = level;
        this.theme = choice.theme;
        stage.setBackground(layer);
        this.options.onLevel(choice);
        showTheme(choice.theme);
    }
}
