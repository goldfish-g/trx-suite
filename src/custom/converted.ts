import type { GameDataRecord } from '../gamedata/types';
import { TEN_CONVERTER_VERSION } from '../ten/convert';
import { CONVERTER_VERSION } from './convert';

/** Whether a level was converted by another version of its converter than this build has, so it may lack fixes. */
export function convertedByAnother(record: GameDataRecord): boolean {
    if (record.engineKind === 'ten') return TEN_CONVERTER_VERSION !== null && record.convertedWith !== TEN_CONVERTER_VERSION;
    return record.convert === true && record.convertedWith !== CONVERTER_VERSION;
}
