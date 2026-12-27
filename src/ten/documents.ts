// The readme and other documents a game's author gave it, which its converter
// keeps under Documents/ among the game's files. Texts are shown as they are;
// what else there is opens in the program for it.

import { getGameDataFile } from '../gamedata/store';
import type { TenGameData } from '../gamedata/types';

const FOLDER = 'documents/';

/** Whether a file of a game is for the player, not for the engine. */
export const isDocument = (path: string) => path.toLowerCase().startsWith(FOLDER);

export const documentName = (path: string) => path.slice(FOLDER.length);

export type ShownDocument = { text: string } | { url: string };

/** One of a game's documents, to show: its text, or an address where it opens. Undefined when it is gone. */
export async function readDocument(record: TenGameData, path: string): Promise<ShownDocument | undefined> {
    const blob = record.filesIn === undefined ? undefined : await getGameDataFile(record.filesIn, path);
    if (blob === undefined) return undefined;
    if (/\.(?:txt|md)$/i.test(path)) return { text: decodeText(await blob.arrayBuffer()) };
    // Never opened as a page: its scripts would run as this app's.
    if (/\.html?$/i.test(path)) return { text: textOfPage(decodeText(await blob.arrayBuffer())) };
    const type = /\.pdf$/i.test(path) ? 'application/pdf' : 'application/octet-stream';
    return { url: URL.createObjectURL(new Blob([blob], { type })) };
}

/** Text of unknown encoding: Unicode where it says so or reads as such, else what Windows used in the west. */
export function decodeText(bytes: ArrayBuffer): string {
    const [first, second] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
    if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}

/** What is only there to use the page with. */
const LEFT_OUT = 'script, style, noscript, template, nav, button, select, body > a[href^="#"]';

const BLOCKS = 'address, article, blockquote, div, dl, dt, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, p, pre, section, table, tr, ul, ol';

/** What a page says, without what it looks like. */
export function textOfPage(html: string): string {
    const page = new DOMParser().parseFromString(html, 'text/html');
    for (const element of page.querySelectorAll(LEFT_OUT)) element.remove();
    const walker = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.parentElement?.closest('pre') == null) node.textContent = node.textContent!.replace(/\s+/g, ' ');
    }
    for (const line of page.querySelectorAll('br')) line.replaceWith('\n');
    for (const block of page.querySelectorAll(BLOCKS)) {
        block.before('\n');
        block.append('\n');
        if (/^(?:H\d|P|TABLE|UL|OL)$/.test(block.tagName)) block.append('\n');
    }
    return page.body.textContent!
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
