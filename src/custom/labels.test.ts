import { describe, expect, it } from 'vitest';
import { findGame } from '../games/catalog';
import { lengthLabel, levelNameFromArchive, originalGameNotice, ratingTone } from './labels';

describe('levelNameFromArchive', () => {
    it('reads the name out of TRCustoms’ download names', () => {
        expect(levelNameFromArchive('4332-CrusadersDuty-V4-Shadoofus.zip')).toBe('Crusaders Duty');
        expect(levelNameFromArchive('4075-OneNightAtTheLibrary-V2-MaskedGoon.zip')).toBe('One Night At The Library');
        expect(levelNameFromArchive('3826-ISore-Someone.zip')).toBe('I Sore');
        expect(levelNameFromArchive('3467-Mood-dj_full.zip')).toBe('Mood');
    });

    it('keeps other names, without their extension', () => {
        expect(levelNameFromArchive('My level.zip')).toBe('My level');
        expect(levelNameFromArchive('pack.tar.gz')).toBe('pack');
    });
});

describe('labels', () => {
    it('says where an original game belongs', () => {
        expect(originalGameNotice(findGame('tr2')!, false)).toBe(
            'This is the original game, not a custom level. Add it from the main menu: open Tomb Raider II and choose “Use your own copy”.',
        );
        expect(originalGameNotice(findGame('tr2')!, true)).toBe('This is the original game, not a custom level. You have it already, in the main menu.');
        expect(originalGameNotice(findGame('tr1-demo-pc')!, false)).toBe('This is the original game, not a custom level.');
    });

    it('words lengths by their hours', () => {
        expect(lengthLabel('Short (<1 hour)')).toBe('Under 1 hour');
        expect(lengthLabel('Very long (6+ hours)')).toBe('6+ hours');
        expect(lengthLabel(null)).toBeNull();
    });

    it('colours rating classes by their place', () => {
        expect(ratingTone(5)).toBe('best');
        expect(ratingTone(2)).toBe('good');
        expect(ratingTone(0)).toBe('mixed');
        expect(ratingTone(-3)).toBe('bad');
    });
});
