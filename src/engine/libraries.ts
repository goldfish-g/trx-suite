// The notices of the libraries inside the page and the engines, as several of their licences want
// them to go along with every copy: LIBRARIES.txt, which the build of the page writes
// (vite/libraries.ts), and one beside each build of an engine.

import { loadEngineVersions, loadTenEngineVersions } from './versions';

async function noticesIn(folder: () => Promise<string | null>): Promise<string | null> {
    try {
        const path = await folder();
        if (path === null) return null;
        const response = await fetch(`${path}/LIBRARIES.txt`);
        // A server without the file may answer with the page instead.
        return response.ok && response.headers.get('content-type')?.startsWith('text/plain') ? (await response.text()).trimEnd() : null;
    } catch {
        return null;
    }
}

const newest = (engines: string, versions: () => Promise<string[]>) => async () => {
    const [version] = await versions();
    return version === undefined ? null : `${engines}/${version}`;
};

/** The page's, those of the newest build of TRX, and with `ten` TombEngine's too. A build from before the file has none. */
export async function libraryNotices(ten: boolean): Promise<string[]> {
    const folders = [async () => '', newest('/engines', loadEngineVersions), ...(ten ? [newest('/ten-engines', loadTenEngineVersions)] : [])];
    return (await Promise.all(folders.map(noticesIn))).filter((text) => text !== null);
}
