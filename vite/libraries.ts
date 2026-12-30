// Writes LIBRARIES.txt into the build: every package with code, styles, fonts or programs in
// this page, with its version, its licence and the text of it. It is made from what the build
// really bundles and from the packages' own files, so nobody has to keep it by hand. The page
// shows it in Settings, About, with those of the engines (src/engine/libraries.ts).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

export interface Entry {
    title: string;
    licence: string;
    url: string;
    text: string;
}

const LICENCE_FILE = /^(licen[cs]e|copying)(\.|$)/i;
/** What a package should have said about what it contains, by its name: vite/notices/<name>.txt. */
const NOTICES = join(import.meta.dirname, 'notices');

const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r', '').replace(/^\s*\n/, '').trimEnd();

function licenceIn(directory: string): string | undefined {
    const name = readdirSync(directory).filter((file) => LICENCE_FILE.test(file)).sort()[0];
    return name && join(directory, name);
}

function manifestIn(directory: string): Record<string, unknown> | null {
    const path = join(directory, 'package.json');
    if (!existsSync(path)) return null;
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    return typeof manifest.name === 'string' && typeof manifest.version === 'string' ? manifest : null;
}

function addressOf(manifest: Record<string, unknown>): string {
    const { repository, homepage } = manifest;
    const from = typeof repository === 'string' ? repository : ((repository as { url?: string } | undefined)?.url ?? homepage);
    if (typeof from !== 'string') return '';
    return from.replace(/^github:/, 'https://github.com/').replace(/^git\+/, '').replace(/^git:/, 'https:').replace(/\.git$/, '');
}

/** The programs a folder holds compiled, from the table in its README.md that points at each text in licenses/. */
function programsIn(directory: string, within: string): Entry[] {
    const licences = join(directory, 'licenses');
    if (!existsSync(licences)) return [];
    const rows = readFileSync(join(directory, 'README.md'), 'utf8').split('\n');
    return readdirSync(licences).sort().map((file) => {
        const row = rows.find((line) => line.includes(`(licenses/${file})`)) ?? '';
        const [, name = basename(file, '.txt'), url = '', rest = ''] = /\[([^\]]+)\]\((https[^)]+)\)([^|]*)/.exec(row) ?? [];
        const licence = /\[([^\]]+)\]\(licenses\//.exec(row)?.[1] ?? 'see below';
        return { title: `${name}${rest.replaceAll('`', '').split(':')[0]!.trimEnd()}, in ${within}`, licence, url, text: read(join(licences, file)) };
    });
}

/** What the packages of these files ask to go along with a copy, each once. */
export function entriesOf(files: Iterable<string>, root: string): Entry[] {
    const entries = new Map<string, Entry>();
    for (const file of files) {
        let directory = dirname(file);
        let nearest: string | undefined;
        let manifest = manifestIn(directory);
        for (; manifest === null && dirname(directory) !== directory; manifest = manifestIn(directory)) {
            nearest ??= licenceIn(directory);
            directory = dirname(directory);
        }
        if (manifest === null || directory === root) continue;
        // A part of a larger project, such as the server of the converter, is under the project's licence.
        let own = licenceIn(directory);
        for (let above = dirname(directory); own === undefined && above.startsWith(root) && above !== root && !above.endsWith('node_modules'); above = dirname(above)) {
            own = licenceIn(above);
            manifest = manifestIn(above) ?? manifest;
        }
        const name = String(manifest.name);
        const licence = String(manifest.license ?? 'see below');
        const url = addressOf(manifest);
        const add = (key: string, entry: Entry) => entries.has(key) || entries.set(key, entry);
        const notice = join(NOTICES, `${name.replace('/', '__')}.txt`);
        const texts = [own === undefined ? '' : read(own), existsSync(notice) ? read(notice) : ''].filter((text) => text !== '');
        if (texts.length === 0) throw new Error(`${name} comes without the text of its licence (${licence}). Put it into vite/notices/${name.replace('/', '__')}.txt.`);
        add(name, { title: `${name} ${String(manifest.version)}`, licence: texts.length > 1 ? `${licence}, and more below` : licence, url, text: texts.join('\n\n') });
        if (nearest !== undefined && nearest !== own) add(nearest, { title: `${relative(directory, dirname(nearest))}/ of ${name}`, licence: read(nearest).split('\n')[0]!, url, text: read(nearest) });
        for (const program of programsIn(dirname(file), name)) add(program.title, program);
    }
    return [...entries.values()].sort((a, b) => a.title.localeCompare(b.title, 'en'));
}

const RULE = '='.repeat(40);

export function libraryList(entries: readonly Entry[], licence: string): string {
    const shown = new Map<string, string>();
    const part = (title: string, url: string, text: string) => {
        const before = shown.get(text);
        shown.set(text, before ?? title);
        return `\n${RULE}\n${title}\n${url === '' ? '' : `${url}\n`}${RULE}\n\n${before === undefined ? text : `The same text as under ${before}.`}\n`;
    };
    return [
        'The libraries in the page of Tombs Nexus\n\nTombs Nexus is under the GNU General Public License, version 3, whose text is the\nfirst below. The page contains the works after it, each under its own licence.\n\n',
        ...entries.map((entry) => `${entry.title}: ${entry.licence}\n`),
        part('Tombs Nexus', 'https://github.com/goldfish-g/trx-suite', licence),
        ...entries.map((entry) => part(entry.title, entry.url, entry.text)),
    ].join('');
}

/** `collect` goes into the workers' builds, which come before the page's own; `write` into the page's. */
export function libraries(root: string): { collect(): Plugin; write(): Plugin } {
    const files = new Set<string>();
    const clean = (id: string) => id.replace(/^\0/, '').replace(/[?#].*$/, '');
    const collect: Plugin['generateBundle'] = function (_options, bundle) {
        const add = (id: string) => id.startsWith('/') && existsSync(id) && files.add(id);
        // Styles leave no code behind in a chunk, so they are taken from all there is.
        for (const id of this.getModuleIds()) if (clean(id).endsWith('.css')) add(clean(id));
        for (const part of Object.values(bundle)) {
            if (part.type === 'chunk') for (const [id, { renderedLength }] of Object.entries(part.modules)) renderedLength > 0 && add(clean(id));
            else for (const name of part.originalFileNames) add(resolve(root, clean(name)));
        }
    };
    return {
        collect: () => ({ name: 'trx-suite:libraries-of-workers', apply: 'build', generateBundle: collect }),
        write: () => ({
            name: 'trx-suite:libraries',
            apply: 'build',
            generateBundle(options, bundle, isWrite) {
                collect.call(this, options, bundle, isWrite);
                this.emitFile({ type: 'asset', fileName: 'LIBRARIES.txt', source: libraryList(entriesOf(files, resolve(root)), read(join(root, 'LICENSE'))) });
            },
        }),
    };
}
