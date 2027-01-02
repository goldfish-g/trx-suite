/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { converterVersion } from './vite/converter-version';
import { libraries } from './vite/libraries';
import { ownScripts } from './vite/own-scripts';
import { apiProxy } from './vite/proxy';
import { serviceWorker, testApp } from './vite/pwa';
import { tenConverter, tenConverterRoot, tenConverterVersion } from './vite/ten-converter';

// COOP/COEP headers are required for SharedArrayBuffer, which the TRX
// engine uses for its threads. The API server sends them for what it
// serves; these cover the page while developing.
const crossOriginIsolationHeaders = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
};

const root = fileURLToPath(new URL('.', import.meta.url));

// The version players see, from package.json: 1.0.0 shows as 1.0, 1.0.1 as itself.
const version = (JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string }).version.replace(/\.0$/, '');
// A build to try something out says so after it: TEST_BUILD="TEN test 1" shows as 1.2 TEN test 1.
const testBuild = process.env.TEST_BUILD?.trim() ?? '';
const tenRoot = tenConverterRoot(root);
const notices = libraries(root);

// Serving over https (needed on phones: threads want a secure context) when
// a certificate is given.
const https =
    process.env.DEV_HTTPS_KEY && process.env.DEV_HTTPS_CERT
        ? { key: readFileSync(process.env.DEV_HTTPS_KEY), cert: readFileSync(process.env.DEV_HTTPS_CERT) }
        : undefined;

export default defineConfig({
    plugins: [react(), tenConverter(tenRoot), serviceWorker(`${root}vite/sw-template.js`, `${root}public`), notices.write(), ownScripts(), ...(testBuild !== '' ? [testApp(testBuild, `${root}public`)] : [])],
    server: {
        headers: crossOriginIsolationHeaders,
        proxy: apiProxy(process.env.TRX_API_URL ?? 'http://localhost:3002'),
        https,
    },
    preview: { headers: crossOriginIsolationHeaders },
    define: {
        __CONVERTER_VERSION__: JSON.stringify(converterVersion(root)),
        __TEN_CONVERTER_VERSION__: JSON.stringify(tenConverterVersion(tenRoot)),
        __APP_VERSION__: JSON.stringify(`${version} ${testBuild}`.trim()),
        // Tells the pages of one build from those of another (play/pages.ts).
        __BUILD_ID__: JSON.stringify(new Date().toISOString()),
    },
    worker: { format: 'es', plugins: () => [tenConverter(tenRoot), notices.collect()] },
    // The converter's worker uses fflate. Found only once a level is converted,
    // it would make the dev server reload the page mid-import.
    optimizeDeps: { include: ['fflate'] },
    build: { target: 'es2022' },
    // .work holds local scratch files, never tests of the project. ten-converter runs its own.
    test: { exclude: ['**/node_modules/**', '**/dist/**', '.work/**', 'ten-converter/**'] },
});
