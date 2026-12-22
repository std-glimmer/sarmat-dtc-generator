export interface Point {
    x: number;
    z: number;
}
export const valid = (p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.z);
export const equal = (a: Point, b: Point) => a.x === b.x && a.z === b.z;
export const distance = (a: Point, b: Point) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
export const close = (ring: Point[]) => [...ring, ring[0]];
export const xy = (p: Point) => ({ x: Math.round(p.x / 0.1) / 10, y: Math.round(p.z / 0.1) / 10 });

export function ranked<T>(list: T[], score: (p: T) => number) {
    return list
        .map((p) => ({ p, score: score(p) }))
        .sort((a, b) => a.score - b.score)
        .map((e) => e.p);
}

export function segment(p: Point, a: Point, b: Point) {
    const dx = b.x - a.x,
        dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    if (!length2) return distance(p, a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length2));
    return distance(p, { x: a.x + t * dx, z: a.z + t * dz });
}

export function toLine(p: Point, line: Point[]) {
    if (line.length < 2) return line.length ? distance(p, line[0]) : 0;
    let d = Infinity;
    for (let i = 1; i < line.length; i++) d = Math.min(d, segment(p, line[i - 1], line[i]));
    return d;
}

export function inside(p: Point, ring: Point[]) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
            b = ring[j];
        if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
    }
    return hit;
}

// Split the segment with the greatest remaining error until the DTC point budget is full.
export function simplify(line: Point[], limit: number) {
    if (line.length <= limit) return line;
    const indices = [0, line.length - 1];
    while (indices.length < limit) {
        let error = -1,
            index = 0,
            insert = 0;
        for (let j = 1; j < indices.length; j++) {
            const a = indices[j - 1],
                b = indices[j];
            for (let i = a + 1; i < b; i++) {
                const d = segment(line[i], line[a], line[b]);
                if (d > error) {
                    error = d;
                    index = i;
                    insert = j;
                }
            }
        }
        indices.splice(insert, 0, index);
    }
    return indices.map((i) => line[i]);
}

// Clip to a longitude band (DCS east axis). Never bridge disjoint runs.
export function band(front: Point[], part: number, count: number) {
    const east = front.map((p) => p.z);
    const min = Math.min(...east),
        span = Math.max(...east) - min;
    const lo = min + (span * part) / count,
        hi = min + (span * (part + 1)) / count;
    if (!span) return part ? [] : front;
    let best: Point[] = [],
        run: Point[] = [],
        longest = 0,
        length = 0;
    for (let i = 1; i < front.length; i++) {
        const a = front[i - 1],
            b = front[i],
            dz = b.z - a.z;
        if (Math.max(a.z, b.z) < lo || Math.min(a.z, b.z) > hi) continue;
        const clip = (p: Point) => {
            if (p.z >= lo && p.z <= hi) return p;
            const z = p.z < lo ? lo : hi;
            return { x: a.x + ((b.x - a.x) * (z - a.z)) / dz, z };
        };
        const start = clip(a),
            end = clip(b);
        if (equal(start, end)) continue;
        if (!run.length || !equal(run[run.length - 1], start)) {
            run = [start];
            length = 0;
        }
        run.push(end);
        length += distance(start, end);
        if (length > longest) {
            best = run;
            longest = length;
        }
    }
    return best;
}

export function chain(front: Point[], lines: number, points: number) {
    const path = simplify(front, 1 + lines * (points - 1));
    const parts: Point[][] = [];
    for (let i = 0; i < path.length - 1; i += points - 1) parts.push(path.slice(i, i + points));
    return parts;
}

export function crosses(front: Point[], ring: Point[]) {
    const turn = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    return front.some(
        (a, i) =>
            inside(a, ring) ||
            (i > 0 &&
                ring.some((c, j) => {
                    const b = front[i - 1],
                        d = ring[(j + 1) % ring.length];
                    return (
                        (['x', 'z'] as const).every(
                            (k) =>
                                Math.max(a[k], b[k]) >= Math.min(c[k], d[k]) &&
                                Math.min(a[k], b[k]) <= Math.max(c[k], d[k]),
                        ) &&
                        turn(a, b, c) * turn(a, b, d) <= 0 &&
                        turn(c, d, a) * turn(c, d, b) <= 0
                    );
                })),
    );
}
