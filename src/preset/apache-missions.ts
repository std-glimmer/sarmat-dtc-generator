import { prioritize } from './common.ts';
import { type Point, band, chain, xy, distance, ranked, toLine } from '../geometry.ts';
import { type Situation, definitions, upper, majority } from '../map.ts';
import type { Options } from './common.ts';
import { num, flag, selection, bases, posts } from './settings.ts';
import { cluster, symbols, targetIds } from './apache-symbols.ts';

export const settings = {
    'Две миссии · лимиты каждой': {
        WPTHZ_PTS: num('Места посадки WP', 50, 0, 50),
        CTRLM: num('Метки CTRLM', 49, 0, 49),
        TGT: num('Цели TGT (26–50 для экипажа)', 25, 0, 50),
        LINES: num('Линии фронта', 15, 1, 15),
        LINE_PTS: num('Вершины на линию', 4, 2, 4),
        OWN_AD: flag('Своя ПВО'),
        SUPPLY: flag('Опорные пункты и склады', true),
    },
    'Отбор и группировка': {
        AO_DEPTH_M: num('Глубина от фронта, м', 10000, 0, 1000000),
        OWN_FRONT_M: num('Свои группы от фронта, м', 10000, 0, 1000000),
        SPAWN_WEIGHT: num('Вес расстояния до базы', 0.5, 0, 100, 0.01),
        ENEMY_FACTOR: num('Вес противника', 0.7, 0, 100, 0.01),
        RING_CAP_M: num('Предел радиуса ПВО, м', 15000, 0, 1000000),
        CLUSTER_M: num('Радиус объединения, м', 1000, 0, 100000),
        AREA_MIN_GROUPS: num('AREA · минимум групп', 5, 0, 49),
        AREA_DIST_M: num('AREA · расстояние, м', 3000, 0, 100000),
    },
    'ППМ для DTC for DCS': selection('WP', bases + ',' + posts + ',GROUPS', 'ALL', 50, 50),
};
type Group = Situation['groups'][number];
type Mark = Point & { friendly: boolean; id: number; text: string; note: string };
const side = (p: { friendly: boolean }) => (p.friendly ? 'OWN' : 'ENEMY');
const short = (prefix: string, count: number) => prefix + Math.min(count, 99);
function symbol(members: Group[], p: Point, area = false): Mark {
    const friendly = members[0].friendly,
        category = majority(members);
    const total = members.reduce((n, g) => n + g.count, 0);
    const ad = members.every((g) => g.ad),
        mixed = members.some((g) => g.category !== category);
    const code = ad ? 'S' : mixed ? 'C' : category === 'armor' ? 'T' : category === 'arty' ? 'A' : 'C';
    return {
        ...p,
        friendly,
        id: ad && friendly ? 12 : symbols[category][friendly ? 0 : 1],
        text: short(code, area ? members.length : total),
        note: [
            side(members[0]),
            area ? 'AREA' : 'UNIT',
            members.length,
            'GRP X' + total,
            category,
            members[0].type,
        ].join(' '),
    };
}

// Single-link components for AREAs, not the seed-radius grouping of individual symbols.
function components(groups: Group[], radius: number) {
    const pending = new Set(groups),
        result: Group[][] = [];
    for (const seed of pending) {
        const set = [seed];
        pending.delete(seed);
        for (const a of set)
            for (const b of pending) {
                if (a.friendly === b.friendly && distance(a, b) <= radius) {
                    set.push(b);
                    pending.delete(b);
                }
            }
        result.push(set);
    }
    return result;
}

