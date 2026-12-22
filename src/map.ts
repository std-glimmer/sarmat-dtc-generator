import catalog from './catalog.json' with { type: 'json' };
import {
    type Point,
    valid,
    equal,
    distance,
    ranked,
    toLine,
    segment,
    crosses,
    inside,
    close,
} from './geometry.ts';

type Side = 'blue' | 'red';
type Owned = Point & { owner: Side; kind: string; name: string; main?: boolean };
type Group = Point & { side: Side; cat: string; type: string; types?: string[]; count?: number };
type Flight = Point & { side: Side; what: string; name: string };
type Site = Point & { side: Side; kind: string; name: string; dead?: boolean; fog?: Side };
export interface Snapshot {
    side: Side;
    groups: Group[];
    status: {
        theatre: 'Syria' | 'Caucasus';
        front: Point[];
        objectives: Owned[];
        geo?: { sectors?: { owner: Side; name: string; ring: number[][] }[] };
        live?: { flights?: Flight[] };
        strong?: Site[];
        depots3?: (Point & { side: Side; alive: number; label: string; fog?: Side })[];
    };
}
export type Coordinates = (x: number, z: number) => { lat: number; lng: number; height: number };
export type Sector = { name: string; owner: Side; ring: Point[] };
type Objective = Owned & { friendly: boolean; label: string; code: string };
const compile = (entries: typeof catalog.classes) =>
    entries.map((e) => ({ key: e.key, re: new RegExp(e.pattern, 'i') }));
const airDefence = compile(catalog.airDefence),
    classes = compile(catalog.classes);
const ad = (types: string[]) => airDefence.find((e) => types.some((t) => e.re.test(' ' + t + ' ')))?.key;
const validSide = (side: string) => side === 'red' || side === 'blue';
export const upper = (s: string, length = 30) =>
    s
        .replace(/[^a-zA-Z0-9\s._/()+-]/g, '')
        .replace(/\s+/g, ' ')
        .toUpperCase()
        .slice(0, length);
export function majority(votes: { category: string; count: number }[]) {
    const totals = new Map<string, number>();
    for (const { category, count } of votes) totals.set(category, (totals.get(category) ?? 0) + count);
    let best = 'generic',
        high = 0;
    for (const { key } of classes) {
        const n = totals.get(key) ?? 0;
        if (n > high) {
            best = key;
            high = n;
        }
    }
    return best;
}

function classify(g: Group, side: Side) {
    const types = Array.isArray(g.types) ? g.types.filter(Boolean) : [];
    if (!types.length) types.push(g.type || '');
    const category = majority(
        types.map((t) => ({
            category: classes.find((c) => c.re.test(' ' + t + ' '))?.key ?? 'generic',
            count: 1,
        })),
    );
    const key = ad(types);
    return {
        ...g,
        category,
        friendly: g.side === side,
        ad: key,
        lead: key === ad([g.type]),
        count: typeof g.count === 'number' && g.count >= 0 ? g.count : types.length,
    };
}

function codeParts(o: Owned) {
    const name = o.name.toUpperCase();
    if (o.kind === 'Stronghold') {
        const m = name.match(/(\d)-(\d)/);
        if (m) return ['H' + m[1] + m[2], 'H' + m[1] + m[2] + name.replace(/[^A-Z]/g, '')];
    }
    if (o.kind === 'FOB') return ['FB' + (name.match(/\d+$/)?.[0] ?? '0'), name];
    if (o.kind === 'FARP') {
        const num = name.match(/^(\d+)-/);
        if (num) return ['F' + String(+num[1]).padStart(2, '0'), 'F' + num[1]];
        const med = name.match(/^H([A-Z])[A-Z]*(\d+)$/);
        if (med) return [med[1] + med[2].slice(-2), name];
    }
    const words = name.replaceAll("'", '').match(/[A-Z0-9]+/g) ?? [];
    const letters = words
        .filter((w) => !['AL', 'AN', 'AR', 'AS', 'EL', 'KING', 'PRINCE'].includes(w))
        .join('');
    return [letters.slice(0, 3), letters];
}

function assignCodes(objects: Objective[]) {
    const used = new Set<string>();
    const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    for (const o of [...objects].sort((a, b) => compare(a.kind, b.kind) || compare(a.name, b.name))) {
        const [base, letters] = codeParts(o);
        let code = base;
        for (let i = 1; used.has(code) && i < letters.length - 1; i++) {
            for (let j = i + 1; used.has(code) && j < letters.length; j++)
                code = letters[0] + letters[i] + letters[j];
        }
        for (let n = 1; used.has(code) && n <= 9; n++) code = base.slice(0, 2) + n;
        o.code = used.has(code) ? base : code;
        used.add(o.code);
    }
}

function patrol(theatre: string, flight: Flight | undefined, front: Point[]) {
    if (!flight) return;
    const known =
        flight.side === 'blue'
            ? { x: -349500, z: 52000, course: 180, width: 14000 }
            : { x: -113700, z: 47500, course: 270, width: 8000 };
    let { x, z } = flight;
    let dx = 1,
        dz = 0,
        width = 9260,
        course = 0;
    if (theatre === 'Syria' && distance(known, flight) <= 35000) {
        ({ x, z, width, course } = known);
        dx = Math.cos((course * Math.PI) / 180);
        dz = Math.sin((course * Math.PI) / 180);
    } else {
        let nearest = Infinity;
        for (let i = 1; i < front.length; i++) {
            const a = front[i - 1],
                b = front[i],
                len = distance(a, b),
                d = segment(flight, a, b);
            if (len && d < nearest) {
                nearest = d;
                dx = (b.x - a.x) / len;
                dz = (b.z - a.z) / len;
            }
        }
        course = (Math.round((Math.atan2(dz, dx) * 180) / Math.PI) + 360) % 360;
    }
    const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
    ].map(([l, w]) => ({
        x: x + dx * l * 17500 - (dz * w * width) / 2,
        z: z + dz * l * 17500 + (dx * w * width) / 2,
    }));
    return { x, z, width, course, corners, length: 35000, name: flight.name };
}

