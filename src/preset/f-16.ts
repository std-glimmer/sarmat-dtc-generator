import { prioritize } from './common.ts';
import { selection, defence, bases, flag, num, type Values } from './settings.ts';
import { places, enemyRings } from './routes.ts';
import { avionics, viperCmds, colors } from './avionics.ts';
import type { Options } from './common.ts';
import { type Preset, sectors, threats } from './common.ts';
import { type Point, xy, equal, close, ranked, simplify, distance } from '../geometry.ts';
import { type Sector, type Situation, rings, upper } from '../map.ts';
import editor from '../editor.json' with { type: 'json' };
import catalog from '../catalog.json' with { type: 'json' };

// The Viper has one shared pool of 25 points for all four line layers.
// Start both rings at their common edge so the shared vertices occupy one slot.
function sectorPath(red?: Sector, blue?: Sector) {
    const layer = (ring: Point[], mask: number) => ring.map((p) => ({ p, mask }));
    if (red && blue) {
        const r = red.ring,
            b = blue.ring;
        for (let i = 0; i < r.length; i++) {
            const j = b.findIndex((p) => equal(p, r[i]));
            if (j < 0) continue;
            const next = r[(i + 1) % r.length];
            const step = equal(next, b[(j + 1) % b.length])
                ? 1
                : equal(next, b[(j + b.length - 1) % b.length])
                  ? -1
                  : 0;
            if (!step) continue;
            const rest = (ring: Point[], start: number, direction: number) =>
                ring.map((_, k) => ring[(start + k * direction + ring.length) % ring.length]).slice(2);
            return [
                ...layer([r[i], next], 6),
                ...layer(rest(r, i, 1), 2),
                ...layer(rest(b, j, step), 4),
                ...layer([r[i]], 6),
            ];
        }
    }
    return [...layer(red ? close(red.ring) : [], 2), ...layer(blue ? close(blue.ring) : [], 4)];
}

