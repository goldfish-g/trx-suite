import type { CloudFile, CloudIndex, CloudLevel, CloudProfile } from '../../shared/cloud.ts';
import type { EngineKind, TrxGame } from '../../shared/kinds.ts';
import { isTrx } from '../games/kinds';

/**
 * What a profile's saves for one game were when this device and the cloud
 * last agreed: the base the next sync merges both sides' changes against.
 */
export interface CloudSavesBase {
    /** `${profileId}/${mod}` */
    key: string;
    profileId: string;
    mod: string;
    /** The cloud it was agreed with, as `steam:<id>`. */
    account: string;
    rev: number;
    files: Record<string, CloudFile>;
}

/** Which cloud a profile syncs with: the one it was first sent to. */
export interface ProfileCloudLink {
    /** `steam:<id>` */
    account: string;
}

/** The kinds of game this version keeps in the cloud. TombEngine's stay on the device for now. */
export const CLOUD_KINDS: readonly EngineKind[] = ['trx'];
export type SupportedGame = TrxGame;

export type SupportedProfile = CloudProfile<SupportedGame>;
export type SupportedLevel = CloudLevel<SupportedGame>;

/** What the cloud holds of the games this version keeps there; the menus and the sync know of nothing else. */
export type SupportedIndex = CloudIndex<SupportedGame>;

/**
 * Leaves out what the cloud holds of other kinds of game. The
 * server does so too (CLOUD_KINDS_HEADER), but one from before there was a
 * second kind sends all it has, and so may the copy kept for offline.
 */
export function supportedOnly(index: CloudIndex): SupportedIndex {
    return { ...index, profiles: index.profiles.filter(isTrx), levels: index.levels.filter(isTrx) };
}
