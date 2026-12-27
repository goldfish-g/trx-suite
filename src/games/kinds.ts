// The kinds of game (shared/kinds.ts) as the page meets them. TombEngine's
// games are kept in a database of their own (lib/db.ts), so an earlier
// version of the app, which knows only TRX's, runs on the same device as if
// they were not there. A record of another kind among TRX's is some other
// version's: everything that reads them passes over it and leaves it as it is.

import { engineKindOf, type EngineKind, type TrxGame } from '../../shared/kinds.ts';

/** Whether something kept is about a game TRX plays. */
export function isTrx<Entry extends { engineKind?: string }>(entry: Entry): entry is Entry & TrxGame {
    return engineKindOf(entry) === 'trx';
}

export function isOf(kind: EngineKind, entry: { engineKind?: string }): boolean {
    return engineKindOf(entry) === kind;
}
