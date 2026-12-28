// Memory a browser refuses, which phones do long before a game has what a
// large level needs.

/** What the player reads. TombEngine says the same when a level cannot be loaded for it. */
export const OUT_OF_MEMORY = 'This device ran out of memory.';

/** Whether an error is about that: each browser, and the engine, has words of its own for it. */
export function isOutOfMemory(error: unknown): boolean {
    return error instanceof Error && /out of memory|could not allocate|allocation failed|cannot enlarge memory|bad_alloc|\bOOM\b/i.test(error.message);
}
