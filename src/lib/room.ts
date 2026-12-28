// Room on the device: keeping what the app has there, and making some for a
// save, out of what the app can download again. The games stay: the player put
// them there.

import { dbOf, getDb, getTenDb } from './db';
import { discardPartial, partsInUse } from './download';
import { isChromium, isStorageHurt } from './mend';
import { giveUpReserve } from './reserve';

/** Asks the browser not to clear the site's storage by itself when the device runs full. */
export async function askToKeepStorage(): Promise<void> {
    try {
        await navigator.storage?.persist?.();
    } catch {
        // The browser keeps the files anyway; it only may clear them under pressure.
    }
}

/**
 * Asks once more as a game starts, for Chrome says yes only to a site the
 * player uses, which it is not yet when the first game comes in. It asks
 * nobody; Firefox asks the player, who has answered by then.
 */
export async function askToKeepStorageAgain(): Promise<void> {
    if (isChromium()) await askToKeepStorage();
}

/**
 * Drops something nobody is using that can be downloaded again: engine builds
 * other than the one playing, whose files' addresses begin with one of these,
 * then downloads that stopped halfway, which then start over, then the reserve. The build playing stays, whole or in the parts
 * it came in: the browser frees a file only once nothing holds it, so dropping
 * it would help no save before the game ends. False once nothing is left.
 */
export async function makeRoom(playing: readonly string[]): Promise<boolean> {
    // No database opens before there is room, not even to delete from.
    if (isStorageHurt()) return giveUpReserve();
    const libraries = await Promise.all([getDb(), getTenDb()]);
    const inPlay = (url: string) => playing.some((address) => url.startsWith(address));
    const builds = (await Promise.all(libraries.map((library) => library.getAllKeys('stored')))).flat().filter((key) => !inPlay(key));
    const inUse = await partsInUse();
    const partials = builds.length > 0 ? [] : (await Promise.all(libraries.map((library) => library.getAll('partials')))).flat();
    const halves = partials.filter(({ key, url }) => !inPlay(url) && !inUse.has(key)).map(({ key }) => key);
    for (const key of builds) await (await dbOf(key)).delete('stored', key);
    for (const key of halves) await discardPartial(key);
    const dropped = [...builds, ...halves];
    if (dropped.length > 0) console.info('[storage] making room for a save, dropped:', dropped.join(', '));
    return dropped.length > 0 || (await giveUpReserve());
}