function mission(
    s: Situation,
    options: Options,
    spawn: Point | undefined,
    front: Point[],
    belongs: (p: Point) => boolean,
) {
    const c = options.settings!;
    const depth = (p: Point) => toLine(p, front);
    const base = spawn ? depth(spawn) : 0;
    const range = (p: Point) => (spawn ? distance(p, spawn) : 0);
    const score = (p: Point & { friendly: boolean }) =>
        (depth(p) + range(p) * +c.SPAWN_WEIGHT) * (p.friendly ? 1 : +c.ENEMY_FACTOR);
    const reach = (p: { ad?: string }) => Math.min(definitions[p.ad ?? '']?.range ?? 0, +c.RING_CAP_M);
    const inArea = (p: Point, r = 0) =>
        belongs(p) && (!c.AO_DEPTH_M || (depth(p) <= +c.AO_DEPTH_M && range(p) - r <= base + +c.AO_DEPTH_M));
    const point = (p: Mark, num: number) => ({
        ...xy(p),
        num,
        alt: s.height(p),
        id: p.id,
        note: upper(p.note, 40),
        text: p.text.slice(0, 3),
    });
    const pads = [...s.objectives.filter((p) => p.kind === 'Airfield'), ...s.farps].filter(
        (p) =>
            inArea(p) &&
            !(spawn && c.AO_DEPTH_M && p.friendly && p.kind !== 'Airfield' && depth(p) > base + 5000),
    );
    const pins = (options.marks ?? [])
        .filter(belongs)
        .map((p, i) => point({ ...p, friendly: true, text: p.name, id: 6, note: p.name }, i + 1));
    const auto = ranked(pads, (p) => score(p) + (p.friendly ? 0 : 1e10))
        .slice(0, +c.WPTHZ_PTS)
        .map((p, i) => {
            const name = upper(p.name)
                .replace(/^(AL|AN)[ -]+/, '')
                .replace(/[^A-Z0-9]/g, '');
            const text =
                p.kind === 'Airfield' ? name || 'AF' + (i + 1) : 'F' + (p.name.match(/\d+/)?.[0] ?? i + 1);
            return point({ ...p, text, id: 6, note: p.kind + ' ' + side(p) + ' ' + p.name }, i + 1);
        });
    const eligible = ranked(
        s.groups.filter(
            (g) =>
                inArea(g, reach(g)) &&
                (!g.friendly || !c.OWN_FRONT_M || depth(g) <= +c.OWN_FRONT_M) &&
                (g.ad ? options.threats !== false && (!g.friendly || c.OWN_AD) : options.units !== false),
        ),
        score,
    );
    const covered = new Set<Group>(),
        centers: Mark[] = [],
        Areas = [];
    if (c.AREA_MIN_GROUPS && c.AREA_DIST_M && c.CTRLM && options.units !== false) {
        for (const set of components(eligible, +c.AREA_DIST_M)) {
            if (centers.length >= Math.min(12, +c.CTRLM)) break;
            if (set.length < +c.AREA_MIN_GROUPS) continue;
            const xs = set.map((g) => g.x),
                zs = set.map((g) => g.z);
            const x = Math.min(...xs) - 500,
                z = Math.min(...zs) - 500,
                X = Math.max(...xs) + 500,
                Z = Math.max(...zs) + 500;
            const center = { x: (x + X) / 2, z: (z + Z) / 2 };
            if (!inArea(center)) continue;
            set.forEach((g) => covered.add(g));
            centers.push(symbol(set, center, true));
            Areas.push({
                note: side(set[0]) + ' AREA ' + set.length + ' GRP',
                vertices: [
                    { x, z },
                    { x: X, z },
                    { x: X, z: Z },
                    { x, z: Z },
                ].map(xy),
                caption_pos: {},
                center_pos: { x: 0, y: 0 },
            });
        }
    }
    const free = eligible.filter((g) => !covered.has(g));
    const markers = cluster(
        free.filter((g) => !g.ad || g.friendly),
        (g) => side(g) + !!g.ad,
        +c.CLUSTER_M,
    ).map((set) => symbol(set, set[0]));
    if (c.SUPPLY && options.objectives !== false) {
        for (const [prefix, list] of [
            ['O', s.posts],
            ['D', s.depots],
        ] as const)
            for (const p of list) {
                if (inArea(p))
                    markers.push({
                        ...p,
                        id: 68,
                        text: prefix + (p.name.match(/\d+/)?.[0] ?? ''),
                        note: side(p) + ' ' + p.name,
                    });
            }
    }
    const wpt = prioritize(pins, auto, +c.WPTHZ_PTS).map((p, i) => ({ ...p, num: i + 1 }));
    const ctrl = [...centers, ...ranked(markers, score)].slice(0, +c.CTRLM).map((p, i) => point(p, i + 51));
    const targets = [
        ...free.filter((g) => g.ad && !g.friendly).map((g) => ({ ...g, name: g.type })),
        ...s.sites.filter((p) => !p.friendly && inArea(p, reach(p))).map((p) => ({ ...p, count: 0 })),
    ];
    const ordered = ranked(targets, (p) => depth(p) - reach(p) + range(p) * +c.SPAWN_WEIGHT);
    const tgt = cluster(ordered, (p) => p.ad!, +c.CLUSTER_M)
        .slice(0, +c.TGT)
        .map((set, i) => {
            const p = set[0],
                n = set.reduce((sum, g) => sum + g.count, 0);
            return point(
                {
                    ...p,
                    id: targetIds[p.ad!] ?? 2,
                    text: n ? short('S', n) : 'SAM',
                    note: 'ENEMY ' + p.ad + ' X' + n + ' ' + p.name,
                },
                i + 1,
            );
        });
    const Lines = chain(front, +c.LINES, +c.LINE_PTS).map((seg) => ({
        type_num: 4,
        note: 'FRONT',
        text: '',
        vertices: seg.map(xy),
    }));
    const layer = (POINTS: typeof wpt) => ({ isEnabled: true, POINTS });
    return { Points: { WPTHZ: layer(wpt), CTRLM: layer(ctrl), TGT: layer(tgt) }, Areas, Lines };
}
export function missions(s: Situation, options: Options, spawn?: Point) {
    const zs = s.front.map((p) => p.z),
        cut = (Math.min(...zs) + Math.max(...zs)) / 2;
    const west = band(s.front, 0, 2),
        east = band(s.front, 1, 2);
    const split = west.length > 1 && east.length > 1;
    const one = mission(s, options, spawn, split ? west : s.front, (p) => !split || p.z <= cut);
    const two = split ? mission(s, options, spawn, east, (p) => p.z > cut) : undefined;
    const all = two ? [one, two] : [one];
    const total = (count: (m: typeof one) => number) => all.reduce((n, m) => n + count(m), 0);
    const wpt = total((m) => m.Points.WPTHZ.POINTS.length),
        ctrlm = total((m) => m.Points.CTRLM.POINTS.length),
        tgt = total((m) => m.Points.TGT.POINTS.length);
    const areas = total((m) => m.Areas.length),
        lines = total((m) => m.Lines.length);
    return {
        preview: all.flatMap((m, i) =>
            m.Points.WPTHZ.POINTS.map((p) => ({ x: p.x, z: p.y, label: i + 1 + ' W' + p.num })),
        ),
        data: { NAV: { MissionFile: 1, Mission_1: one, Mission_2: two } },
        stats: { wpt, ctrlm, tgt, areas, lines },
        summary: {
            points: wpt + ctrlm + tgt,
            lines,
            details: {
                'Точки линий':
                    total((m) => 1 + m.Lines.reduce((n, l) => n + l.vertices.length - 1, 0)) -
                    (split ? 1 : 0),
                'Места посадки': wpt,
                'Метки CTRLM': ctrlm,
                'Цели TGT': tgt,
                'Области AREA': areas,
            },
        },
    };
}
