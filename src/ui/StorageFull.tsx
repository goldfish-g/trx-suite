import { useStorageFull } from '../lib/mend';

export const STORAGE_FULL = 'Storage is full. Waiting for room.';

/** One line over the menu for as long as the device is too full to open the library. */
export function StorageFull() {
    const full = useStorageFull((storage) => storage.full);
    return (
        <div className="storage-full" role="status">
            {full && <p className="play__note play__note--error">{STORAGE_FULL}</p>}
        </div>
    );
}
