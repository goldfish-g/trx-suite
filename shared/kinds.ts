// The two kinds of game: the ones TRX plays, which are Tomb Raider I to IV
// and the levels made for them, and levels made with TombEngine (TEN), which
// is an engine of its own.
//
// Whatever is stored about a game, on a device or in the cloud, says which
// kind it is in engineKind. Without one it is TRX's, as everything was before
// there was a second kind. A version of the app that does not play a kind
// leaves everything stored of it alone, for a version that does: it neither
// shows nor changes nor deletes it.

import type { EngineNumber } from './games.ts';

export const ENGINE_KINDS = ['trx', 'ten'] as const;
export type EngineKind = (typeof ENGINE_KINDS)[number];

/** A game TRX plays, by the Tomb Raider it is or was made for. */
export interface TrxGame {
    engineKind?: 'trx';
    engine: EngineNumber;
}

/** A game made with TombEngine, which belongs to no Tomb Raider. */
export interface TenGame {
    engineKind: 'ten';
    engine?: undefined;
}

export type AnyGame = TrxGame | TenGame;

/** The kind of game something stored is about, which may be one this version has never heard of. */
export function engineKindOf(entry: { engineKind?: string }): string {
    return entry.engineKind ?? 'trx';
}