function classicDest(s: Situation) {
    const destinations = new Map<Point, { text: string; note: string }>();
    function add(p: Point, text: string, note: string) {
        if (destinations.size < 19 && !destinations.has(p)) destinations.set(p, { text, note: upper(note) });
    }
    if (s.awacs) add(s.awacs, 'AWC', 'OWN AWACS ' + s.awacs.name);
    if (s.tanker) add(s.tanker, 'TNK', 'TANKER PATROL ' + s.tanker.name);
    const objects = ranked(s.objectives, s.depth);
    for (const o of objects) if (!o.friendly && o.main) add(o, o.code, 'ENEMY MAIN AF ' + o.name);
    for (const o of objects) if (!o.friendly && s.depth(o) <= 70000) add(o, o.code, 'ENEMY ' + o.label);
    for (const o of objects) {
        if (o.friendly && s.groups.some((g) => !g.friendly && distance(g, o) <= 10000))
            add(o, o.code, 'OWN ' + o.label);
    }
    return [...destinations].map(([p, label]) => ({
        ...xy(p),
        ...label,
        alt: s.height(p),
    }));
}
function selectedDest(s: Situation, c: Values, options: Options) {
    if (options.objectives === false) return [];
    let list = places(s, c, 'DEST');
    const limit = Math.max(0, +c.DEST_LIMIT - (options.marks?.length ?? 0));
    if (c.DEST_BALANCE && c.DEST_SIDE === 'ALL') {
        const enemy = list.filter((p) => !p.friendly),
            own = list.filter((p) => p.friendly);
        const n = Math.min(own.length, limit - Math.min(enemy.length, Math.ceil(limit / 2)));
        const selected = new Set([...own.slice(0, n), ...enemy.slice(0, limit - n)]);
        list = list.filter((p) => selected.has(p));
    }
    return list.slice(0, limit).map((p, i) => ({
        ...xy(p),
        alt: s.height(p),
        text: 'D' + (81 + i + (options.marks?.length ?? 0)),
        note: ((p.friendly ? s.side === 'blue' : s.side === 'red') ? 'BLU: ' : 'RED: ') + p.name,
    }));
}
function viper(s: Situation, options: Options) {
    const c = options.settings!,
        advanced = options.advanced;

    const { roe, elint } = editor[s.side];
    let sectors = advanced ? [] : sectorPath(s.red, s.blue);
    let tanker = !advanced && s.tanker ? close(s.tanker.corners) : [];
    if (tanker.length + sectors.length > 23) tanker = [];
    if (sectors.length > 23) sectors = [];
    const front = simplify(s.front, advanced ? +c.POINTS : 25 - tanker.length - sectors.length);
    const geo = (p: Point, mask: number, note: string) => ({
        ...xy(p),
        alt: s.height(p),
        note,
        L1: !!(mask & 1),
        L2: !!(mask & 2),
        L3: !!(mask & 4),
        L4: !!(mask & 8),
    });
    const lines = [
        ...front.map((p) => geo(p, 1, 'FRONT')),
        ...sectors.map(({ p, mask }) =>
            geo(
                p,
                mask,
                mask === 6
                    ? 'SECTOR EDGE'
                    : mask === 2
                      ? 'RED SECTOR ' + s.red?.name
                      : 'BLUE SECTOR ' + s.blue?.name,
            ),
        ),
        ...tanker.map((p) => geo(p, 8, 'TANKER PATROL')),
    ].map((p, i) => ({ ...p, id: 'GEO_LINES' + (31 + i), number: i + 1 }));

    const auto = advanced ? selectedDest(s, c, options) : classicDest(s);
    const manual = (options.marks ?? []).map((p) => ({
        ...xy(p),
        alt: s.height(p),
        text: p.name,
        note: p.name,
    }));
    const dest = prioritize(manual, auto, advanced ? +c.DEST_LIMIT : 19).map((p, i) => ({
        ...p,
        number: i + 1,
        id: 'DEST' + ((advanced ? 81 : 82) + i),
    }));
    const { list, threats, ownThreats } = advanced ? enemyRings(s, c) : rings(s, 15, 5);
    const ids: Record<string, number> = catalog.viperIds;
    const points = list.map((t, i) => ({
        ...xy(t),
        id: 'THREAT_PTS' + (56 + i),
        number: i + 1,
        threatName: t.name,
        def_num: ids[t.name] ?? 1,
        radius: t.range,
        alt: t.alt,
        elev: s.height(t),
        text: t.text,
        ring: true,
    }));
    const MPD = {
        terrain: s.terrain,
        mirror_GEO_LINES: false,
        GEO_LINES: lines,
        ROE: roe,
        ...(c.cmds && { CMDS: viperCmds(c) }),
        ...(dest.length && { mirror_DEST: false, DEST: dest }),
        mirror_THREAT_PTS: false,
        THREAT_PTS: points,
    };
    const COLR = {
        HSDHAD_GeographicLine1: 1,
        HSDHAD_GeographicLine2: 2,
        HSDHAD_GeographicLine3: 7,
        HSDHAD_GeographicLine4: 3,
    };
    return {
        data: { MPD, COLR: c.colors ? colors(c) : COLR, ELINT: elint },
        preview: dest.map((p) => ({ x: p.x, z: p.y, label: p.id })),
        route: dest.map((p) => ({ x: p.x, z: p.y, name: p.note.replace(/^[A-Z]+:\s*/, '') })),
        summary: {
            points: dest.length + points.length,
            lines: (['L1', 'L2', 'L3', 'L4'] as const).filter((key) => lines.some((p) => p[key])).length,
            details: {
                'Точки линий': lines.length,
                'Точки DEST': dest.length,
                'ПВО противника': threats,
                'Своя ПВО': ownThreats,
            },
        },
        stats: {
            points: lines.length,
            front: front.length,
            sectors: sectors.length,
            tanker: tanker.length,
            dest: dest.length,
            threats,
            ownThreats,
            roe: 1,
            rwr: 1,
        },
    };
}

export const f16: Preset = {
    app: 'F16C',
    settings: {
        'GEO и DEST': {
            POINTS: num('Фронт · GEO 31–41', 11, 2, 11),
            ...selection('DEST', bases, 'ALL', 19, 19),
            DEST_BALANCE: flag('Баланс сторон', true),
        },
        ПВО: defence(15),
        ...avionics(true),
    },
    description: 'GEO 31–41 · DEST 81–99',
    omit: ['sectors', 'awacs', 'tanker'],
    name: 'F-16C',
    model: 'Viper',
    options: {
        objectives: { label: 'Объекты в DEST' },
        threats,
        sectors,
        tanker: { label: 'Заправщик и его маршрут', needsGroups: true },
        awacs: { label: 'Точка ДРЛО', needsGroups: true },
    },
    build: viper,
};
