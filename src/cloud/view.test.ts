import { describe, expect, it } from 'vitest';
import type { CloudIndex, CloudProfile } from '../../shared/cloud.ts';
import { cloudProfilesOf, cloudSaversOf } from './view';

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
