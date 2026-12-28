// Offers an engine build: writes the manifest.json the app reads its builds from.
//
//   node scripts/offer-engine.mjs <engines directory> <build> [<older build>]
//
// With an older build whose TRX.data is the same file, byte for byte, players
// who have it go on using it and download only the new program, 34 MB of 385
// (src/engine/versions.ts, dataBuildOf). Both folders then have to stay on the
// server, and the older one untouched: its files' dates are part of what the
// app knows them by.

import { createReadStream, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const [directory, build, older] = process.argv.slice(2);
if (directory === undefined || build === undefined) {
    console.error('usage: node scripts/offer-engine.mjs <engines directory> <build> [<older build>]');
    process.exit(2);
}
for (const name of ['trx-adapter.js', 'trx-engine.js', 'TRX.wasm', 'TRX.data']) statSync(join(directory, build, name));

async function hashOfData(of) {
    const hash = createHash('sha256');
    await pipeline(createReadStream(join(directory, of, 'TRX.data')), hash);
    return hash.digest('hex');
}

const manifest = { versions: [build] };
if (older !== undefined) {
    if ((await hashOfData(build)) !== (await hashOfData(older))) {
        console.error(`TRX.data of ${build} is not that of ${older}; nothing written.`);
        process.exit(1);
    }
    manifest.data = { [build]: older };
}
// Renamed into place, so nobody reads half of it.
writeFileSync(join(directory, 'manifest.json.new'), `${JSON.stringify(manifest)}\n`);
renameSync(join(directory, 'manifest.json.new'), join(directory, 'manifest.json'));
console.log(JSON.stringify(manifest));
