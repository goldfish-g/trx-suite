import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entriesOf, libraryList } from './libraries.ts';

let root: string;
const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
};
const at = (...paths: string[]) => paths.map((path) => join(root, path));

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'libraries-'));
    put('package.json', '{"name":"page","version":"2.0.0"}');
    put('src/main.ts', '');
    put('node_modules/react/package.json', '{"name":"react","version":"19.0.0","license":"MIT","repository":{"url":"git+https://github.com/facebook/react.git"}}');
    put('node_modules/react/LICENSE', 'MIT License\r\n\r\nCopyright (c) Meta\r\n');
    put('node_modules/react/cjs/react.js', '');
    // Says what kind of files it holds, and is no package of its own.
    put('node_modules/react/esm/package.json', '{"type":"module"}');
    put('node_modules/react/esm/react.js', '');
    put('node_modules/bare/package.json', '{"name":"bare","version":"1.0.0","license":"MIT"}');
    put('node_modules/bare/index.js', '');
    put('converter/package.json', '{"name":"converter","version":"1.0.0","license":"GPL-3.0-only"}');
    put('converter/LICENSE', 'the GPL');
    put('converter/server/package.json', '{"name":"converter-server","version":"0.1.0"}');
    put('converter/server/src/index.ts', '');
    put('ten/package.json', '{"name":"ten","version":"1.4.0","license":"GPL-3.0-only","repository":"github:someone/ten"}');
    put('ten/LICENSE', 'the GPL');
    put('ten/data/LICENSE', 'not for sale');
    put('ten/data/history.gz', '');
    put('ten/wasm/README.md', '| `video` | Films | [FFmpeg](https://ffmpeg.org) 8.0.3, `8ae0b34`: its decoders | [LGPL-2.1 or later](licenses/FFmpeg.txt) |');
    put('ten/wasm/licenses/FFmpeg.txt', 'the LGPL');
    put('ten/wasm/video.mjs', '');
});
afterAll(() => rmSync(root, { recursive: true }));

const told = (entries: ReturnType<typeof entriesOf>) => entries.map(({ title, licence, text }) => [title, licence, text]);

describe('entriesOf', () => {
    it('names a package once, with its licence, and not the page itself', () => {
        const entries = entriesOf(at('src/main.ts', 'node_modules/react/cjs/react.js', 'node_modules/react/esm/react.js'), root);
        expect(entries).toEqual([{ title: 'react 19.0.0', licence: 'MIT', url: 'https://github.com/facebook/react', text: 'MIT License\n\nCopyright (c) Meta' }]);
    });

    it('takes a part of a project for the project', () => {
        expect(told(entriesOf(at('converter/server/src/index.ts'), root))).toEqual([['converter 1.0.0', 'GPL-3.0-only', 'the GPL']]);
    });

    it('names what a folder has another licence for, and the programs in it', () => {
        expect(told(entriesOf(at('ten/data/history.gz', 'ten/wasm/video.mjs'), root))).toEqual([
            ['data/ of ten', 'not for sale', 'not for sale'],
            ['FFmpeg 8.0.3, 8ae0b34, in ten', 'LGPL-2.1 or later', 'the LGPL'],
            ['ten 1.4.0', 'GPL-3.0-only', 'the GPL'],
        ]);
    });

    it('stops the build at a package without the text of its licence', () => {
        expect(() => entriesOf(at('node_modules/bare/index.js'), root)).toThrow('bare comes without the text of its licence');
    });
});

describe('libraryList', () => {
    it('writes a text that several have once', () => {
        const list = libraryList(entriesOf(at('converter/server/src/index.ts', 'ten/wasm/video.mjs'), root), 'the GPL');
        expect(list).toContain('converter 1.0.0: GPL-3.0-only\n');
        expect(list.match(/^the GPL$/gm)).toHaveLength(1);
        expect(list).toContain('The same text as under Tombs Nexus.');
    });
});
