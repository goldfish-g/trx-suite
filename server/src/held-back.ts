// The levels Tombs Nexus does not offer, or only on a computer, and why, in
// the words the players read. The list is a file, held-back.json in the data
// folder, read again when it changes, so a level can be held back or offered
// without a new version. Without one, the list beside this server's code
// (server/held-back.json) counts, which is also the place to start from:
//
//   reasons  a few words for a level's card and a sentence for its page, by a
//            name of their own. Those of the server's own list are there in
//            any case; the same name here puts other words in their place.
//   games    by TRCustoms' id for the level:
//              why   the reason it is held back, by name
//              on    "phone" when only phones and tablets without a keyboard
//                    go without it
//              note  a reason shown beside the level while it is offered
//              offer true when it is offered on every device, whatever its files
//                    tell of its needs (below)
//
// A mistake in the file changes nothing: the last list that could be read
// stays, and the log says what is wrong.
//
// Levels the converter found unplayable (unplayable.ts) get their words here too,
// and games whose files tell that they need more than a phone has, or have online
// play. The list goes before both, for what no file tells: an author's word, and
// a game played and found to be otherwise.

import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { HeldBack, LevelRemark } from '../../shared/api.ts';
import type { GameNeeds } from './unplayable.ts';
import { isRecord } from './upstream.ts';

const SHIPPED = fileURLToPath(new URL('../held-back.json', import.meta.url));

interface HeldGame {
    why?: string;
    on: HeldBack['on'];
    note?: string;
    offer?: true;
}

/**
 * The largest level, unpacked, that a phone with 8 GB of memory still has room for:
 * a game takes about 2.3 times as much, and 600 MB beside it.
 */
const PHONE_LEVEL_BYTES = 700 * 2 ** 20;

/** A reason without a sentence gets the converter's own. */
type Reasons = Map<string, { card: string; page?: string }>;

export interface HeldBackList {
    reasons: Reasons;
    games: Map<number, HeldGame>;
}

/** What the converters say of a file that cannot be played (UnplayableLevelError, UnplayableGameError), and the reason it stands for. */
const VERDICTS: [RegExp, string][] = [
    [/mod of Tomb Raider I-III Remastered/, 'remastered'],
    [/comes as a Windows program/, 'program'],
    [/engine its author changed/, 'ownEngine'],
    [/newer TombEngine/, 'newerEngine'],
    [/files hold no level|game has no levels|not a TombEngine game/, 'noLevel'],
    [/uses? Tomb Raider III objects/, 'objects'],
    [/older TombEngine|can't be brought to this TombEngine/, 'notYet'],
];

/** Reads a list, and throws at the first mistake in it. */
export function parseHeldBack(text: string, known: Reasons = new Map()): HeldBackList {
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw)) throw new Error('it must hold an object');
    const reasons: Reasons = new Map(known);
    for (const [name, reason] of entriesOf(raw.reasons, 'reasons')) {
        if (!isRecord(reason) || !isText(reason.card) || (reason.page !== undefined && !isText(reason.page))) {
            throw new Error(`the reason "${name}" must have the texts "card" and "page"`);
        }
        reasons.set(name, { card: reason.card, ...(reason.page === undefined ? {} : { page: reason.page }) });
    }
    const games = new Map<number, HeldGame>();
    for (const [id, game] of entriesOf(raw.games, 'games')) {
        if (!/^\d{1,9}$/.test(id)) throw new Error(`"${id}" is no level's id on TRCustoms`);
        if (!isRecord(game)) throw new Error(`game ${id} must be an object`);
        const { why, on = 'all', note, offer, ...others } = game;
        const unknown = Object.keys(others)[0];
        if (unknown !== undefined) throw new Error(`game ${id} has "${unknown}", which means nothing here`);
        if (why === undefined && note === undefined && offer === undefined) throw new Error(`game ${id} has neither "why" nor "note"`);
        if (offer !== undefined && (offer !== true || why !== undefined)) throw new Error(`game ${id} can have "offer": true, and then no "why"`);
        if (on !== 'all' && on !== 'phone') throw new Error(`game ${id} must be held back "on" "phone" or "all"`);
        for (const name of [why, note]) {
            if (name !== undefined && (typeof name !== 'string' || reasons.get(name)?.page === undefined)) throw new Error(`game ${id} names the reason "${String(name)}", which has no words`);
        }
        games.set(Number(id), { on, ...(why === undefined ? {} : { why: why as string }), ...(note === undefined ? {} : { note: note as string }), ...(offer === undefined ? {} : { offer }) });
    }
    return { reasons, games };
}

