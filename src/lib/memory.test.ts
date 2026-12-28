import { describe, expect, it } from 'vitest';
import { isOutOfMemory } from './memory';

describe('memory a browser refuses', () => {
    it.each([
        // Chrome, as the engine starts, and as a level is read.
        new RangeError('WebAssembly.Memory(): could not allocate memory'),
        new RangeError('WebAssembly.instantiate(): Out of memory: Cannot allocate Wasm memory for new instance'),
        new RangeError('Array buffer allocation failed'),
        // Safari and Firefox.
        new RangeError('Out of memory'),
        new Error('out of memory'),
        // The engines.
        new Error('Aborted(OOM)'),
        new Error('Aborted(Cannot enlarge memory arrays to size 2147549184 bytes)'),
        new Error('std::bad_alloc'),
    ])('is told by the error: %s', (error) => expect(isOutOfMemory(error)).toBe(true));

    it.each([new Error('The game data for this profile is not ready. Check the library.'), new RangeError('Invalid array length'), 'Out of memory', undefined])(
        'is not every error: %s',
        (error) => expect(isOutOfMemory(error)).toBe(false),
    );
});
