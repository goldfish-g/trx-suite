// TR4 draws a sky only over the levels its script says to, tinted per
// level. These are the script's settings, as TRX's TR4 gameflow gives them
// (setup_horizon, layer 0): levels missing here have no sky.

export interface Horizon {
    /** The cloud layer's tint, where 1 leaves the sky texture as it is. */
    tint: readonly [number, number, number];
    /** How far the clouds drift, in file units a frame. */
    drift: number;
}

const CLOUDS: Record<string, readonly [colour: string, drift: number]> = {
    'alexhub.tr4': ['#808080', -16],
    'alexhub2.tr4': ['#808080', -8],
    'ang_race.tr4': ['#A0A0C0', 7],
    'angkor1.tr4': ['#A0A0C0', 7],
    'bikebit.tr4': ['#384808', 16],
    'citnew.tr4': ['#384808', 16],
    'cortyard.tr4': ['#384808', 16],
    'hall.tr4': ['#806040', 7],
    'highstrt.tr4': ['#384808', 16],
    'jeepchas.tr4': ['#C080C0', 8],
    'jeepchs2.tr4': ['#FF8070', 8],
    'joby1a.tr4': ['#401008', 16],
    'joby3a.tr4': ['#401008', 16],
    'joby3b.tr4': ['#401008', 16],
    'joby4a.tr4': ['#401008', 16],
    'joby4b.tr4': ['#401008', 16],
    'joby4c.tr4': ['#401008', 16],
    'joby5a.tr4': ['#401008', 16],
    'karnak1.tr4': ['#806040', 7],
    'lake.tr4': ['#806040', 7],
    'lowstrt.tr4': ['#384808', 16],
    'nutrench.tr4': ['#384808', 16],
    'title.tr4': ['#808080', -8],
    'train.tr4': ['#C0A0C0', -16],
};

/** How far the script slides the textures it lets slide (UVRotate): waterfalls, and the ground beside the train, in texels a frame. */
const SLIDES: Record<string, number> = {
    'angkor1.tr4': 4,
    'csplit2.tr4': -2,
    'joby5a.tr4': 5,
    'joby5b.tr4': 5,
    'joby5c.tr4': 5,
    'train.tr4': 11,
};

/** How fast a TR4 level's sliding textures slide, by its file name; at 0 they change like any others. */
export function tr4Slide(fileName: string): number {
    return SLIDES[fileName.toLowerCase()] ?? 0;
}

/** The sky a TR4 level shows, by its file name, or null for none. */
export function tr4Horizon(fileName: string): Horizon | null {
    const clouds = CLOUDS[fileName.toLowerCase()];
    if (clouds === undefined) return null;
    const [colour, drift] = clouds;
    const value = Number.parseInt(colour.slice(1), 16);
    // The script's colours count 128 as full strength.
    return { tint: [((value >> 16) & 0xff) / 128, ((value >> 8) & 0xff) / 128, (value & 0xff) / 128], drift };
}
