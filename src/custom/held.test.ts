import { describe, expect, it } from 'vitest';
import type { CustomLevelFile, HeldBack } from '../../shared/api.ts';
import { heldHere } from './held';

const file = { id: 7 } as CustomLevelFile;
const words = { card: 'Needs a keyboard', page: 'This game uses keys.' };
const held = (on: HeldBack['on'], fileId?: number) => ({ file, held: { ...words, on, ...(fileId === undefined ? {} : { fileId }) } });

describe('levels held back', () => {
    it('everywhere, or on phones alone', () => {
        expect(heldHere(held('all'), false)).toEqual(words);
        expect(heldHere(held('phone'), true)).toEqual(words);
        expect(heldHere(held('phone'), false)).toBeUndefined();
        expect(heldHere({ file }, true)).toBeUndefined();
        expect(heldHere(undefined, true)).toBeUndefined();
    });

    it('for one file, not for the others of the level', () => {
        expect(heldHere(held('all', 7), false)).toEqual(words);
        expect(heldHere(held('all', 7), false, 6)).toBeUndefined();
        expect(heldHere(held('all'), false, 6)).toEqual(words);
    });

    it('by a server that knows only the sentence', () => {
        expect(heldHere({ file, unplayable: 'It holds no level.' }, false)).toEqual({ card: 'Not playable', page: 'It holds no level.' });
    });
});
