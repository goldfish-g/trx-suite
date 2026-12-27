import { expect, it, vi } from 'vitest';
import { parseWav } from './wav';

it('starts the sound on silence of as many channels as the themes', async () => {
    const make = vi.spyOn(URL, 'createObjectURL');
    await import('./music');
    const silence = parseWav(new Uint8Array(await (make.mock.calls[0]![0] as Blob).arrayBuffer()));
    expect(silence).toMatchObject({ format: 1, channels: 2, rate: 22050, dataSize: 2205 * 2 * 2 });
});
