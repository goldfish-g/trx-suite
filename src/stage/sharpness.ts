// How sharp the menu is drawn. It trades sharpness for smoothness: when
// frames keep coming slowly it draws fewer pixels, and when they come easily
// again, more. The first thing to go, before any pixel, and the last to come
// back is the lens (Lens.ts), which only makes the level look nicer.
//
// Fewer pixels only help where the drawing is what takes the time. A phone
// that saves power gives an even 30 frames a second whatever it draws, so if
// the fewest pixels bring no more frames than all of them did, it gets them
// all back and keeps them at that pace.
//
// Every way up costs something that runs out, so on any device it settles.
// Where it settled is kept, so that a slow device does not begin with a
// picture it cannot draw every time. A quick one that was only busy loses
// nothing for good: more pixels are tried on every visit, the lens on every
// day, and what goes wrong while the page still loads is not kept at all.

/** Seconds a frame takes when it is slow, and when it came easily. */
const SLOW = 1 / 45;
const EASY = 1 / 58;
/** How many slow ones it takes to draw fewer pixels, when more than one frame in six is slow, and how many easy ones to draw more. */
const SLOW_FRAMES = 45;
const EASY_FRAMES = 600;
/** The lens goes when more than one frame in eleven is slow, for so many of them. */
const LENS_FRAMES = 30;
/** The slowest pace, in seconds a frame, that is taken for a device's own. Below it every bit helps. */
export const SLOWEST_PACE = 1 / 28;
export const LOWEST = 0.6;
const STEP = 0.2;
/** How often more pixels may turn out too many before no more are tried. */
const CHANCES = 3;
/** And how often the lens may turn out too much on this device, today or before. A minute with it that goes well makes up for that. */
const LENS_CHANCES = 2;
const LENS_PROVEN = 3600;
/** After so many milliseconds it may be tried once more, whatever happened: the next day, even a little earlier in it. */
export const LENS_FADES = 20 * 3600 * 1000;
/** Seconds until the menu draws as it will from then on, once it has a level to draw. */
const LOADING = 5;

/** What is kept of a device: the pixels it draws if not all of them, how often the lens was too much for it, and when it last was. */
export interface Kept {
    ratio: number | null;
    lensFailed: number;
    failedAt: number;
}

export class Sharpness {
    /** Pixels drawn for each of the page's, along a side. */
    ratio: number;
    /** Whether the level is drawn through the lens. */
    lens: boolean;
    private lensFailed: number;
    private failedAt: number;
    private readonly now: number;
    private readonly highest: number;
    /** The ratio it had when nothing was loading. */
    private settled: number;
    /** Seconds left of the time that is not kept. */
    private loads = LOADING;
    private slowFrames = 0;
    private easyFrames = 0;
    private missedFrames = 0;
    /** Seconds a frame took lately, and took with all the pixels when that was too slow. */
    private pace = 0;
    private fullPace = 0;
    /** The pace this device keeps whatever it draws, once it has shown one. */
    private ownPace = 0;
    private raised = false;
    private chances: number;
    /** Whether the lens may still come back while the menu is open: once. */
    private lensMayReturn = true;
    private lensFrames = 0;

    constructor(highest: number, kept: Kept = { ratio: null, lensFailed: 0, failedAt: 0 }, now = Date.now()) {
        this.highest = highest;
        this.now = now;
        this.ratio = this.settled = Math.min(highest, Math.max(LOWEST, kept.ratio ?? highest));
        this.chances = this.ratio < highest ? 1 : CHANCES;
        const faded = Math.abs(now - kept.failedAt) >= LENS_FADES;
        this.lensFailed = faded ? Math.min(kept.lensFailed, LENS_CHANCES - 1) : kept.lensFailed;
        this.failedAt = kept.failedAt;
        this.lens = kept.lensFailed === 0 && this.ratio === highest;
    }

    get kept(): Kept {
        return { ratio: this.settled < this.highest ? this.settled : null, lensFailed: this.lensFailed, failedAt: this.failedAt };
    }

    /** The menu is loading something, or just got it: slow frames say little about the device now. */
    loading(): void {
        this.loads = LOADING;
    }

    /** Takes note of how many seconds a frame took, and says whether to draw at another ratio from now on. */
    frame(elapsed: number): boolean {
        if (elapsed > 0.5) return false; // the tab was in the background
        this.pace += (elapsed - this.pace) / 10;
        if (elapsed > SLOW) {
            // The slower they are the more they count, but not a single halt.
            const count = Math.max(1, Math.min(elapsed, this.pace) / SLOW);
            this.slowFrames += count;
            this.missedFrames += count;
            this.easyFrames = 0;
        } else {
            this.missedFrames = Math.max(0, this.missedFrames - 0.1);
            if (elapsed < EASY) {
                this.easyFrames++;
                this.slowFrames = Math.max(0, this.slowFrames - 0.2);
            }
        }
        if (this.lens && this.missedFrames < LENS_FRAMES / 2 && ++this.lensFrames > LENS_PROVEN) this.lensFailed = 0;
        const before = this.ratio;
        if (this.change()) this.slowFrames = this.missedFrames = this.easyFrames = 0;
        this.loads = Math.max(0, this.loads - elapsed);
        if (this.loads === 0) this.settled = this.ratio;
        return this.ratio !== before;
    }

    private change(): boolean {
        const tooSlow = this.lens ? this.missedFrames > LENS_FRAMES : this.slowFrames > SLOW_FRAMES;
        if (tooSlow && this.pace > 1.2 * this.ownPace) {
            if (this.ratio === this.highest) this.fullPace = this.pace;
            if (this.lens) {
                this.lens = false;
                if (this.loads === 0) {
                    this.lensFailed++;
                    this.failedAt = this.now;
                }
                this.lensFrames = 0;
                return true;
            }
            if (this.ratio > LOWEST) {
                if (this.raised) this.chances--;
                this.raised = false;
                this.ratio = Math.max(LOWEST, this.ratio - STEP);
                return true;
            }
            if (this.pace > 0.9 * this.fullPace && this.pace < SLOWEST_PACE) {
                this.ownPace = this.pace;
                this.ratio = this.highest;
                this.lens = true;
                this.lensFailed = 0;
                return true;
            }
        } else if (this.easyFrames > EASY_FRAMES) {
            if (this.ratio < this.highest && this.chances > 0) {
                this.raised = true;
                this.ratio = Math.min(this.highest, this.ratio + STEP);
                return true;
            }
            if (this.ratio === this.highest && !this.lens && this.lensMayReturn && this.lensFailed < LENS_CHANCES) {
                this.lensMayReturn = false;
                this.lens = true;
                return true;
            }
        }
        return false;
    }
}
