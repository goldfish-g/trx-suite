// Adds a custom level from files on the device: a zip, RAR or tar archive, level
// files, or a folder. Levels made for the original games or an older engine
// are converted for TRX as they come in.

import { useState } from 'react';
import type { CloudLevel } from '../../shared/cloud.ts';
import { detectCustomLevel } from '../games/detect';
import type { GameDataRecord } from '../gamedata/types';
import { useLibrary } from '../library/store';
import { describeDetection, describeError, inspectPicked, type PickedFiles } from '../menu/actions';
import { FilePicker } from '../menu/FilePicker';
import { GameText } from '../ui/GameText';
import { Sheet } from '../ui/Sheet';
import { addLevelFromFiles, matchCloudLevel, type CloudMatch } from './actions';
import { useTenOffered } from '../ten/offered';
import { loneLevelNotice, originalGameNotice } from './labels';

interface Props {
    /** A level added from files that only the cloud has, to bring back with the same files. */
    cloud?: CloudLevel;
    onClose(): void;
    onAdded(record: GameDataRecord): void;
}

export function AddLevelSheet({ cloud, onClose, onAdded }: Props) {
    const { gamedata } = useLibrary();
    const tenOffered = useTenOffered();
    const [picked, setPicked] = useState<PickedFiles | null>(null);
    const [match, setMatch] = useState<CloudMatch>('name');
    const [level, setLevel] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const inspect = async (files: File[], fromFolder: boolean) => {
        setBusy(true);
        setError(null);
        setPicked(null);
        try {
            const result = await inspectPicked(files, fromFolder, detectCustomLevel);
            setMatch(cloud === undefined ? 'name' : await matchCloudLevel(result, cloud));
            setPicked(result);
            setLevel(result.detection.kind === 'level' ? (result.detection.levels[0] ?? '') : '');
        } catch (problem) {
            setError(describeError(problem));
        } finally {
            setBusy(false);
        }
    };

    const add = async () => {
        if (picked === null) return;
        setBusy(true);
        setError(null);
        try {
            onAdded(await addLevelFromFiles(picked, level || undefined, cloud && { level: cloud, match }));
        } catch (problem) {
            setError(describeError(problem));
            setBusy(false);
        }
    };

    const detection = picked?.detection;
    const addable =
        match === 'same' ||
        detection?.kind === 'custom' ||
        detection?.kind === 'level' ||
        detection?.kind === 'convert' ||
        (detection?.kind === 'ten' && tenOffered);
    // Converted levels fetch what they use of the original game as they come in; only a level file that plays as it is leans on it.
    const loneEngine =
        match === 'same' && cloud !== undefined
            ? cloud.layout === 'level' ? (cloud.engine ?? null) : null
            : detection?.kind === 'level' && detection.asTheyAre.includes(level) ? detection.engine : null;
    const original = detection?.kind === 'game' ? detection.game : null;
    const hasBase =
        loneEngine === null || gamedata.some((record) => record.layout === 'game' && record.mod === `tr${loneEngine}` && record.status === 'ready');

    return (
        <Sheet title="Add a custom level" eyebrow="From your device" onClose={onClose}>
            <section className="sheet__section">
                {cloud?.source.kind === 'upload' ? (
                    <p className="sheet__text">
                        “{cloud.name}” was added from {cloud.source.name}. Pick the same files here, and it comes back with its saves.
                    </p>
                ) : (
                    <p className="sheet__text">
                        Pick a level’s zip or RAR archive, its folder or a level file. TRX packages, levels made for the original games and
                        levels made for older engines all work: the TRX Level Converter turns them into packages of the current TRX as they come in.
                    </p>
                )}
                <FilePicker disabled={busy} onPick={(files, fromFolder) => void inspect(files, fromFolder)} />
                {busy && picked === null ? <p className="sheet__text sheet__text--quiet">Reading the files…</p> : null}
                {picked !== null && detection !== undefined ? (
                    <div className="card">
                        <p className="card__title">{picked.name}</p>
                        <p className="sheet__text">
                            {match === 'same' ? `This is “${cloud?.name}” from your cloud, and it comes back as it was.` : describeDetection(detection)}
                        </p>
                        {match === 'other' && addable ? (
                            <p className="notice">
                                These files do not match “{cloud?.name}” in your cloud, so they come in as a level of their own. Its saves stay in
                                the cloud.
                            </p>
                        ) : null}
                        {detection.kind === 'level' && detection.levels.length > 1 && match !== 'same' ? (
                            <div className="field">
                                <span className="field__label">Level to start</span>
                                <div className="choices" role="radiogroup" aria-label="Level to start">
                                    {detection.levels.map((path) => (
                                        <button
                                            key={path}
                                            className={`choice ${path === level ? 'choice--on' : ''}`}
                                            role="radio"
                                            aria-checked={path === level}
                                            onClick={() => setLevel(path)}
                                        >
                                            <GameText text={path.slice(path.lastIndexOf('/') + 1)} />
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                        {!hasBase && loneEngine !== null ? <p className="notice">{loneLevelNotice(loneEngine)}</p> : null}
                        {original !== null ? (
                            <p className="notice">
                                {originalGameNotice(
                                    original,
                                    gamedata.some((record) => record.layout === 'game' && record.mod === original.mod && record.status !== 'failed'),
                                )}
                            </p>
                        ) : null}
                        <div className="sheet__actions">
                            {addable ? (
                                <button className="button button--primary" data-autofocus disabled={busy} onClick={() => void add()}>
                                    <GameText text={loneEngine !== null || match === 'same' ? 'Add to my levels' : 'Convert and add'} />
                                </button>
                            ) : null}
                            <button className="button button--quiet" onClick={() => setPicked(null)}>
                                <GameText text="Cancel" />
                            </button>
                        </div>
                    </div>
                ) : null}
                {error !== null ? <p className="notice notice--error">{error}</p> : null}
            </section>
        </Sheet>
    );
}
