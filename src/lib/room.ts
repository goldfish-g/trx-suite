// Room on the device: keeping what the app has there, and making some for a
// save, out of what the app can download again. The games stay: the player put
// them there.

import { getDb } from './db';
import { discardPartial } from './download';
import { isChromium } from './mend';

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
 * Drops what the player misses least: the engine builds not playing, then
 * downloads that stopped halfway, which then start over, and last the build
 * playing (its files were read when the game started). That one only with a
 * connection, for without it no game would start. False once nothing is left.
 */
export async function makeRoom(engineVersion: string): Promise<boolean> {
    const db = await getDb();
    const stored = await db.getAllKeys('stored');
    const playing = new URL(`/engines/${engineVersion}/`, location.href).href;
    const forget = async (keys: string[]) => {
        console.info('[storage] making room for a save, dropped:', keys.join(', '));
        for (const key of keys) await db.delete('stored', key);
        return true;
    };

    const others = stored.filter((key) => !key.startsWith(playing));
    if (others.length > 0) return forget(others);
    const partials = await db.getAllKeys('partials');
    if (partials.length > 0) {
        console.info('[storage] making room for a save, dropped:', partials.join(', '));
        for (const key of partials) await discardPartial(key);
        return true;
    }
    return stored.length > 0 && navigator.onLine ? forget(stored) : false;
}
