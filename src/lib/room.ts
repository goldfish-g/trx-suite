// Room on the device: keeping what the app has there, and making some for a
// save, out of what the app can download again. The games stay: the player put
// them there.

import { getDb } from './db';
import { discardPartial } from './download';
import { isChromium, storageMended } from './mend';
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
 * other than the one playing, then downloads that stopped halfway, which then
 * start over, then the reserve. The build playing stays: the browser frees a file only once
 * nothing holds it, so dropping it would help no save before the game ends.
 * False once nothing is left.
 */
export async function makeRoom(engineVersion: string): Promise<boolean> {
    // The library waits for room itself; whoever asks for some cannot.
    await storageMended();
    const db = await getDb();
    const playing = new URL(`/engines/${engineVersion}/`, location.href).href;
    const builds = (await db.getAllKeys('stored')).filter((key) => !key.startsWith(playing));
    const halves = builds.length > 0 ? [] : await db.getAllKeys('partials');
    for (const key of builds) await db.delete('stored', key);
    for (const key of halves) await discardPartial(key);
    const dropped = [...builds, ...halves];
    if (dropped.length > 0) console.info('[storage] making room for a save, dropped:', dropped.join(', '));
    return dropped.length > 0 || (await giveUpReserve());
}
