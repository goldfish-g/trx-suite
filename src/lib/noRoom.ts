/** What players read when something could not be kept for want of room. */
export const STORAGE_FULL = 'Storage is full.';

/** Whether the browser says that a change was refused because the device, or what this site may use of it, is full. */
export function saysNoRoom(error: unknown): boolean {
    return error instanceof DOMException && (error.name === 'QuotaExceededError' || error.message.includes('NO_SPACE'));
}

/**
 * Whether something large that was to be stored had no room. Not every
 * browser says so: Chromium, on a device without a byte left, gives up the
 * change, or names the write that failed.
 */
export function didNotFit(error: unknown): boolean {
    return saysNoRoom(error) || (error instanceof DOMException && (error.name === 'AbortError' || error.message.includes('write blobs')));
}