export function situation({ status, side, groups: raw }: Snapshot, coords: Coordinates) {
    if (!validSide(side) || !['Syria', 'Caucasus'].includes(status.theatre))
        throw Error('Invalid map or side');
    const front = status.front.filter(valid);
    if (front.length < 2) throw Error('Missing front');
    const depth = (p: Point) => toLine(p, front);
    const groups = raw
        .filter((g) => valid(g) && g.cat === 'ground' && validSide(g.side))
        .map((g) => classify(g, side));
    const objectives: Objective[] = [],
        farps: Objective[] = [];
    for (const o of status.objectives) {
        if (!valid(o) || !validSide(o.owner) || !['FARP', 'FOB', 'Airfield', 'Stronghold'].includes(o.kind))
            continue;
        const item = {
            ...o,
            friendly: o.owner === side,
            code: '',
            label: (o.kind === 'FARP' ? 'FARP ' : '') + o.name,
        };
        const twin = (p: Objective) => p.owner === o.owner && distance(o, p) <= 600;
        if (['FARP', 'FOB'].includes(o.kind) && !farps.some(twin)) farps.push(item);
        if (!objectives.some((p) => o.kind === p.kind && twin(p))) objectives.push(item);
    }
    assignCodes(objectives);

    // With no visible ground groups keep only front and objectives.
    const sites = [];
    for (const p of groups.length ? (status.strong ?? []) : []) {
        if (!valid(p) || !validSide(p.side) || !['SAM', 'Sam'].includes(p.kind) || p.dead || p.fog === side)
            continue;
        const key = ad([p.name]) ?? 'SAM';
        if (
            groups.some(
                (g) => g.side === p.side && g.ad && (key === 'SAM' || g.ad === key) && distance(p, g) < 2000,
            )
        )
            continue;
        sites.push({ ...p, ad: key, friendly: p.side === side, name: p.name.replace(/^SAM\s*/, '') });
    }
    const sectors: Sector[] = [];
    for (const sec of groups.length ? (status.geo?.sectors ?? []) : []) {
        const ring = sec.ring.map(([x, z]) => ({ x, z })).filter(valid);
        if (ring.length && equal(ring[0], ring[ring.length - 1])) ring.pop();
        if (ring.length >= 3) sectors.push({ ...sec, ring });
    }
    const nearest = (owner: Side): Sector | undefined =>
        ranked(
            sectors.filter((s) => s.owner === owner),
            (s) => {
                const loop = close(s.ring);
                return front.reduce((sum, p) => sum + (inside(p, s.ring) ? 0 : toLine(p, loop)), 0);
            },
        )[0];
    const flights = groups.length
        ? (status.live?.flights ?? []).filter((f) => valid(f) && f.side === side && !/escort/i.test(f.what))
        : [];
    function support(re: RegExp): Flight | undefined {
        const matches = flights.filter((f) => re.test(f.what));
        return matches.findLast((f) => /standing/i.test(f.what)) ?? matches[0];
    }
    const height = (p: Point) => Math.round(coords(p.x, p.z).height);
    return {
        front,
        sectors,
        activeSectors: sectors.filter((sec) => crosses(front, sec.ring)),
        posts: (groups.length ? (status.strong ?? []) : [])
            .filter((p) => valid(p) && validSide(p.side) && !p.dead && p.fog !== side && /^OP/.test(p.kind))
            .map((p) => ({ ...p, friendly: p.side === side })),
        depots: (groups.length ? (status.depots3 ?? []) : [])
            .filter((p) => valid(p) && validSide(p.side) && p.alive > 0 && p.fog !== side)
            .map((p) => ({ ...p, name: p.label, friendly: p.side === side })),
        side,
        groups,
        airDefence: groups.filter((g) => g.ad),
        sites,
        objectives,
        farps,
        depth,
        height,
        coords,
        terrain: status.theatre,
        red: nearest('red'),
        blue: nearest('blue'),
        awacs: support(/awacs/i),
        tanker: patrol(status.theatre, support(/tanker/i), front),
    };
}
export type Situation = ReturnType<typeof situation>;
type Definition = typeof catalog.threats.SAM;
export const definitions: Record<string, Definition> = catalog.threats;
type Ring = Point & Definition & { key: string; friendly: boolean };
export function rings(
    s: Situation,
    limit: number,
    ownLimit: number,
    enemyLimit = limit,
    minRange = 6000,
    dedup = 5000,
) {
    const candidates: Ring[] = [];
    for (const p of [...s.airDefence, ...s.sites]) {
        if (!p.ad) continue;
        const def = definitions[p.ad];
        if (!def || (p.friendly ? !Object.hasOwn(catalog.longRange[s.side], p.ad) : def.range < minRange))
            continue;
        candidates.push({ ...def, x: p.x, z: p.z, key: p.ad, friendly: p.friendly });
    }
    const own: Ring[] = [],
        enemy: Ring[] = [];
    for (const p of ranked(candidates, (t) => s.depth(t) - t.range)) {
        const set = p.friendly ? own : enemy;
        if (!set.some((t) => t.key === p.key && distance(p, t) < dedup)) set.push(p);
    }
    const friends = own.slice(0, ownLimit).map((t) => ({ ...t, text: ('F' + t.text).slice(0, 3) }));
    const threats = enemy.slice(0, Math.min(enemyLimit, limit - friends.length));
    return { list: [...threats, ...friends], ownThreats: friends.length, threats: threats.length };
}
