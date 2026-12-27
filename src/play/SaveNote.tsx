import { useEffect, useState } from 'react';
import type { SaveNews } from '../engine/keeping';

/** How long the line shows. */
export const SAVE_NOTE_MS = 5000;
/** How long a game that is over may take to save before the player reads why the menu is not there. */
export const SAVING_AFTER_MS = 1500;

const TEXTS: Record<SaveNews, string> = {
    full: 'Save not kept. Storage is full.',
    lost: 'Save not kept.',
    kept: 'Save kept.',
    cloudFull: 'Cloud is full. Save kept on this device only.',
};

/**
 * One line over the game about a save that is not where it should be, or is
 * after all. It goes by itself. Else, while a game that is over still saves, that.
 */
export function SaveNote({ news, saving }: { news: { kind: SaveNews } | null; saving: boolean }) {
    const [shown, setShown] = useState(news);
    useEffect(() => {
        setShown(news);
        const timer = setTimeout(() => setShown(null), SAVE_NOTE_MS);
        return () => clearTimeout(timer);
    }, [news]);
    return (
        <div className="play__notes" role="status">
            {shown !== null && <p className={`play__note${shown.kind === 'full' || shown.kind === 'lost' ? ' play__note--error' : ''}`}>{TEXTS[shown.kind]}</p>}
            {shown === null && saving && <p className="play__note">Saving…</p>}
        </div>
    );
}
