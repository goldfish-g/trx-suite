// The notices of the libraries inside the engines. Each build has them beside it in
// LIBRARIES.txt, as several of their licences want them to go along with every copy.

import { loadEngineVersions, loadTenEngineVersions } from './versions';

async function noticesOf(engines: string, versions: () => Promise<string[]>): Promise<string | null> {
    try {
        const [newest] = await versions();
        if (newest === undefined) return null;
        const response = await fetch(`${engines}/${newest}/LIBRARIES.txt`);
        return response.ok ? (await response.text()).trimEnd() : null;
    } catch {
        return null;
    }
}

/** What the newest build of TRX has, and with `ten` TombEngine's too. A build from before the file has none. */
export async function libraryNotices(ten: boolean): Promise<string[]> {
    const notices = await Promise.all([noticesOf('/engines', loadEngineVersions), ten ? noticesOf('/ten-engines', loadTenEngineVersions) : null]);
    return notices.filter((text) => text !== null);
}
