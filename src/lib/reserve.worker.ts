// Writes the reserve (reserve.ts), or gives it up. Only a worker can cut a
// file short where it lies, which gives its room back at once and writes
// nothing, as a full device needs.

export interface ReserveRequest {
    file: string;
    /** How long to make it; 0 gives it up. */
    bytes: number;
}

export interface ReserveAnswer {
    /** Set aside now, or given up. */
    bytes: number;
    error?: string;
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

async function handle({ file: name, bytes }: ReserveRequest): Promise<ReserveAnswer> {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(name, { create: bytes > 0 });
    const file = await (handle as unknown as { createSyncAccessHandle(): Promise<FileInPlace> }).createSyncAccessHandle();
    try {
        if (bytes === 0) {
            const before = file.getSize();
            file.truncate(0);
            file.flush();
            return { bytes: before };
        }
        // Noise, for a device that would keep zeros in no room at all.
        const piece = new Uint8Array(PIECE_BYTES);
        try {
            for (let at = 0; at < bytes; at += PIECE_BYTES) {
                for (let part = 0; part < PIECE_BYTES; part += NOISE_BYTES) crypto.getRandomValues(piece.subarray(part, part + NOISE_BYTES));
                if (file.write(piece, { at }) < PIECE_BYTES) throw new Error('no room for it');
            }
            file.flush();
        } catch (error) {
            // Part of a reserve would only take the last room there is.
            file.truncate(0);
            throw error;
        }
        return { bytes };
    } finally {
        file.close();
    }
}

self.onmessage = ({ data }: MessageEvent<ReserveRequest>) => {
    const reply = (answer: ReserveAnswer) => (self as unknown as Worker).postMessage(answer);
    handle(data).then(reply, (error: unknown) => reply({ bytes: 0, error: String(error) }));
};
