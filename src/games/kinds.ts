// Which kinds of game (shared/kinds.ts) this version of the app plays. The
// library, the profiles and the cloud can hold others: a newer version put
// them there, and then an older one runs again. Everything that reads them
// passes over those, so they wait as they are for the newer one.

import { engineKindOf, type EngineKind, type TenGame, type TrxGame } from '../../shared/kinds.ts';

export const SUPPORTED_KINDS: readonly EngineKind[] = ['trx'];

/** The games this version plays. */
export type SupportedGame = TrxGame;

/** Something kept in this browser about a game this version does not play. */
export interface UnsupportedGame extends TenGame {
    id: string;
}

/** Whether this version plays the game something is about, and so may show and change it. */
export function isSupported<Entry extends { engineKind?: string }>(entry: Entry): entry is Entry & SupportedGame {
    return SUPPORTED_KINDS.some((kind) => kind === engineKindOf(entry));
}
