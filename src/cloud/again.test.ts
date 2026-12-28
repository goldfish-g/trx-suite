import { expect, it, vi } from 'vitest';
import { useAccount } from '../account/store';
import { CloudUnreachableError, fetchCloudIndex } from './api';
import { startCloudSync, useCloud } from './sync';

// The account store listens to the page as it loads.
vi.hoisted(() => vi.stubGlobal('window', new EventTarget()));
vi.mock('./api', async (original) => ({ ...(await original<typeof import('./api')>()), fetchCloudIndex: vi.fn() }));

it('syncs by itself once a server that did not answer does', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.mocked(fetchCloudIndex).mockRejectedValue(new CloudUnreachableError());
    useAccount.setState({ online: true, me: { accounts: [{ provider: 'steam', id: '1' }] } as never });
    startCloudSync();
    await vi.waitFor(() => expect(useCloud.getState().status).toBe('offline'));
    expect(useAccount.getState().online).toBe(false);
    const asked = vi.mocked(fetchCloudIndex).mock.calls.length;
    useAccount.setState({ online: true });
    await vi.waitFor(() => expect(vi.mocked(fetchCloudIndex).mock.calls.length).toBeGreaterThan(asked));
});
