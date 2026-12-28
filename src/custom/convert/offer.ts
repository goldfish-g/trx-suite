// Which installed levels the custom levels screen offers to download and
// convert again: those a new converter makes something else of. Everybody
// who has the level would download all of it, so a level that comes out the
// same is left alone. Which ones do is measured before a release, not
// guessed: scripts/compare-converters.mjs converts every level of a
// collection with both converters and writes same.json.

import type { GameDataRecord } from '../../gamedata/types';
import { CONVERTER_VERSION } from '.';
import table from './same.json';

export interface SameConversions {
    /** The converter the comparison was made for; with any other the table says nothing. */
    to: string;
    /** For an older converter, the TRCustoms files both turn into exactly the same package. */
    from: Record<string, number[]>;
}

/** Whether converting this level again may change it. Without a comparison that says otherwise, it may. */
export function newConversionOffered(
    record: Pick<GameDataRecord, 'convert' | 'status' | 'convertedWith' | 'source'>,
    current: string = CONVERTER_VERSION,
    same: SameConversions = table,
): boolean {
    if (record.convert !== true || record.status !== 'ready' || record.convertedWith === current) return false;
    const { convertedWith, source } = record;
    if (convertedWith === undefined || source.kind !== 'trcustoms' || same.to !== current) return true;
    return same.from[convertedWith]?.includes(source.fileId) !== true;
}
