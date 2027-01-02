// Keeps the page's scripts as they are when a site sits behind Cloudflare.
//
// Its Rocket Loader changes the type of every script in a page, so that they
// only run once its own script has come. The service worker keeps the page as
// it was sent, and with no connection that other script is missing: the app
// stayed black. data-cfasync="false" has a script left alone; it must stand
// before src. Elsewhere it means nothing.

import type { Plugin } from 'vite';

export function leaveScriptsAlone(html: string): string {
    return html.replace(/<script(?=[\s>])(?![^>]*\sdata-cfasync=)/g, '<script data-cfasync="false"');
}

export function ownScripts(): Plugin {
    return {
        name: 'trx-suite:own-scripts',
        apply: 'build',
        // After the build has written its own script tags.
        transformIndexHtml: { order: 'post', handler: leaveScriptsAlone },
    };
}
