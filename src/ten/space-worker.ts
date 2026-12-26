// Asks the browser for space by giving a file that size for a moment (space.ts).

interface Handle {
    truncate(size: number): void;
    close(): void;
}

const NAME = 'ten-space';

self.onmessage = async ({ data: bytes }: MessageEvent<number>) => {
    let granted = true;
    try {
        const root = await navigator.storage.getDirectory();
        const file = (await root.getFileHandle(NAME, { create: true })) as unknown as { createSyncAccessHandle(): Promise<Handle> };
        const handle = await file.createSyncAccessHandle();
        try {
            handle.truncate(bytes);
        } catch (error) {
            granted = !(error instanceof DOMException && error.name === 'QuotaExceededError');
        } finally {
            handle.close();
        }
        await root.removeEntry(NAME);
    } catch {
        // A browser without such files is given the chance.
    }
    (self as unknown as Worker).postMessage(granted);
};
