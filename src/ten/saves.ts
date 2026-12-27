// Which of a game's save files the player made. TombEngine writes one of its
// own beside them, savegame.global, as soon as a game starts.

/** Whether a file among a profile's saves is a save the player can go on from. */
export function isPlayerSave(path: string): boolean {
    return !/\/savegame\.global$/i.test(path);
}
