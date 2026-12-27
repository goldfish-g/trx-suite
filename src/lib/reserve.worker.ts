// Writes and empties the files of reserve.ts. Only a worker can write a file
// where it lies, and cut it short there, which gives its room back at once.
// The way a page writes files will not do: when the device has no room for
// one, Chromium takes the refusal for a reason to clear whole sites, and this
// one with them when no other has anything. In place, the file only ends early.

export interface FillerRequest {
    file: string;
    /** How long to make it; 0 empties it. */
    bytes: number;
    /** Whether it stays that long, or is only to show that there is room. */
    keep: boolean;
}

export interface FillerAnswer {
    /** Written, or given back by emptying it. */
    bytes: number;
    error?: string;
    /** Whether the device has no room for it. */
    full?: boolean;
}

/** The part used of what the browser gives a worker for a file. */
interface FileInPlace {
    getSize(): number;
    truncate(size: number): void;
    write(data: Uint8Array, options: { at: number }): number;
    flush(): void;
    close(): void;
}

const PIECE_BYTES = 1024 * 1024;
/** The most the browser makes up at once. */
const NOISE_BYTES = 65536;

class NoRoomError extends Error {}

/**
 * A device without a single byte left refuses even to name the file, and says
 * so in several ways. Only where the page may not have such files, or the
 * browser knows none, is there nothing to go by.
 */
function isFull(error: unknown): boolean {
    return error instanceof NoRoomError || (error instanceof DOMException && error.name !== 'SecurityError');
}

async function handle({ file: name, bytes, keep }: FillerRequest): Promise<FillerAnswer> {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(name, { create: bytes > 0 });
    const file = await (handle as unknown as { createSyncAccessHandle(): Promise<FileInPlace> }).createSyncAccessHandle();
    const before = file.getSize();
    let whole = false;
    try {
        // Noise, for a device that would keep zeros in no room at all.
        const piece = new Uint8Array(bytes > 0 ? PIECE_BYTES : 0);
        for (let at = 0; at < bytes; at += PIECE_BYTES) {
            for (let part = 0; part < PIECE_BYTES; part += NOISE_BYTES) crypto.getRandomValues(piece.subarray(part, part + NOISE_BYTES));
            const written = file.write(piece, { at });
            // Without a byte left, Chromium says it wrote everything, and the file stays as short as it was.
            if (written < PIECE_BYTES || file.getSize() < at + PIECE_BYTES) throw new NoRoomError(`room for ${at / PIECE_BYTES} MB of ${bytes / PIECE_BYTES}`);
        }
        file.flush();
        whole = true;
    } finally {
        // Part of a reserve would only take the last room there is.
        if (!keep || !whole) {
            file.truncate(0);
            file.flush();
        }
        file.close();
    }
    return { bytes: bytes > 0 ? bytes : before };
}

self.onmessage = ({ data }: MessageEvent<FillerRequest>) => {
    const reply = (answer: FillerAnswer) => (self as unknown as Worker).postMessage(answer);
    handle(data).then(reply, (error: unknown) => reply({ bytes: 0, error: String(error), full: isFull(error) }));
};
