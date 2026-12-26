// TombEngine's converter, ten-convert, for the page: 'ten-converter', as
// src/ten/convert/ten-converter.d.ts describes it. It is a project of its
// own, the submodule ten-converter/, unless $TEN_CONVERTER names another folder.
// Built without it, the app offers none of TombEngine's games. Its one
// dependency, mediabunny, is among this app's own, as a submodule installs none.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const ID = 'ten-converter';

const ABSENT = `
export class UnplayableGameError extends Error {}
export async function convertGame() { throw new Error('This build has no converter for TombEngine.'); }
`;

/** Its large parts load only when a game needs them: most need neither the shader compiler nor the video codec. */
const present = (root: string) => `
import { convertGame as convert, UnplayableGameError } from '${root}/src/game.ts';
import { loadShaderPack, ShaderCompiler } from '${root}/src/shaders/index.ts';
import shaderHistory from '${root}/data/shader-history.json.gz?url';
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

export function tenConverterRoot(appRoot: string): string | null {
    const root = resolve(appRoot, process.env.TEN_CONVERTER?.trim() || 'ten-converter');
    return existsSync(`${root}/package.json`) ? root : null;
}

/** The converter's version, raised by hand with each change to what it makes: games converted by another are offered anew. */
export function tenConverterVersion(root: string | null): string | null {
    if (root === null) return null;
    const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')) as { version?: string };
    if (version === undefined) throw new Error(`${root}/package.json gives no version.`);
    return version;
}

export function tenConverter(root: string | null): Plugin {
    return {
        name: 'trx-suite:ten-converter',
        enforce: 'pre',
        resolveId: (source) => (source === ID ? `\0${ID}` : null),
        load: (id) => (id === `\0${ID}` ? (root === null ? ABSENT : present(root)) : null),
    };
}
