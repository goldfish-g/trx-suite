// The start screen before a game, and what is there when it does not start, drawn as a page has them.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

// The menus' stores listen to the page as they load.
vi.hoisted(() => {
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('matchMedia', () => new EventTarget());
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

const { Overlay } = await import('./PlayScreen');

type State = Parameters<typeof Overlay>[0]['state'];
const drawn = (state: State) => renderToStaticMarkup(createElement(Overlay, { state, notice: null, rootRef: { current: null } }));
const gate = (newerInCloud: boolean) => drawn({ kind: 'gate', newerInCloud, pass: () => {} });

it('says that newer saves are still in the cloud, and only then', () => {
    expect(gate(true)).toContain('Newer saves are still in the cloud.');
    expect(gate(false)).toContain('Start');
    expect(gate(false)).not.toContain('cloud');
});

it('offers to try again only where that can help', () => {
    expect(drawn({ kind: 'error', message: 'No connection.' })).toContain('Try again');
    const final = drawn({ kind: 'error', message: 'It needs its own engine.', final: true });
    expect(final).toContain('It needs its own engine.');
    expect(final).toContain('Back to the menu');
    expect(final).not.toContain('Try again');
});
