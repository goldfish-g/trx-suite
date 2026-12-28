import { useStorageFull } from '../lib/mend';

/** What to tell the player for as long as the device is too full to open the library, or null. */
export function useStorageFullNote(): string | null {
    const { full, restart } = useStorageFull();
    if (!full) return null;
    return restart ? 'Storage is full. Make room, then restart your browser.' : 'Storage is full. Waiting for room.';
}

/** The same as one line over the menu. */
export function StorageFull() {
    const note = useStorageFullNote();
    return (
        <div className="storage-full" role="status">
            {note !== null && <p className="play__note play__note--error">{note}</p>}
        </div>
    );
}
