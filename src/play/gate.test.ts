// The start screen before a game, drawn as a page has it.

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

const gate = (newerInCloud: boolean) =>
    renderToStaticMarkup(createElement(Overlay, { state: { kind: 'gate', newerInCloud, pass: () => {} }, notice: null, rootRef: { current: null } }));

it('says that newer saves are still in the cloud, and only then', () => {
    expect(gate(true)).toContain('Newer saves are still in the cloud.');
    expect(gate(false)).toContain('Start');
    expect(gate(false)).not.toContain('cloud');
});
