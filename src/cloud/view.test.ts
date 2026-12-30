import { describe, expect, it } from 'vitest';
import type { CloudIndex, CloudProfile } from '../../shared/cloud.ts';
import type { GameDataRecord } from '../gamedata/types';
import { cloudLevelOf, cloudOnlyLevels, cloudProfilesOf, cloudSaversOf, cloudTitles } from './view';

const MOD = 'custom-the-cave';
const level = { mod: MOD, name: 'The Cave', layout: 'custom', source: { kind: 'upload', name: 'cave.zip' }, addedAt: '2026-12-01', updatedAt: '2026-12-01' };
const saves = (hash: string, size: number) => ({ [MOD]: { rev: 1, updatedAt: '', files: { 'saves/a': { hash, size, mtime: 1 } } } });
/** A level for TRX and a game made with TombEngine of one name, each added from files. */
const index = {
    levels: [{ ...level, engine: 2 }, { ...level, engineKind: 'ten' }],
    profiles: [
        { id: 'lara', name: 'Lara', title: MOD, engine: 2, lastPlayedAt: null, saves: saves('a', 10) },
        { id: 'ten-1', name: 'Ten', title: MOD, engineKind: 'ten', lastPlayedAt: null, saves: saves('b', 300) },
    ],
} as unknown as CloudIndex;
const record = (more: object) => ({ mod: MOD, layout: 'custom', source: { kind: 'upload', name: 'cave.zip' }, ...more }) as GameDataRecord;

it('tells a game made with TombEngine from a level for TRX of the same name', () => {
    expect(cloudTitles(index).map(({ engineKind, bytes, profiles }) => [engineKind, bytes, profiles.length])).toEqual([
        ['trx', 10, 1],
        ['ten', 300, 1],
    ]);
    expect(cloudOnlyLevels(index, [record({ engine: 2 })])).toEqual([index.levels[1]]);
    expect(cloudLevelOf(index, record({ engineKind: 'ten', layout: 'ten' }))).toBe(index.levels[1]);
    expect(cloudProfilesOf(index, MOD).map(({ id }) => id)).toEqual(['lara']);
    expect(cloudProfilesOf(index, MOD, 'ten').map(({ id }) => id)).toEqual(['ten-1']);
    expect(cloudSaversOf(index, MOD, 'ten')).toBe(1);
    expect(cloudSaversOf({ ...index, profiles: [index.profiles[0]!] }, MOD, 'ten')).toBe(0);
});

const profile = (id: string, title: string, files: string[] | null): CloudProfile => ({
    id,
    name: id,
    title,
    mod: 'tr1-level',
    engine: 1,
    engineVersion: '',
    createdAt: '',
    lastPlayedAt: null,
    updatedAt: '',
    saves: files === null ? {} : { 'tr1-level': { rev: 1, updatedAt: '', files: Object.fromEntries(files.map((path) => [path, { hash: path, size: 1, mtime: 0 }])) } },
});

describe('the profiles of a level in the cloud', () => {
    it('count as saves only when there is one', () => {
        const index = { profiles: [profile('a', 'custom-x', ['saves/a']), profile('b', 'custom-x', []), profile('c', 'custom-x', null), profile('d', 'tr2', ['saves/d'])] } as unknown as CloudIndex;
        expect(cloudProfilesOf(index, 'custom-x')).toHaveLength(3);
        expect(cloudSaversOf(index, 'custom-x')).toBe(1);
        expect(cloudSaversOf(null, 'custom-x')).toBe(0);
    });
});
