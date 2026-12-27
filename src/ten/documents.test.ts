import { describe, expect, it } from 'vitest';
import { decodeText, documentName, isDocument } from './documents';

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe("a game's documents", () => {
    it('are told apart from what the engine reads', () => {
        expect(isDocument('Documents/README.txt')).toBe(true);
        expect(isDocument('Scripts/Documents/a.lua')).toBe(false);
        expect(documentName('Documents/Read Me.pdf')).toBe('Read Me.pdf');
    });

    it('read right in the encodings authors save them in', () => {
        expect(decodeText(new TextEncoder().encode('Größe').buffer)).toBe('Größe');
        expect(decodeText(bytes(0x47, 0x72, 0xf6, 0xdf, 0x65))).toBe('Größe');
        expect(decodeText(bytes(0xff, 0xfe, 0x47, 0x00, 0xf6, 0x00))).toBe('Gö');
        expect(decodeText(bytes())).toBe('');
    });
});
