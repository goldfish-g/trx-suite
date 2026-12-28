// The menu's sound: the theme of the game flying by, and its effects.

import { installEffects } from './effects';
import { installMusic, loadTheme, nextTheme, showTheme } from './music';
import { installAudioWake, sleepAudio, wakeIfTouched } from './output';

export { loadTheme, nextTheme, showTheme };
export { playEffect } from './effects';
export type { MenuTheme } from './themes';

/** Starts the menu's sound until the returned function is called. */
export function startMenuAudio(): () => void {
    const stops = [installAudioWake(), installMusic(), installEffects()];
    // Back from a game in the same page, the sound needs no new tap.
    wakeIfTouched();
    return () => {
        stops.forEach((stop) => stop());
        sleepAudio();
    };
}
