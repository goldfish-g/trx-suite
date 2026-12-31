// TombEngine's converter, ten-convert, for the page: 'ten-converter', as
// src/ten/convert/ten-converter.d.ts describes it. It is a project of its
// own, the submodule ten-converter/, unless $TEN_CONVERTER names another folder.
// Built without it, the app offers none of TombEngine's games. Its one
// dependency, mediabunny, is among this app's own, as a submodule installs none.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const ID = 'ten-converter';
const CHANGES_ID = 'ten-converter/changes';
const OWN_ENGINE_ID = 'ten-converter/own-engine';
const NEWER_ENGINE_ID = 'ten-converter/newer-engine';
const SHOWS_ID = 'ten-converter/shows';

const ABSENT = `
export class UnplayableGameError extends Error {}
export async function convertGame() { throw new Error('This build has no converter for TombEngine.'); }
export const sizeFromHead = async (head, size) => size;
`;

/** The page's lists use it, so it comes without the rest. */
const changes = (root: string | null) => (root === null ? 'export const gainsFrom = () => false;' : `export { gainsFrom } from '${root}/src/changes.ts';`);

/** What a game asks before it starts, without the rest too. */
const ownEngine = (root: string | null) => (root === null ? "export const OWN_ENGINE = ''; export const needsOwnEngine = () => false;" : `export { needsOwnEngine, OWN_ENGINE } from '${root}/src/own-engine.ts';`);
const newerEngine = (root: string | null) =>
    root === null ? "export const NEWER_ENGINE = ''; export const needsNewerEngine = async () => false;" : `export { needsNewerEngine, NEWER_ENGINE } from '${root}/src/newer-engine.ts';`;

/** What the page does for the worker that converts: it tries films. */
const shows = (root: string | null) => (root === null ? 'export const showsVideo = async () => false;' : `export { showsVideo } from '${root}/src/video/shows.ts';`);

/** Its large parts load only when a game needs them: most need neither the shader compiler nor the video codec. */
const present = (root: string) => `
import { convertGame as convert, UnplayableGameError } from '${root}/src/game.ts';
import { loadShaderPack, ShaderCompiler } from '${root}/src/shaders/index.ts';
import shaderHistory from '${root}/data/shader-history.json.gz?url';
export { sizeFromHead } from '${root}/src/video/index.ts';
export { UnplayableGameError };
const parts = {
    shaderPack: async () => {
        const response = await fetch(shaderHistory);
        if (!response.ok) throw new Error('The shader history could not be loaded: ' + response.status);
        return loadShaderPack(new Uint8Array(await response.arrayBuffer()));
    },
    shaderCompiler: async () => new ShaderCompiler(await (await import('${root}/wasm/tenshaderc.mjs')).default()),
    tenVideo: async () => (await import('${root}/wasm/tenvideo.mjs')).default(),
};
export const convertGame = (archive, hooks) => convert(archive, { ...parts, ...hooks });
`;

/** Without the parts for shaders and films, for the server's checker, which passes those over. */
const bare = (root: string) => `
export { convertGame, UnplayableGameError } from '${root}/src/game.ts';
export { sizeFromHead } from '${root}/src/video/index.ts';
`;

export function tenConverterRoot(appRoot: string): string | null {
    const root = resolve(appRoot, process.env.TEN_CONVERTER?.trim() || 'ten-converter');
    return existsSync(`${root}/package.json`) ? root : null;
}

/** The converter's version, raised by hand with each change to what it makes. */
export function tenConverterVersion(root: string | null): string | null {
    if (root === null) return null;
    const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')) as { version?: string };
    if (version === undefined) throw new Error(`${root}/package.json gives no version.`);
    return version;
}

export function tenConverter(root: string | null, { withParts = true } = {}): Plugin {
    const converter = root === null ? ABSENT : withParts ? present(root) : bare(root);
    return {
        name: 'trx-suite:ten-converter',
        enforce: 'pre',
        resolveId: (source) => ([ID, CHANGES_ID, OWN_ENGINE_ID, NEWER_ENGINE_ID, SHOWS_ID].includes(source) ? `\0${source}` : null),
        load(id) {
            if (id === `\0${CHANGES_ID}`) return changes(root);
            if (id === `\0${OWN_ENGINE_ID}`) return ownEngine(root);
            if (id === `\0${NEWER_ENGINE_ID}`) return newerEngine(root);
            if (id === `\0${SHOWS_ID}`) return shows(root);
            return id === `\0${ID}` ? converter : null;
        },
    };
}
