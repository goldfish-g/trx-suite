// The part of scripts/lay-flybys.mjs that runs through Vite, so it can use
// the app's own modules: lays one level's flights.

import { parseLevel } from '../../shared/level/parse.ts';
import { listZip, readZipEntry } from '../../server/src/zip.ts';
import { loadFlight, type StoredLevel } from '../../src/flyby/stored';
import { BASE_SPEED, createPlayer } from '../../src/flyby/route/player';
import { layFlight, Space, type Flight } from './lay';

export async function layLevel(zip: string, file: string, flights: Flight[]): Promise<{ stored: StoredLevel; report: string }> {
    const entry = (await listZip(zip)).find((e) => e.path.toLowerCase().endsWith(`/levels/${file}`));
    if (entry === undefined) throw new Error(`not in ${zip}`);
    if (flights.length === 0) return { stored: { size: entry.size, routes: [] }, report: 'nothing to show' };
    const space = new Space(await parseLevel(await readZipEntry(zip, entry), file), file);
    const routes = flights.map((flight) => layFlight(space, flight));
    const report = flights.map(({ name }, i) => `${name} ${createPlayer(loadFlight(routes[i]!), BASE_SPEED).duration.toFixed(0)} s`).join(', ');
    return { stored: { size: entry.size, routes }, report };
}
