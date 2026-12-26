// Writes the service worker (vite/sw-template.js) into the build, with the
// list of files the app needs to open offline and a version that changes
// whenever any of them does.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

/** Public files that are served, not part of the app shell. */
const NOT_PRECACHED = /^(engines|flyby|gd|dev)\//;
/** Font subsets for scripts the app never shows. */
const SKIPPED_FONTS = /(cyrillic|greek|vietnamese)/;
/** TombEngine's converter, 9 MB that only a game being downloaded needs, so there is a connection then. */
const TEN_CONVERTER = /^assets\/(ten-worker|tenshaderc|tenvideo|shader-history)/;

function listFiles(directory: string, root = directory): string[] {
    let out: string[] = [];
    let names: string[] = [];
    try {
        names = readdirSync(directory);
    } catch {
        return out;
    }
    for (const name of names) {
        const path = join(directory, name);
        const rel = relative(root, path).replace(/\\/g, '/');
        if (NOT_PRECACHED.test(`${rel}/`) || NOT_PRECACHED.test(rel)) continue;
        if (statSync(path).isDirectory()) out = out.concat(listFiles(path, root));
        else if (!name.startsWith('.') && !name.endsWith('.md')) out.push(rel);
    }
    return out;
}

export function serviceWorker(templatePath: string, publicDir: string): Plugin {
    return {
        name: 'trx-suite:service-worker',
        apply: 'build',
        generateBundle(_options, bundle) {
            const built = Object.keys(bundle).filter(
                (file) => !file.endsWith('.map') && !SKIPPED_FONTS.test(file) && !TEN_CONVERTER.test(file) && file !== 'sw.js',
            );
            const urls = [...new Set(['/', '/index.html', ...built.map((file) => `/${file}`), ...listFiles(publicDir).map((file) => `/${file}`)])].sort();
            const hash = createHash('sha256');
            for (const file of built) {
                const chunk = bundle[file]!;
                hash.update(file);
                hash.update(chunk.type === 'chunk' ? chunk.code : typeof chunk.source === 'string' ? chunk.source : Buffer.from(chunk.source));
            }
            const version = hash.digest('hex').slice(0, 12);
            const source = readFileSync(templatePath, 'utf8')
                .replaceAll('__VERSION__', JSON.stringify(version))
                .replaceAll('__PRECACHE__', JSON.stringify(urls, null, 2));
            this.emitFile({ type: 'asset', fileName: 'sw.js', source });
        },
    };
}

/**
 * Names the app a test build installs after it, without its number: "TEN
 * test". On a home screen it then stands apart from the real one beside it.
 */
export function testApp(testBuild: string, publicDir: string): Plugin {
    const name = testBuild.replace(/\s*\d+$/, '');
    return {
        name: 'trx-suite:test-app',
        apply: 'build',
        transformIndexHtml: (html) => html.replace(/(name="apple-mobile-web-app-title" content=")[^"]*/, (_match, start: string) => start + name),
        generateBundle() {
            const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8')) as Record<string, unknown>;
            const source = JSON.stringify({ ...manifest, name: `${String(manifest.name)} ${name}`, short_name: name }, null, 2);
            // Written over the copy of the public file.
            this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source });
        },
    };
}
