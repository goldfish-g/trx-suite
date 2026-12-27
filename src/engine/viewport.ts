import type { TrxEngine } from './types';

/**
 * Tells the engine when the visible part of the page changes, as with an
 * on-screen keyboard. The window's own resize event reaches it anyway, and
 * must not be passed on: syncViewport sends the window that same event, so it
 * would go round until the browser breaks off in the middle of the engine.
 */
export function followViewport(engine: Pick<TrxEngine, 'syncViewport'>): () => void {
    const viewport = window.visualViewport;
    const onResize = () => engine.syncViewport();
    viewport?.addEventListener('resize', onResize);
    return () => viewport?.removeEventListener('resize', onResize);
}
