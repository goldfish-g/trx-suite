// The server's checkers (src/custom/convert/check.ts, and for TombEngine's
// games src/ten/convert/check.ts): the page's converters and archive reader
// as Node scripts, with every package they use inside, since the server's
// image installs none of the page's. Built after the page into
// server-dist/checker/; server/src/unplayable.ts runs them.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { converterVersion } from './vite/converter-version';
import { tenConverter, tenConverterRoot, tenConverterVersion } from './vite/ten-converter';

const root = fileURLToPath(new URL('.', import.meta.url));
const tenRoot = tenConverterRoot(root);

/** UnRAR's WebAssembly as base64 (virtual:unrar-wasm), so the checker needs no file beside it. */
function unrarWasm(): Plugin {
    const id = 'virtual:unrar-wasm';
    return {
        name: 'unrar-wasm',
        resolveId: (source) => (source === id ? '\0' + id : null),
        load(loaded) {
            if (loaded !== '\0' + id) return null;
            const path = createRequire(import.meta.url).resolve('node-unrar-js/esm/js/unrar.wasm');
            return `export default ${JSON.stringify(readFileSync(path).toString('base64'))};`;
        },
    };
}

export default defineConfig({
    publicDir: false,
    plugins: [unrarWasm(), tenConverter(tenRoot, { withParts: false })],
    define: { __CONVERTER_VERSION__: JSON.stringify(converterVersion(root)), __TEN_CONVERTER_VERSION__: JSON.stringify(tenConverterVersion(tenRoot)) },
    ssr: { noExternal: true, target: 'node' },
    build: {
        ssr: true,
        outDir: `${root}server-dist/checker`,
        emptyOutDir: true,
        target: 'node22',
        rollupOptions: {
            input: { check: `${root}src/custom/convert/check.ts`, 'check-ten': `${root}src/ten/convert/check.ts` },
            output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
        },
    },
});
