// Paints an object cut out of a level (extract.ts) anew, smooth and without
// the picture the game put on it: the picture's colours run into each other
// over the shape itself, across the edges of its faces, and where paints are
// given, each part gets the one its colour is nearest to, in one even coat.
//
// The result has a picture of its own, a small piece for every triangle.
// Cut-out edges stay where they are, only rounder.

import type { ObjectModel } from './extract.ts';

export interface Paint {
    /** The colour in the picture that it stands for, and its own: "#rrggbb". */
    like: string;
    paint: string;
    /** Only so far from the object's middle, from and to, where the picture alone does not tell its parts apart. */
    from?: number;
    to?: number;
    /** Only for whole faces, those whose picture is of this very colour on the whole. */
    face?: boolean;
}

export interface Coat {
    /** How far the colours run, as a part of the object's size: the distance from its middle to its farthest corner. */
    soft: number;
    /** The paints. Without them the colours stay as they ran. */
    paints?: readonly Paint[];
    /** Whether each face gets one paint, by the mean of its colours: where the shape alone tells the parts apart. */
    whole?: boolean;
    /** How much of the picture's light and shade still shows in a paint, 0 to 1. None by default. */
    shade?: number;
}

type Vector = [number, number, number];

/** Texels around each piece, so that its neighbours never show at its edges. */
const BORDER = 2;
/** Texels across the object's size where there is an edge to show, and where there is none. */
const FINE = 110;
const COARSE = 40;
/** How far the picture runs before its colours are told apart. */
const FIRST = 0.04;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const stored = (light: number): number => Math.round(255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055));

const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vector): Vector => {
    const length = Math.hypot(...a) || 1;
    return [a[0] / length, a[1] / length, a[2] / length];
};

