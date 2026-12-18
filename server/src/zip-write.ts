// Writes a zip archive, one file at a time, each deflated unless that does not
// shrink it. Enough for the level packages (packages.ts): no Zip64, so the
// archive and each file stay under 4 GiB.

import { open, type FileHandle } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';

const LIMIT = 0xffff_ffff;

interface Written {
    name: Buffer;
    crc: number;
    method: number;
    compressed: number;
    size: number;
    offset: number;
}

export class ZipWriter {
    private readonly entries: Written[] = [];
    private offset = 0;

    private readonly handle: FileHandle;

    private constructor(handle: FileHandle) {
        this.handle = handle;
    }

    static async create(path: string): Promise<ZipWriter> {
        return new ZipWriter(await open(path, 'w'));
    }

    private async write(data: Uint8Array): Promise<void> {
        await this.handle.write(data);
        this.offset += data.byteLength;
        if (this.offset > LIMIT) throw new Error('The package grew past 4 GiB, which this writer cannot make.');
    }

    async add(path: string, data: Uint8Array): Promise<void> {
        const name = Buffer.from(path, 'utf8');
        const deflated = deflateRawSync(data);
        const stored = deflated.byteLength >= data.byteLength;
        const body = stored ? data : deflated;
        const entry: Written = {
            name,
            crc: crc32(data),
            method: stored ? 0 : 8,
            compressed: body.byteLength,
            size: data.byteLength,
            offset: this.offset,
        };
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4); // version needed
        header.writeUInt16LE(0x0800, 6); // names in UTF-8
        header.writeUInt16LE(entry.method, 8);
        header.writeUInt32LE(0, 10); // time and date
        header.writeUInt32LE(entry.crc, 14);
        header.writeUInt32LE(entry.compressed, 18);
        header.writeUInt32LE(entry.size, 22);
        header.writeUInt16LE(name.byteLength, 26);
        header.writeUInt16LE(0, 28);
        await this.write(header);
        await this.write(name);
        await this.write(body);
        this.entries.push(entry);
    }

    async close(): Promise<void> {
        try {
            const start = this.offset;
            for (const entry of this.entries) {
                const header = Buffer.alloc(46);
                header.writeUInt32LE(0x02014b50, 0);
                header.writeUInt16LE(20, 4); // made by
                header.writeUInt16LE(20, 6); // needed
                header.writeUInt16LE(0x0800, 8);
                header.writeUInt16LE(entry.method, 10);
                header.writeUInt32LE(0, 12);
                header.writeUInt32LE(entry.crc, 16);
                header.writeUInt32LE(entry.compressed, 20);
                header.writeUInt32LE(entry.size, 24);
                header.writeUInt16LE(entry.name.byteLength, 28);
                header.writeUInt32LE(entry.offset, 42);
                await this.write(header);
                await this.write(entry.name);
            }
            const end = Buffer.alloc(22);
            end.writeUInt32LE(0x06054b50, 0);
            end.writeUInt16LE(this.entries.length, 8);
            end.writeUInt16LE(this.entries.length, 10);
            end.writeUInt32LE(this.offset - start, 12);
            end.writeUInt32LE(start, 16);
            await this.write(end);
        } finally {
            await this.handle.close();
        }
    }

    /** Leaves the file unfinished, for the caller to delete. */
    async abandon(): Promise<void> {
        await this.handle.close();
    }
}
