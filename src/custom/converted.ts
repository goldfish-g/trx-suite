import { gainsFrom } from 'ten-converter/changes';
import type { GameDataRecord } from '../gamedata/types';
import { newConversionOffered } from './convert/offer';

/**
 * Whether converting a game again may make it better. TombEngine's converter
 * knows which games gain from what it learned since; for TRX's levels it is
 * measured before a release (convert/offer.ts).
 */
export function gainsFromConverting(record: GameDataRecord): boolean {
    return record.engineKind === 'ten' ? gainsFrom(record.convertedWith, record.traits) : newConversionOffered(record);
}
