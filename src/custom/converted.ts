import { gainsFrom } from 'ten-converter/changes';
import type { GameDataRecord } from '../gamedata/types';
import { CONVERTER_VERSION } from './convert';

/**
 * Whether converting a level again may make it better: another version of the
 * converter made it than this build has. TombEngine's converter knows which
 * games gain from what it learned since; they are up to two gigabytes.
 */
export function gainsFromConverting(record: GameDataRecord): boolean {
    if (record.engineKind === 'ten') return gainsFrom(record.convertedWith, record.traits);
    return record.convert === true && record.convertedWith !== CONVERTER_VERSION;
}
