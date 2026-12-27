/** What players read when something could not be kept for want of room. */
export const STORAGE_FULL = 'Storage is full.';

/**
 * Whether the browser had no room for something it was to store. Some say so.
 * Chromium, on a device without a byte left, gives up the change, or names
 * the write that failed.
 */
export function isNoRoom(error: unknown): boolean {
    if (!(error instanceof DOMException)) return false;
    return error.name === 'QuotaExceededError' || error.name === 'AbortError' || /NO_SPACE|write blobs/.test(error.message);
}
