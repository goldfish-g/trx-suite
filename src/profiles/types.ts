import type { ProfileCloudLink } from '../cloud/types';
import type { EngineNumber } from '../games/catalog';

/** What the library keeps of every profile, a set of saves of one game. */
interface ProfileCommon {
    id: string;
    name: string;
    gamedataId: string;
    mod: string;
    /** The mods the profile has kept saves for, so deleting it can clear them. */
    storageMods: string[];
    createdAt: string;
    lastPlayedAt: string | null;
    /**
     * The game or custom level it plays, by its game data's mod, which stays
     * the same on every device; missing on profiles made before the cloud.
     */
    title?: string;
    /** When it was made or renamed: the newer name wins between devices. */
    updatedAt?: string;
}

/** A profile of a game TRX plays. */
export interface TrxProfile extends ProfileCommon {
    engineKind?: 'trx';
    engine: EngineNumber;
    /** The engine build the profile plays with, pinned when it was made. */
    engineVersion: string;
    /** Set once the profile is in a cloud, which it then syncs with. */
    cloud?: ProfileCloudLink;
}

/** A profile of a game made with TombEngine, kept in that library, and on this device alone. */
export interface TenProfile extends ProfileCommon {
    engineKind: 'ten';
    engine?: undefined;
    /** The build of TombEngine it played with last: always the newest there is. */
    engineVersion: string;
    /** Whether the player, or the game itself, has saved. Some games never do. */
    saved?: boolean;
    cloud?: undefined;
}

export type ProfileRecord = TrxProfile | TenProfile;

/** Whether there are saves to speak of, for texts that promise to keep or delete them. */
export function hasSaves(profile: ProfileRecord): boolean {
    return profile.engineKind !== 'ten' || profile.saved === true;
}
