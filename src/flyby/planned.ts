// The flights through the official games' levels: laid by hand, from a few
// points chosen in each level (scripts/flights) by scripts/lay-flybys.mjs,
// and watched. A level whose file differs from the one they were laid
// through (another release, a patched file) is planned on the spot instead.
//
// Each game's routes are a separate file, loaded only when one of its
// levels flies by; the service worker keeps them like the rest of the app.

import type { RouteData } from './prepare';
import { loadFlight, type StoredGame } from './stored';

const files = import.meta.glob<StoredGame>('./planned/*.json', { import: 'default' });

/** How many flights a level of an official game has: 0 when nothing in it is worth showing, null when none were ever laid through it. */
export async function plannedCount(mod: string, fileName: string): Promise<number | null> {
    const load = files[`./planned/${mod}.json`];
    return load === undefined ? null : ((await load()).levels[fileName.toLowerCase()]?.routes.length ?? null);
}

/**
 * The routes planned for a level of an official game: none when nothing in
 * it is worth showing, null when this very file was never planned for.
 */
export async function plannedRoutes(mod: string, fileName: string, size: number): Promise<RouteData[] | null> {
    const load = files[`./planned/${mod}.json`];
    if (load === undefined) return null;
    const level = (await load()).levels[fileName.toLowerCase()];
    if (level === undefined || level.size !== size) return null;
    return level.routes.map(loadFlight);
}
