// The light of things that stand in a level's rooms: pillars, plants, crates,
// doors. Their corners carry light of their own, painted in when the thing was
// made, and each one placed in a level has a light besides, which fits it to
// where it stands. The games put the two together.

import type { Shade } from '../../../shared/level/types.ts';

/** The second light of TR2's things, as steps of 512 like the corners of its rooms count them; 16 changes nothing. */
export function lightSwing(dims: number): number {
    return Math.max(0, Math.min(31, 16 + Math.round(dims / 512)));
}

/**
 * How a corner looks, from its own darkness in the file (0 to 8191) and the
 * light of the thing it belongs to, or null for a thing without one.
 *
 * TR1 and TR2 add up darkness, so a light of 1 leaves the corners as they
 * are. TR3 and TR4 tint the corners with the thing's colour; TR4 shows
 * everything twice as bright, and the reader has doubled its colours already.
 */
export function cornerLight(darkness: number, thing: Shade | null, engine: number): Shade {
    if (engine === 3) {
        // The program takes no light at all for a full one, so the very darkest corners are bright.
        const part = (((0x1fff - darkness) >> 5) || 255) / 255;
        return thing === null ? [part, part, part] : [thing[0] * part, thing[1] * part, thing[2] * part];
    }
    const own = (8192 - darkness) / 4096;
    if (engine === 4) return thing === null ? [own, own, own] : [(thing[0] * own) / 2, (thing[1] * own) / 2, (thing[2] * own) / 2];
    const sum = Math.max(0, Math.min(2, own + (thing === null ? 0 : thing[0] - 1)));
    return [sum, sum, sum];
}
