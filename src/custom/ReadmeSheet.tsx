// What the author of a TombEngine game wrote for its players: the readme, and
// whatever else came with it.

import { useEffect, useState } from 'react';
import type { TenGameData } from '../gamedata/types';
import { describeError } from '../menu/actions';
import { documentName, readDocument, type ShownDocument } from '../ten/documents';
import { GameText } from '../ui/GameText';
import { ExternalIcon } from '../ui/icons';
import { TextSheet } from '../ui/TextSheet';

export function ReadmeSheet({ record, onClose }: { record: TenGameData; onClose(): void }) {
    const documents = record.documents ?? [];
    const [path, setPath] = useState(documents[0]!);
    const [shown, setShown] = useState<ShownDocument | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let gone = false;
        let url: string | null = null;
        setShown(null);
        setError(null);
        readDocument(record, path).then(
            (found) => {
                if (found !== undefined && 'url' in found) url = found.url;
                if (gone) return url === null ? undefined : URL.revokeObjectURL(url);
                if (found === undefined) setError('This file is missing.');
                else setShown(found);
            },
            (problem: unknown) => gone || setError(describeError(problem)),
        );
        return () => {
            gone = true;
            // Not at once: the browser may still be opening it.
            if (url !== null) setTimeout(URL.revokeObjectURL, 60_000, url);
        };
        // The record changes with the game's progress and its profiles; its files do not.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [record.id, record.filesIn, path]);

    return (
        <TextSheet title={record.name} eyebrow="Readme" onClose={onClose}>
            {documents.length > 1 ? (
                <div className="choices readme__names" role="radiogroup" aria-label="Files">
                    {documents.map((each) => (
                        <button key={each} className={`choice ${each === path ? 'choice--on' : ''}`} role="radio" aria-checked={each === path} onClick={() => setPath(each)}>
                            {documentName(each)}
                        </button>
                    ))}
                </div>
            ) : null}
            {error !== null ? <p className="notice notice--error">{error}</p> : null}
            {shown === null ? null : 'text' in shown ? (
                <div className="readme">{shown.text}</div>
            ) : (
                <a className="button" href={shown.url} target="_blank" rel="noopener" download={/\.pdf$/i.test(path) ? undefined : documentName(path)}>
                    <ExternalIcon />
                    <GameText text={`Open ${documentName(path)}`} />
                </a>
            )}
        </TextSheet>
    );
}
