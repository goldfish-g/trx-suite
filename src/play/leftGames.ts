// Firefox keeps the whole page of a game left with the browser's way back,
// with all of its memory (0.8 GB each), even once the menu's page is loaded
// anew: it does not let go of a page that still waits with Atomics.waitAsync().
// Each engine does, to hear from its threads, and only its own end stops that.
//
// Seen in Firefox 153, and possible since 145, which brought the function.
// Without it Emscripten has the threads send messages instead, as it did
// before. This can go once Firefox lets go of such a page, and players no
// longer have the versions that do not.

/** In a game's own page, before its engine loads: lets Firefox forget the game once the player leaves it. */
export function letFirefoxForgetGame(): void {
    // Only Firefox itself: on an iPhone it is Safari underneath, and calls itself FxiOS.
    if (/\bFirefox\//.test(navigator.userAgent)) Reflect.deleteProperty(Atomics, 'waitAsync');
}