function entriesOf(value: unknown, what: string): [string, unknown][] {
    if (value === undefined) return [];
    if (!isRecord(value)) throw new Error(`"${what}" must be an object`);
    return Object.entries(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** Reads the list, reusing the parsed one while the file is unchanged. */
export function createHeldBack(path: string, log: { info(message: string): void; warn(message: string): void }) {
    const shipped = readFile(SHIPPED, 'utf8').then((text) => parseHeldBack(text));
    let last: { key: string; list: HeldBackList } | null = null;

    return async function loadHeldBack(): Promise<HeldBackList> {
        const own = await stat(path).catch(() => null);
        const key = own === null ? 'none' : `${own.mtimeMs}:${own.size}`;
        if (last?.key === key) return last.list;
        const list = await shipped;
        if (own === null) {
            last = { key, list };
            return list;
        }
        try {
            const read = parseHeldBack(await readFile(path, 'utf8'), list.reasons);
            last = { key, list: read };
            log.info(`held back: read ${path}, ${read.games.size} games.`);
        } catch (error) {
            log.warn(`held back: ${path} has a mistake, so the list from before stays: ${(error as Error).message}`);
            last = { key, list: last?.list ?? list };
        }
        return last.list;
    };
}

export type LoadHeldBack = ReturnType<typeof createHeldBack>;

const remark = ({ reasons }: HeldBackList, name: string): LevelRemark => {
    const { card, page = '' } = reasons.get(name)!;
    return { card, page };
};

/** Why a level is held back, everywhere or on phones. */
export function heldBack(list: HeldBackList, levelId: number): HeldBack | undefined {
    const game = list.games.get(levelId);
    return game?.why === undefined ? undefined : { ...remark(list, game.why), on: game.on };
}

/** What to say beside a level that is offered. */
export function noteOn(list: HeldBackList, levelId: number): LevelRemark | undefined {
    const note = list.games.get(levelId)?.note;
    return note === undefined ? undefined : remark(list, note);
}

/** A verdict of the converter on one file of a level, in the words for players. */
export function heldByVerdict({ reasons }: HeldBackList, fileId: number, sentence: string): HeldBack {
    const name = VERDICTS.find(([said]) => said.test(sentence))?.[1];
    const reason = (name === undefined ? undefined : reasons.get(name)) ?? reasons.get('unplayable') ?? { card: 'Not playable' };
    return { card: reason.card, page: reason.page ?? sentence, on: 'all', fileId };
}

/** What a game's files tell of where it cannot be played, and what to know before playing it. */
export function markedByNeeds(list: HeldBackList, level: { id: number; file: { id: number } | null }, needs: GameNeeds | undefined): { held?: HeldBack; note?: LevelRemark } {
    if (needs === undefined || level.file === null) return {};
    const tooBig = needs.largestLevel > PHONE_LEVEL_BYTES && list.games.get(level.id)?.offer !== true;
    return {
        ...(tooBig ? { held: { ...remark(list, 'tooBig'), on: 'phone', fileId: level.file.id } } : {}),
        ...(needs.online ? { note: remark(list, 'online') } : {}),
    };
}

/** The levels held back everywhere, whose archives this server does not pass on either. */
export function heldEverywhere({ games }: HeldBackList): number[] {
    return [...games].filter(([, game]) => game.why !== undefined && game.on === 'all').map(([id]) => id);
}
