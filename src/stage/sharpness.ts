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

/** Seconds a frame takes when it is slow, and when it came easily. */
const SLOW = 1 / 45;
const EASY = 1 / 58;
/** How many of them it takes to draw fewer pixels, or more. */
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
/** And how often the lens comes back: once, for a device that was only slow to start. */
const LENS_CHANCES = 1;

export class Sharpness {
    /** Pixels drawn for each of the page's, along a side. */
    ratio: number;
    /** Whether the level is drawn through the lens. */
    lens = true;
    private readonly highest: number;
    private slowFrames = 0;
    private easyFrames = 0;
    private missedFrames = 0;
    /** Seconds a frame took lately, and took with all the pixels when that was too slow. */
    private pace = 0;
    private fullPace = 0;
    /** The pace this device keeps whatever it draws, once it has shown one. */
    private ownPace = 0;
    private raised = false;
    private chances = CHANCES;
    private lensChances = LENS_CHANCES;

    constructor(highest: number) {
        this.highest = highest;
        this.ratio = highest;
    }

    /** Takes note of how many seconds a frame took, and says whether to draw at another ratio from now on. */
    frame(elapsed: number): boolean {
        if (elapsed > 0.5) return false; // the tab was in the background
        this.pace += (elapsed - this.pace) / 10;
        if (elapsed > SLOW) {
            this.slowFrames++;
            this.missedFrames++;
            this.easyFrames = 0;
        } else {
            this.missedFrames = Math.max(0, this.missedFrames - 0.1);
            if (elapsed < EASY) {
                this.easyFrames++;
                this.slowFrames = Math.max(0, this.slowFrames - 1);
            }
        }
        const before = this.ratio;
        if (this.change()) this.slowFrames = this.missedFrames = this.easyFrames = 0;
        return this.ratio !== before;
    }

    private change(): boolean {
        const tooSlow = this.lens ? this.missedFrames > LENS_FRAMES : this.slowFrames > SLOW_FRAMES;
        if (tooSlow && this.pace > 1.2 * this.ownPace) {
            if (this.ratio === this.highest) this.fullPace = this.pace;
            if (this.lens) {
                this.lens = false;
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
                return true;
            }
        } else if (this.easyFrames > EASY_FRAMES) {
            if (this.ratio < this.highest && this.chances > 0) {
                this.raised = true;
                this.ratio = Math.min(this.highest, this.ratio + STEP);
                return true;
            }
            if (this.ratio === this.highest && !this.lens && this.lensChances > 0) {
                this.lensChances--;
                this.lens = true;
                return true;
            }
        }
        return false;
    }
}
