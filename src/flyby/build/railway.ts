// The land that runs past the train of TR4's Desert Railroad. The train stands
// still in its level, and the game draws what goes by apart from the rooms:
// the track with sand on either side of it, a row of dunes left and right, and
// now and then a stone or a post, all at one speed. The level's file has the
// pieces, this is the order the original program lays them in. In file units
// from the middle of the track, which runs along x.

/** How many pieces the land has until it starts over, how long each is, and how many of them the dunes show. */
export const LAND_PIECES = 32;
export const LAND_PIECE = 6144;
export const LAND_LENGTH = LAND_PIECES * LAND_PIECE;

/** How far the land goes in a frame for each texel the script slides the textures by. */
export const LAND_SPEED = 32;

/** The track and the sand beside it: strips along the train, a square's length of picture after the other. */
export interface Strip {
    /** Which of the level's sliding textures it shows, how far to the side it starts, and how wide it is. */
    texture: number;
    side: number;
    width: number;
    /** How far down its two edges are. */
    from: number;
    to: number;
}

const LOW = 256;

interface Railway {
    /** Where the middle of the track is. */
    z: number;
    strips: readonly Strip[];
    /** How far from the middle the dunes begin, left and right, and which static each piece of the row is. */
    dunes: readonly (readonly [side: number, order: readonly number[]])[];
    /** Stones and posts beside the track: at which piece, which static, how far to the side. */
    posts: readonly (readonly [piece: number, id: number, side: number])[];
    /** How far down dunes and posts stand. */
    down: number;
}

const RAILWAYS: Record<string, Railway> = {
    'train.tr4': {
        z: 52224,
        strips: [
            { texture: 5, side: -5120, width: 3072, from: LOW, to: LOW },
            { texture: 3, side: -2048, width: 1024, from: LOW, to: 0 },
            { texture: 1, side: -1024, width: 1024, from: 0, to: 0 },
            { texture: 0, side: 0, width: 1024, from: 0, to: 0 },
            { texture: 2, side: 1024, width: 1024, from: 0, to: 0 },
            { texture: 4, side: 2048, width: 1024, from: 0, to: LOW },
            { texture: 5, side: 3072, width: 3072, from: LOW, to: LOW },
        ],
        dunes: [
            [-5056, [37, 36, 36, 36, 39, 38, 38, 38, 38, 37, 36, 39, 38, 38, 37, 39, 38, 38, 38, 38, 38, 38, 37, 36, 36, 36, 39, 38, 38, 37, 36, 39]],
            [6080, [36, 36, 37, 39, 36, 36, 36, 37, 38, 39, 36, 37, 38, 38, 38, 39, 37, 38, 39, 36, 36, 36, 36, 36, 37, 39, 36, 36, 37, 38, 38, 39]],
        ],
        posts: [
            [0, 23, -2048], [4, 22, 4096], [7, 20, -3072], [11, 20, 4096], [17, 20, -3072],
            [21, 20, 4096], [23, 23, -3072], [25, 20, -3072], [28, 20, 4096], [31, 20, 4096],
        ],
        down: LOW,
    },
};

/** The land that runs past a level, by its file name, or null for none. */
export function railwayOf(fileName: string): Railway | null {
    return RAILWAYS[fileName.toLowerCase()] ?? null;
}
