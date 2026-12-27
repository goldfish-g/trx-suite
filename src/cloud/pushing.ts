// Sends a running game's saves to the cloud, a moment after the game writes
// them, one sending after the other.

import { pushSavesForSession } from './sync';

const PUSH_DELAY_MS = 3000;

export interface Pushing {
    /** Something was written, a save by the player or what the game keeps: sends it once the game has been quiet for a moment. */
    soon(saved: boolean): void;
    /** Sends what there is now. Resolves once it has gone, or could not. */
    now(): Promise<void>;
}

export function createPushing(profileId: string, mods: () => readonly string[], { onPush, onFull }: { onPush?(): void; onFull(): void }): Pushing {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last: Promise<void> = Promise.resolve();
    // The player hears once that the cloud is full, and of a save they made: it stays so for as long as the game runs.
    let playerSaved = false;
    let told = false;
    const now = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        last = last.then(async () => {
            const full = await pushSavesForSession(profileId, mods());
            if (full && playerSaved && !told) {
                told = true;
                onFull();
            }
        });
        onPush?.();
        return last;
    };
    return {
        soon(saved) {
            playerSaved ||= saved;
            if (timer !== null) clearTimeout(timer);
            timer = setTimeout(() => void now(), PUSH_DELAY_MS);
        },
        now,
    };
}
