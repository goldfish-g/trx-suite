import { beforeEach, expect, it, vi } from 'vitest';
import { parseWav } from './wav';

/** What happened to the element and to its place in the sound graph, in order. */
let steps: string[] = [];
let element: FakeElement;

class FakeElement extends EventTarget {
    loop = false;
    paused = true;
    currentTime = 0;
    #src = '';
    constructor() {
        super();
        element = this;
    }
    get src() {
        return this.#src;
    }
    set src(url: string) {
        this.#src = url;
        steps.push('file');
    }
    removeAttribute() {
        this.#src = '';
        steps.push('no file');
    }
    load() {}
    pause() {
        this.paused = true;
    }
    play() {
        this.paused = false;
        return Promise.resolve();
    }
}

const gain = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });
const node = (name: string) => ({
    gain: gain(),
    connect(to: { name: string }) {
        if (name === 'element') steps.push(`into ${to.name}`);
        return to;
    },
    disconnect: () => steps.push('out'),
    getFloatTimeDomainData() {},
    name,
});

class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = node('speakers');
    createGain = () => node('gain');
    createAnalyser = () => ({ ...node('analyser'), fftSize: 0 });
    createMediaElementSource = vi.fn(() => node('element'));
}

const theme = (key: string) => ({ key, load: () => Promise.resolve(new Blob([key])) });
const loaded = () => element.dispatchEvent(new Event('loadedmetadata'));
const shown = async (music: typeof import('./music'), key: string) => {
    music.showTheme(theme(key));
    await vi.waitFor(() => expect(steps.at(-1)).toBe('file'));
};

beforeEach(() => {
    vi.resetModules();
    steps = [];
    vi.stubGlobal('window', { AudioContext: FakeContext });
    vi.stubGlobal('document', { hidden: false });
    vi.stubGlobal('Audio', FakeElement);
});

it('starts the sound on silence of as many channels as the themes', async () => {
    const make = vi.spyOn(URL, 'createObjectURL');
    await import('./music');
    const silence = parseWav(new Uint8Array(await (make.mock.calls[0]![0] as Blob).arrayBuffer()));
    expect(silence).toMatchObject({ format: 1, channels: 2, rate: 22050, dataSize: 2205 * 2 * 2 });
});

it('takes a theme into the sound graph once its file has loaded, and out before the next one comes', async () => {
    const music = await import('./music');
    await shown(music, 'tr1');
    expect(steps).not.toContain('into analyser');
    loaded();
    expect(steps.at(-1)).toBe('into analyser');
    steps = [];
    element.paused = true;
    await shown(music, 'tr2');
    // Out first, whatever happens to the element after that.
    expect(steps[0]).toBe('out');
    expect(steps).not.toContain('into analyser');
    loaded();
    expect(steps.at(-1)).toBe('into analyser');
});

it('leaves a file that does not load out of it, and takes the next one in', async () => {
    const music = await import('./music');
    await shown(music, 'broken');
    element.dispatchEvent(new Event('error'));
    expect(steps).not.toContain('into analyser');
    await shown(music, 'tr2');
    loaded();
    expect(steps.at(-1)).toBe('into analyser');
});
