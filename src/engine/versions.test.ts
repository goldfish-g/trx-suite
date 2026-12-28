// The engine builds the server offers, and the one a profile plays.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function withOffered(list: string[], online = true, data?: Record<string, string>) {
    vi.resetModules();
    vi.stubGlobal('navigator', { onLine: online });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ versions: list, data })));
    return import('./versions');
}

describe('engine versions', () => {
    beforeEach(() => vi.unstubAllGlobals());
    afterEach(() => vi.unstubAllGlobals());

    it('orders builds by the TRX release and the commits after it, newest first', async () => {
        const { loadEngineVersions } = await withOffered(['1.5.0', '1.12', '1.12-17-g319a4c2', '1.12-3-gabcdef0', '1.11.1']);
        expect(await loadEngineVersions()).toEqual(['1.12-17-g319a4c2', '1.12-3-gabcdef0', '1.12', '1.11.1', '1.5.0']);
    });

    it('keeps a profile on its build while the server offers it', async () => {
        const { offeredEngine } = await withOffered(['1.12-17-g319a4c2', '1.5.0']);
        expect(await offeredEngine('1.5.0')).toBe('1.5.0');
    });

    it('moves a profile whose build the server no longer offers onto the newest', async () => {
        const { offeredEngine } = await withOffered(['1.12-3-gabcdef0', '1.12-17-g319a4c2']);
        expect(await offeredEngine('1.5.0')).toBe('1.12-17-g319a4c2');
    });

    it('leaves a profile on its build offline, where the browser may still hold it', async () => {
        const { offeredEngine } = await withOffered(['1.12-17-g319a4c2'], false);
        expect(await offeredEngine('1.5.0')).toBe('1.5.0');
    });

    it('keeps the files of the builds in use, and of anything that is no TRX build', async () => {
        vi.stubGlobal('location', { href: 'https://tombs.test/' });
        vi.stubGlobal('localStorage', undefined);
        const { staysStored } = await import('./versions');
        const stays = (path: string) => staysStored(`https://tombs.test${path}`, '1.13', ['1.13-13-g1b5bbf2']);
        expect(stays('/engines/1.13/TRX.wasm')).toBe(true);
        expect(stays('/engines/1.13-13-g1b5bbf2/TRX.data')).toBe(true);
        expect(stays('/engines/1.12/TRX.data')).toBe(false);
        expect(stays('/ten-engines/2.0.2-5/TombEngine.wasm')).toBe(true);
    });
});

describe('the data file two builds share', () => {
    const kept = new Map<string, string>();
    beforeEach(() => {
        kept.clear();
        vi.stubGlobal('location', { href: 'https://tombs.example/play/1' });
        vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('comes from the older build\'s address, the program from its own', async () => {
        const { loadEngineVersions, dataBuildOf, engineAddresses } = await withOffered(['1.13-27'], true, { '1.13-27': '1.13-23' });
        await loadEngineVersions();
        expect(dataBuildOf('1.13-27')).toBe('1.13-23');
        expect(engineAddresses('1.13-27')).toEqual(['https://tombs.example/engines/1.13-27/', 'https://tombs.example/engines/1.13-23/TRX.data']);
    });

    it('is each build\'s own where the manifest names no other', async () => {
        const { loadEngineVersions, dataBuildOf } = await withOffered(['1.13-27', '1.13-23']);
        await loadEngineVersions();
        expect(dataBuildOf('1.13-27')).toBe('1.13-27');
        expect(dataBuildOf('1.13-23')).toBe('1.13-23');
    });

    it('is known offline too, and once the server offers other builds', async () => {
        await (await withOffered(['1.13-27'], true, { '1.13-27': '1.13-23' })).loadEngineVersions();
        expect((await withOffered([], false)).dataBuildOf('1.13-27')).toBe('1.13-23');
        const later = await withOffered(['1.14'], true, { '1.14': '1.14-pre' });
        await later.loadEngineVersions();
        expect(later.dataBuildOf('1.13-27')).toBe('1.13-23');
        expect(later.dataBuildOf('1.14')).toBe('1.14-pre');
    });
});
