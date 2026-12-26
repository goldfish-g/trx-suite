import type { CloudFile, CloudIndex, CloudLevel, CloudProfile } from '../../shared/cloud.ts';
import { isSupported, type SupportedGame } from '../games/kinds';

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

export type SupportedProfile = CloudProfile<SupportedGame>;
export type SupportedLevel = CloudLevel<SupportedGame>;

/** What the cloud holds of the games this version plays; the menus and the sync know of nothing else. */
export type SupportedIndex = CloudIndex<SupportedGame>;

/**
 * Leaves out what the cloud holds of games this version does not play. The
 * server does so too (CLOUD_KINDS_HEADER), but one from before there was a
 * second kind sends all it has, and so may the copy kept for offline.
 */
export function supportedOnly(index: CloudIndex): SupportedIndex {
    return { ...index, profiles: index.profiles.filter(isSupported), levels: index.levels.filter(isSupported) };
}
