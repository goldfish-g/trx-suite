// The server's cloud routes (server/src/cloud-routes.ts), which each kind of
// game has for itself (CLOUD_PATHS).

import type { ApiError } from '../../shared/api.ts';
import {
    CLOUD_PATHS,
    type CloudIndex,
    type CloudLevel,
    type CloudProfile,
    type CloudSaves,
    type CloudSettings,
    type PutLevelRequest,
    type PutProfileRequest,
    type PutSavesRequest,
    type SavesConflict,
} from '../../shared/cloud.ts';
import type { EngineKind } from '../../shared/kinds.ts';

export class CloudError extends Error {
    readonly status: number;
    readonly code: string;
    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

/** Someone changed the saves first; here is what they are now. */
export class SavesConflictError extends Error {
    readonly saves: CloudSaves;
    constructor(saves: CloudSaves) {
        super('The saves changed in the cloud.');
        this.saves = saves;
    }
}

/** The request never reached the server: offline, or the server is down. */
export class CloudUnreachableError extends Error {}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
        response = await fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store' });
    } catch (error) {
        if (init.signal?.aborted) throw error;
        throw new CloudUnreachableError('The server is out of reach.');
    }
    if (response.ok) return response;
    const body = (await response.json().catch(() => null)) as (ApiError & Partial<SavesConflict>) | null;
    if (response.status === 409 && body?.saves !== undefined) throw new SavesConflictError(body.saves);
    throw new CloudError(response.status, body?.error ?? 'failed', body?.message ?? `The server answered ${response.status}.`);
}

async function json<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await call(path, {
        method,
        signal,
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await response.json()) as T;
}

export function putCloudSettings(settings: CloudSettings, signal?: AbortSignal): Promise<CloudSettings> {
    return json(`${CLOUD_PATHS.trx}/settings`, 'PUT', settings, signal);
}

/** What the cloud holds of a kind of game, or null from a server that keeps none of that kind. */
export async function fetchCloudIndex(kind: EngineKind, signal?: AbortSignal): Promise<CloudIndex | null> {
    try {
        return await json<CloudIndex>(CLOUD_PATHS[kind], 'GET', undefined, signal);
    } catch (error) {
        if (error instanceof CloudError && error.status === 404) return null;
        throw error;
    }
}

export function putCloudProfile(profile: PutProfileRequest, signal?: AbortSignal): Promise<CloudProfile> {
    return json(`${CLOUD_PATHS[profile.engineKind ?? 'trx']}/profiles/${encodeURIComponent(profile.id)}`, 'PUT', profile, signal);
}

export function deleteCloudProfile(kind: EngineKind, id: string, signal?: AbortSignal): Promise<CloudIndex> {
    return json(`${CLOUD_PATHS[kind]}/profiles/${encodeURIComponent(id)}`, 'DELETE', undefined, signal);
}

export function putCloudLevel(level: PutLevelRequest, signal?: AbortSignal): Promise<CloudLevel> {
    return json(`${CLOUD_PATHS[level.engineKind ?? 'trx']}/levels/${encodeURIComponent(level.mod)}`, 'PUT', level, signal);
}

export function deleteCloudTitle(kind: EngineKind, title: string): Promise<CloudIndex> {
    return json(`${CLOUD_PATHS[kind]}/titles/${encodeURIComponent(title)}`, 'DELETE');
}

export function putCloudSaves(kind: EngineKind, profileId: string, mod: string, request: PutSavesRequest, signal?: AbortSignal): Promise<CloudSaves> {
    return json(`${CLOUD_PATHS[kind]}/saves/${encodeURIComponent(profileId)}/${encodeURIComponent(mod)}`, 'PUT', request, signal);
}

/** Sends a save file: TombEngine's gzipped, as they are large and mostly empty, where the browser can. */
export async function putCloudFile(kind: EngineKind, hash: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
    const contents = bytes as Uint8Array<ArrayBuffer>;
    const gzipped = kind === 'ten' && typeof CompressionStream !== 'undefined';
    await call(`${CLOUD_PATHS[kind]}/files/${hash}`, {
        method: 'PUT',
        signal,
        headers: { 'Content-Type': 'application/octet-stream', ...(gzipped ? { 'Content-Encoding': 'gzip' } : {}) },
        body: gzipped ? await new Response(new Blob([contents]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer() : contents,
    });
}

/** onData hears each time more of the file has come in. */
export async function fetchCloudFile(kind: EngineKind, hash: string, signal?: AbortSignal, onData?: () => void): Promise<Uint8Array> {
    const response = await call(`${CLOUD_PATHS[kind]}/files/${hash}`, { signal });
    const reader = response.body!.getReader();
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        onData?.();
        pieces.push(value);
    }
    return new Uint8Array(await new Blob(pieces).arrayBuffer());
}
