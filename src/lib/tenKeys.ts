// Which of the two libraries (db.ts) something is kept in, told by its key.

/** What the id of a TombEngine game, and of a profile that plays one, starts with. */
export const TEN_ID = 'ten-';

/** The address of a file of TombEngine's builds, or a key made from it. */
const TEN_ENGINE = /^(?:cache:)?https?:\/\/[^/]+\/ten-engines\//;

/** Whether a key, a game's or profile's id or one made from it, or an engine file's address, belongs to TombEngine's library. */
export function isTenKey(key: string): boolean {
    return key.slice(key.indexOf(':') + 1).startsWith(TEN_ID) || TEN_ENGINE.test(key);
}
