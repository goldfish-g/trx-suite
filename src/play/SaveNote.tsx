import { useEffect, useState } from 'react';
import type { SaveNews } from '../engine/keeping';

/** How long the line shows. */
export const SAVE_NOTE_MS = 5000;

const TEXTS: Record<SaveNews, string> = {
    full: 'Save not kept. Storage is full.',
    lost: 'Save not kept.',
    kept: 'Save kept.',
    cloudFull: 'Cloud is full. Save kept on this device only.',
};

/** One line over the game about a save that is not where it should be, or is after all. It goes by itself. */
export function SaveNote({ news }: { news: { kind: SaveNews } | null }) {
    const [shown, setShown] = useState(news);
    useEffect(() => {
        setShown(news);
        const timer = setTimeout(() => setShown(null), SAVE_NOTE_MS);
        return () => clearTimeout(timer);
    }, [news]);
    return (
        <div className="play__notes" role="status">
            {shown !== null && <p className={`play__note${shown.kind === 'full' || shown.kind === 'lost' ? ' play__note--error' : ''}`}>{TEXTS[shown.kind]}</p>}
        </div>
    );
}
