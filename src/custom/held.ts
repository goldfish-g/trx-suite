// Which levels are not offered here, and in what words: those the server holds
// back everywhere, those it holds back on phones, and those its converter
// found unplayable (shared/api.ts HeldBack).

import { useInputDevice } from '../input/controller';
import type { CustomLevelSummary, LevelRemark } from '../../shared/api.ts';

/**
 * Whether this is a phone or a tablet without a keyboard. No browser tells of
 * a keyboard, so it counts as there once one of its arrow keys was pressed.
 */
export function isPhone(keyboard: boolean = useInputDevice.getState().arrowKeys): boolean {
    return !keyboard && matchMedia('(pointer: coarse)').matches;
}

export function useIsPhone(): boolean {
    return isPhone(useInputDevice((state) => state.arrowKeys));
}

/** Why a file of a level, the newest unless another is named, cannot be had here; undefined when it can. */
export function heldHere(
    level: Pick<CustomLevelSummary, 'held' | 'unplayable' | 'file'> | undefined,
    phone: boolean,
    fileId: number | undefined = level?.file?.id,
): LevelRemark | undefined {
    if (level?.held === undefined) return level?.unplayable === undefined ? undefined : { card: 'Not playable', page: level.unplayable };
    const { on, fileId: about, card, page } = level.held;
    if (on === 'phone' && !phone) return undefined;
    // A verdict of the converter is about the one file it read.
    if (about !== undefined && about !== fileId) return undefined;
    return { card, page };
}
