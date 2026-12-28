// The paints of the ring's objects (paint.ts): each part of an object in one
// even colour, taken from the picture the game puts on it. The keys are those
// of sources.ts.

import type { Coat } from './paint.ts';

const TURQUOISE = '#04837d';
const GOLD = '#a8822a';
const RED = '#92190c';
const CLAY = '#83552c';
const RIM = '#4c3a30';
const BRASS = '#93803a';

/** Where the Scion's rim begins. */
const EDGE = 0.56;

export const RING_COATS: Record<string, Coat> = {
    // The Scion: a disc of clay with a green ring and knobs, and a dark rim of many small stones.
    tr1: {
        soft: 0.04,
        paints: [
            { like: '#7a552f', paint: CLAY, to: EDGE },
            { like: '#726734', paint: '#7c7434' },
            { like: '#50392a', paint: RIM, from: EDGE },
            { like: '#8a7048', paint: RIM, from: EDGE },
            { like: '#70592f', paint: RIM, from: EDGE },
            { like: '#8a5a2e', paint: CLAY, face: true },
        ],
    },
    // The Dagger of Xian. The last is a finger of the dragon round its hilt.
    tr2: {
        soft: 0.02,
        paints: [
            { like: '#987629', paint: GOLD },
            { like: '#841708', paint: RED },
            { like: '#2a2a24', paint: '#38393d' },
            { like: '#90407a', paint: '#a0327a' },
            { like: '#976b58', paint: GOLD },
        ],
    },
    tr3: { soft: 0.06, whole: true, paints: [{ like: '#017f79', paint: TURQUOISE }] },
    // The ankh, and the stone in it.
    tr4: {
        soft: 0.04,
        whole: true,
        paints: [
            { like: '#6c5636', paint: '#735a34' },
            { like: '#d63c41', paint: '#cc2f35' },
        ],
    },
    // Bastet, with a golden scarab and red eyes.
    'tr1-ub': {
        soft: 0.02,
        paints: [
            { like: '#5b674c', paint: '#5d6d55' },
            { like: '#b07818', paint: '#b07a28' },
            { like: '#8a4030', paint: '#c02a1c' },
        ],
    },
    // The mask's face is not in its shape, only in its picture: it stays, as soft as if it were formed.
    'tr2-gm': { soft: 0.028, whole: true, shade: 0.9, paints: [{ like: '#f0d122', paint: '#e2be20' }] },
    'tr3-la': { soft: 0.06, whole: true, paints: [{ like: '#01807a', paint: TURQUOISE }] },
    // The compass: its case, the hinge, the dial and the two ends of the needle.
    custom: {
        soft: 0.03,
        whole: true,
        paints: [
            { like: '#978240', paint: BRASS },
            { like: '#5c4b29', paint: '#6b5a2c' },
            { like: '#a0866b', paint: '#a8917e' },
            { like: '#91180a', paint: '#9c1a10' },
            { like: '#191815', paint: '#2a2624' },
        ],
    },
};