/** A colour as it looks to the eye: light, and two of hue (Oklab). */
export function lab([r, g, b]: Vector): Vector {
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
}
/** How far two of them are apart, squared. Hue counts more: a shadow is still of the same paint. */
const apart = (a: Vector, b: Vector): number => (a[0] - b[0]) ** 2 + 4 * ((a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
/** Colours farther apart than this do not run into each other. */
const ALIKE = 0.12;
const light = ([r, g, b]: Vector): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const parse = (hex: string): Vector => [1, 3, 5].map((at) => LINEAR[parseInt(hex.slice(at, at + 2), 16)]!) as Vector;

/** One triangle, laid flat. */
interface Piece {
    corners: Vector[];
    normals: Vector[];
    uvs: [number, number][];
    /** The way it faces, by its corners' normals. */
    facing: Vector;
    /** Its corners on the plane, from the piece's lower left. */
    flat: [number, number][];
    width: number;
    height: number;
    /** Texels for each unit of the object's size. */
    density: number;
    atX: number;
    atY: number;
}

function pieceOf(model: ObjectModel, at: number, middle: Vector, size: number): Piece {
    const three = [0, 1, 2].map((k) => model.indices[at + k]!);
    const corners = three.map((i) => unitsOf(model.positions, i, middle, size));
    const normals = three.map((i): Vector => [model.normals[i * 3]!, model.normals[i * 3 + 1]!, model.normals[i * 3 + 2]!]);
    const uvs = three.map((i): [number, number] => [model.uvs[i * 2]!, model.uvs[i * 2 + 1]!]);
    const longest = [0, 1, 2].reduce((best, k) => (side(corners, k) > side(corners, best) ? k : best), 0);
    const right = unit(minus(corners[(longest + 1) % 3]!, corners[longest]!));
    const up = unit(cross(cross(right, minus(corners[(longest + 2) % 3]!, corners[longest]!)), right));
    const flat = corners.map((corner): [number, number] => [dot(minus(corner, corners[0]!), right), dot(minus(corner, corners[0]!), up)]);
    const low = [0, 1].map((axis) => Math.min(...flat.map((point) => point[axis]!)));
    for (const point of flat) {
        point[0] -= low[0]!;
        point[1] -= low[1]!;
    }
    return {
        corners,
        normals,
        uvs,
        facing: unit(normals.reduce((sum, n): Vector => [sum[0] + n[0], sum[1] + n[1], sum[2] + n[2]], [0, 0, 0])),
        flat,
        width: Math.max(...flat.map(([x]) => x)),
        height: Math.max(...flat.map(([, y]) => y)),
        density: COARSE,
        atX: 0,
        atY: 0,
    };
}
const side = (corners: Vector[], k: number): number => Math.hypot(...minus(corners[(k + 1) % 3]!, corners[k]!));
const unitsOf = (positions: ArrayLike<number>, i: number, middle: Vector, size: number): Vector => [0, 1, 2].map((axis) => (positions[i * 3 + axis]! - middle[axis]!) / size) as Vector;

/** The shares of the three corners in a point of a piece's plane, or in the nearest there is on it. */
function sharesAt({ flat: [a, b, c] }: Piece, x: number, y: number): Vector {
    const [ax, ay] = a!;
    const [bx, by] = b!;
    const [cx, cy] = c!;
    const whole = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy) || 1e-12;
    let first = Math.max(0, ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / whole);
    let second = Math.max(0, ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / whole);
    let third = Math.max(0, 1 - ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / whole - ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / whole);
    const sum = first + second + third;
    return [(first /= sum), (second /= sum), (third /= sum)];
}
const within = (piece: Piece, x: number, y: number): boolean => {
    const [a, b, c] = piece.flat as [[number, number], [number, number], [number, number]];
    const turn = (p: [number, number], q: [number, number]): number => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const turns = [turn(a, b), turn(b, c), turn(c, a)];
    return turns.every((value) => value >= 0) || turns.every((value) => value <= 0);
};
const between = (values: readonly (readonly number[])[], [a, b, c]: Vector): number[] => values[0]!.map((_, i) => values[0]![i]! * a + values[1]![i]! * b + values[2]![i]! * c);

/** A spot of the old picture: where it lies, the way it faces, its colour, how large it is. */
interface Spot {
    at: Vector;
    facing: Vector;
    colour: Vector;
    /** The same as it looks. */
    looks: Vector;
    area: number;
}

/** The spots of the picture as it lies on the shape, one for every `step`. */
function spotsOf(pieces: readonly Piece[], { width, height, pixels }: ObjectModel['atlas'], step: number): Spot[] {
    const spots: Spot[] = [];
    for (const piece of pieces) {
        const across = Math.max(1, Math.ceil(piece.width / step));
        const down = Math.max(1, Math.ceil(piece.height / step));
        for (let i = 0; i < across * down; i++) {
            // Sixteen looks at the picture for each, so that no line of it falls between two.
            const spot: Spot = { at: [0, 0, 0], facing: piece.facing, colour: [0, 0, 0], looks: [0, 0, 0], area: 0 };
            for (let j = 0; j < 16; j++) {
                const x = (((i % across) + ((j % 4) + 0.5) / 4) / across) * piece.width;
                const y = ((Math.floor(i / across) + (Math.floor(j / 4) + 0.5) / 4) / down) * piece.height;
                if (!within(piece, x, y)) continue;
                const shares = sharesAt(piece, x, y);
                const [u, v] = between(piece.uvs, shares) as [number, number];
                const texel = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4;
                if (pixels[texel + 3]! < 128) continue;
                between(piece.corners, shares).forEach((value, axis) => (spot.at[axis]! += value));
                for (let c = 0; c < 3; c++) spot.colour[c]! += LINEAR[pixels[texel + c]!]!;
                spot.area++;
            }
            if (spot.area === 0) continue;
            for (let axis = 0; axis < 3; axis++) {
                spot.at[axis]! /= spot.area;
                spot.colour[axis]! /= spot.area;
            }
            spot.looks = lab(spot.colour);
            spot.area *= (piece.width / across) * (piece.height / down);
            spots.push(spot);
        }
    }
    return spots;
}

function meanOf(spots: readonly Spot[]): Vector | null {
    const area = spots.reduce((sum, spot) => sum + spot.area, 0);
    return area === 0 ? null : ([0, 1, 2].map((c) => spots.reduce((sum, spot) => sum + spot.colour[c]! * spot.area, 0) / area) as Vector);
}

/** Lets the colours of spots run into each other. */
class Wash {
    private readonly cells = new Map<number, Spot[]>();
    private readonly soft: number;
    private readonly reach: number;

    constructor(spots: readonly Spot[], soft: number) {
        this.soft = soft;
        this.reach = soft * 2.5;
        for (const spot of spots) {
            const key = this.cell(spot.at, 0, 0, 0);
            const cell = this.cells.get(key);
            if (cell === undefined) this.cells.set(key, [spot]);
            else cell.push(spot);
        }
    }

    private cell([x, y, z]: Vector, i: number, j: number, k: number): number {
        const of = (value: number, off: number): number => Math.floor((value + 2) / this.reach) + off;
        return (of(x, i) * 1024 + of(y, j)) * 1024 + of(z, k);
    }

    /** The colour at a point that faces a way, or null where nothing is near. With `like`, only from what looks like it. */
    at(point: Vector, facing: Vector, like?: Vector): Vector | null {
        const sum: Vector = [0, 0, 0];
        let weight = 0;
        for (let n = 0; n < 27; n++) {
            for (const spot of this.cells.get(this.cell(point, (n % 3) - 1, (Math.floor(n / 3) % 3) - 1, Math.floor(n / 9) - 1)) ?? []) {
                const off = (spot.at[0] - point[0]) ** 2 + (spot.at[1] - point[1]) ** 2 + (spot.at[2] - point[2]) ** 2;
                if (off > this.reach * this.reach) continue;
                // What faces away is the other side of something thin.
                const alike = 0.15 + 0.85 * dot(spot.facing, facing);
                if (alike <= 0) continue;
                const w = Math.exp(-off / (2 * this.soft * this.soft) - (like === undefined ? 0 : apart(spot.looks, like) / (2 * ALIKE * ALIKE))) * alike * spot.area;
                weight += w;
                for (let c = 0; c < 3; c++) sum[c]! += w * spot.colour[c]!;
            }
        }
        return weight === 0 ? null : [sum[0] / weight, sum[1] / weight, sum[2] / weight];
    }
}

/** How solid the old picture is at a point, 0 to 1, a little rounder than its texels. */
function solidAt({ width, height, pixels }: ObjectModel['atlas'], u: number, v: number): number {
    const here = (x: number, y: number): number => (pixels[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4 + 3]! >= 128 ? 1 : 0);
    const smooth = (x: number, y: number): number => {
        const left = Math.floor(x - 0.5);
        const top = Math.floor(y - 0.5);
        const fx = x - 0.5 - left;
        const fy = y - 0.5 - top;
        return (here(left, top) * (1 - fx) + here(left + 1, top) * fx) * (1 - fy) + (here(left, top + 1) * (1 - fx) + here(left + 1, top + 1) * fx) * fy;
    };
    const x = u * width;
    const y = v * height;
    return (2 * smooth(x, y) + smooth(x - 0.7, y) + smooth(x + 0.7, y) + smooth(x, y - 0.7) + smooth(x, y + 0.7)) / 6;
}

export function repaint(model: ObjectModel, coat: Coat): ObjectModel {
    const low: Vector = [Infinity, Infinity, Infinity];
    const high: Vector = [-Infinity, -Infinity, -Infinity];
    model.positions.forEach((value, i) => {
        low[i % 3] = Math.min(low[i % 3]!, value);
        high[i % 3] = Math.max(high[i % 3]!, value);
    });
    const middle = low.map((value, axis) => (value + high[axis]!) / 2) as Vector;
    let size = 0;
    for (let i = 0; i < model.positions.length; i += 3) size = Math.max(size, Math.hypot(model.positions[i]! - middle[0], model.positions[i + 1]! - middle[1], model.positions[i + 2]! - middle[2]));
    const pieces = Array.from({ length: model.indices.length / 3 }, (_, i) => pieceOf(model, i * 3, middle, size || 1));

const paints = coat.paints?.map(({ like, paint, from = 0, to = Infinity, face = false }) => ({ like: lab(parse(like)), light: light(parse(like)), paint: parse(paint), from, to, face }));
    const nearest = (colour: Vector, away: number): number => {
        const looks = lab(colour);
        let best = 0;
        let least = Infinity;
        paints!.forEach(({ like, from, to, face }, i) => {
            const off = face || away < from || away > to ? Infinity : apart(like, looks);
            if (off < least) [least, best] = [off, i];
        });
        return best;
    };

    // First only so far that lines and grain are gone, then as far as asked for within each colour.
    const first = Math.min(coat.soft, FIRST);
    const even = coat.whole === true && !coat.shade;
    const picture = new Wash(even ? [] : spotsOf(pieces, model.atlas, first / 1.6), first);
    const ran =
        even || coat.soft === first
            ? null
            : new Wash(
                  spotsOf(pieces, model.atlas, coat.soft / 2.5).map((spot) => {
                      const colour = picture.at(spot.at, spot.facing) ?? spot.colour;
                      return { ...spot, colour, looks: lab(colour) };
                  }),
                  coat.soft,
              );
    const washes = pieces.map((piece) => {
        const mean = meanOf(spotsOf([piece], model.atlas, 0.05));
        const own = mean === null || paints === undefined ? -1 : paints.findIndex(({ like, face }) => face && apart(like, lab(mean)) < 0.0004);
        const whole = own >= 0 ? own : mean !== null && coat.whole ? nearest(mean, Math.hypot(...between(piece.corners, [1 / 3, 1 / 3, 1 / 3]))) : null;
        const cut = Array.from({ length: 256 }, (_, i) => between(piece.uvs, sharesAt(piece, (((i % 16) + 0.5) / 16) * piece.width, ((Math.floor(i / 16) + 0.5) / 16) * piece.height))).some(([u, v]) => solidAt(model.atlas, u!, v!) < 0.99);
        const step = first / 1.6;
        const across = even ? 1 : Math.max(1, Math.ceil(piece.width / step));
        const down = even ? 1 : Math.max(1, Math.ceil(piece.height / step));
        const met = new Set<number>();
        const wash = Array.from({ length: (across + 1) * (down + 1) }, (_, i): Vector => {
            const x = ((i % (across + 1)) / across) * piece.width;
            const y = (Math.floor(i / (across + 1)) / down) * piece.height;
            const point = between(piece.corners, sharesAt(piece, x, y)) as Vector;
            const here = even ? null : picture.at(point, piece.facing);
            const colour = here === null || ran === null ? here : ran.at(point, piece.facing, lab(here));
            if (paints !== undefined && colour !== null && whole === null) met.add(nearest(colour, Math.hypot(...point)));
            return colour ?? [0.2, 0.2, 0.2];
        });
        const several = met.size > 1;
        piece.density = several || cut ? FINE : COARSE;
        return { across, down, wash, several, cut, whole };
    });

    const boxes = pieces.map((piece) => ({ piece, w: Math.ceil(piece.width * piece.density) + 2 * BORDER, h: Math.ceil(piece.height * piece.density) + 2 * BORDER }));
    const total = boxes.reduce((sum, { w, h }) => sum + w * h, 0);
    let width = 32;
    while (width < Math.max(...boxes.map(({ w }) => w)) || width * width < total) width *= 2;
    let x = 0;
    let y = 0;
    let row = 0;
    for (const { piece, w, h } of [...boxes].sort((a, b) => b.h - a.h || b.w - a.w)) {
        if (x + w > width) [x, y, row] = [0, y + row, 0];
        [piece.atX, piece.atY] = [x, y];
        x += w;
        row = Math.max(row, h);
    }
    const height = Math.max(4, Math.ceil((y + row) / 4) * 4);

    const pixels = new Uint8Array(width * height * 4);
    boxes.forEach(({ piece, w, h }, n) => {
        const { across, down, wash, several, cut, whole } = washes[n]!;
        const colourAt = (px: number, py: number): Vector => {
            const fx = piece.width === 0 ? 0 : Math.min(across - 1e-6, Math.max(0, (px / piece.width) * across));
            const fy = piece.height === 0 ? 0 : Math.min(down - 1e-6, Math.max(0, (py / piece.height) * down));
            const j = Math.floor(fx);
            const i = Math.floor(fy);
            const one = (di: number, dj: number): Vector => wash[(i + di) * (across + 1) + j + dj]!;
            return [0, 1, 2].map((c) => (one(0, 0)[c]! * (1 - fx + j) + one(0, 1)[c]! * (fx - j)) * (1 - fy + i) + (one(1, 0)[c]! * (1 - fx + j) + one(1, 1)[c]! * (fx - j)) * (fy - i)) as Vector;
        };
        const coated = (px: number, py: number): Vector => {
            const ran = colourAt(px, py);
            if (paints === undefined) return ran;
            const paint = paints[whole ?? nearest(ran, Math.hypot(...between(piece.corners, sharesAt(piece, px, py))))]!;
            const shade = even ? 1 : 1 + (coat.shade ?? 0) * (Math.min(1.8, light(ran) / paint.light) - 1);
            return [paint.paint[0] * shade, paint.paint[1] * shade, paint.paint[2] * shade];
        };
        for (let i = 0; i < h; i++) {
            for (let j = 0; j < w; j++) {
                const px = (j + 0.5 - BORDER) / piece.density;
                const py = (i + 0.5 - BORDER) / piece.density;
                let colour: Vector;
                if (several) {
                    // Four to a texel: the paints meet in a clean line.
                    colour = [0, 0, 0];
                    for (const [dx, dy] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) coated(px + dx / piece.density, py + dy / piece.density).forEach((c, k) => (colour[k]! += c / 4));
                } else colour = coated(px, py);
                const to = ((piece.atY + i) * width + piece.atX + j) * 4;
                colour.forEach((c, k) => (pixels[to + k] = stored(Math.min(1, c))));
                const [u, v] = cut ? (between(piece.uvs, sharesAt(piece, px, py)) as [number, number]) : [0, 0];
                pixels[to + 3] = cut ? Math.round(255 * solidAt(model.atlas, u, v)) : 255;
            }
        }
    });

    const positions = new Float32Array(pieces.length * 9);
    const normals = new Float32Array(pieces.length * 9);
    const uvs = new Float32Array(pieces.length * 6);
    pieces.forEach((piece, n) => {
        for (let k = 0; k < 3; k++) {
            positions.set(piece.corners[k]!.map((value, axis) => value * (size || 1) + middle[axis]!), n * 9 + k * 3);
            normals.set(piece.normals[k]!, n * 9 + k * 3);
            uvs.set([(piece.atX + BORDER + piece.flat[k]![0] * piece.density) / width, (piece.atY + BORDER + piece.flat[k]![1] * piece.density) / height], n * 6 + k * 2);
        }
    });
    return { positions, normals, uvs, indices: Uint32Array.from({ length: pieces.length * 3 }, (_, i) => i), blendStart: model.blendStart, atlas: { width, height, pixels } };
}
