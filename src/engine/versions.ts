// The engine builds the server offers, listed in /engines/manifest.json, and
// TombEngine's in /ten-engines/manifest.json. The lists are remembered, so
// profiles can still be made offline from a build the browser already holds.

const DATA_KEY = 'trx-suite:engine-data';

/**
 * Builds are named as TRX names its own version (tools/get_version): a
 * release, "1.12", or a development build after one, "1.12-17-g319a4c2",
 * 17 commits later. The numbers order them; the commit at the end does not.
 * TombEngine's are named the same way.
 */
function compareDescending(a: string, b: string): number {
    const pa = a.split(/[.-]/).map((part) => parseInt(part, 10) || 0);
    const pb = b.split(/[.-]/).map((part) => parseInt(part, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const difference = (pb[i] ?? 0) - (pa[i] ?? 0);
        if (difference !== 0) return difference;
    }
    return 0;
}

function remembered(cacheKey: string): string[] | null {
    try {
        const list = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as unknown;
        return Array.isArray(list) && list.length > 0 ? list.filter((v): v is string => typeof v === 'string') : null;
    } catch {
        return null;
    }
}

/** The builds whose TRX.data is an older build's, as the manifest lists them: see dataBuildOf. */
let dataBuilds: Record<string, string> | null = null;

function knownDataBuilds(): Record<string, string> {
    if (dataBuilds !== null) return dataBuilds;
    try {
        const kept = JSON.parse(localStorage.getItem(DATA_KEY) ?? 'null') as unknown;
        dataBuilds = kept !== null && typeof kept === 'object' ? (kept as Record<string, string>) : {};
    } catch {
        dataBuilds = {};
    }
    return dataBuilds;
}

/** Adds to what is known already: a build the server no longer offers may still have to start offline. */
function learnDataBuilds(listed: unknown): void {
    if (listed === null || typeof listed !== 'object') return;
    dataBuilds = { ...knownDataBuilds(), ...(listed as Record<string, string>) };
    try {
        localStorage.setItem(DATA_KEY, JSON.stringify(dataBuilds));
    } catch {
        // Not remembered; fine while online.
    }
}

/**
 * The build at whose address a build's TRX.data lies: its own, or an older
 * one's where the manifest says that both have the same file. A player who
 * has the older build then downloads only the new program, 34 MB of 385. The
 * file is never copied or renamed, so it belongs to the address it came from,
 * for the way back to the older build too. scripts/offer-engine.mjs writes the
 * manifest, once it has compared the files byte for byte.
 */
export function dataBuildOf(version: string): string {
    const other = knownDataBuilds()[version];
    return typeof other === 'string' ? other : version;
}

/** What the addresses of everything a build plays from begin with. */
export function engineAddresses(version: string): string[] {
    return [`/engines/${version}/`, `/engines/${dataBuildOf(version)}/TRX.data`].map((path) => new URL(path, location.href).href);
}

async function fetchVersions(manifestUrl: string, cacheKey: string): Promise<string[]> {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(manifestUrl, { cache: 'no-store' });
            if (!response.ok) throw new Error(`the server answered ${response.status}`);
            const body = (await response.json()) as { versions?: unknown; data?: unknown };
            const list = (Array.isArray(body.versions) ? body.versions : [])
                .filter((v): v is string => typeof v === 'string')
                .sort(compareDescending);
            learnDataBuilds(body.data);
            try {
                localStorage.setItem(cacheKey, JSON.stringify(list));
            } catch {
                // Not remembered; fine while online.
            }
            return list;
        } catch (error) {
            const known = remembered(cacheKey);
            if (known !== null && (!navigator.onLine || attempt >= 2)) return known;
            if (attempt >= 4) throw error;
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
    }
}

/** The list of an engine's builds, asked for once. */
function offeredBuilds(manifestUrl: string, cacheKey: string): () => Promise<string[]> {
    let versions: Promise<string[]> | null = null;
    return () =>
        (versions ??= fetchVersions(manifestUrl, cacheKey).catch((error: unknown) => {
            versions = null;
            throw error;
        }));
}

/** The engine versions the server offers, newest first. */
export const loadEngineVersions = offeredBuilds('/engines/manifest.json', 'trx-suite:engine-versions');

/** The builds of TombEngine it offers, newest first. */
export const loadTenEngineVersions = offeredBuilds('/ten-engines/manifest.json', 'trx-suite:ten-engine-versions');

/**
 * The build a profile made with `version` plays: its own while the server
 * offers it, else the newest the server offers, since a build it no longer
 * offers would not load. Offline it keeps its own, which the browser may
 * still hold.
 */
export async function offeredEngine(version: string): Promise<string> {
    if (!navigator.onLine) return version;
    const offered = await loadEngineVersions().catch((): string[] => []);
    return offered.length === 0 || offered.includes(version) ? version : offered[0]!;
}

/**
 * Which files the app has stored stay once `version` is loaded: those of the
 * builds the server offers and of this one, and any that are not a TRX build
 * at all, such as another engine's, which this one knows nothing about.
 */
export function staysStored(url: string, version: string, offered: readonly string[]): boolean {
    return !new URL(url).pathname.startsWith('/engines/') || [...offered, version].flatMap(engineAddresses).some((address) => url.startsWith(address));
}
