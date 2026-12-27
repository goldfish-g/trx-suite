import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SaveNote } from './SaveNote';

const text = (props: Parameters<typeof SaveNote>[0]) => renderToStaticMarkup(createElement(SaveNote, props)).replace(/<[^>]*>/g, '');

it('says that a game still saves, unless there is news of a save', () => {
    expect(text({ news: null, saving: false })).toBe('');
    expect(text({ news: null, saving: true })).toBe('Saving…');
    expect(text({ news: { kind: 'lost' }, saving: true })).toBe('Save not kept.');
});
