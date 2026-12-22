import { prioritize } from './common.ts';
import { chain } from '../geometry.ts';
import { num } from './settings.ts';
import { type Preset, sectors, threats, type Options } from './common.ts';
import { type Point, xy, ranked, simplify } from '../geometry.ts';
import { type Situation, rings, upper } from '../map.ts';

function tomcat(s: Situation, options: Options) {
    function point(p: Point) {
        const { lat, lng, height } = s.coords(p.x, p.z);
        return { ...xy(p), lat, lon: lng, elev: Math.round(Math.round(height) * 3.28084) };
    }
    const sectors = options.advanced
        ? []
        : [s.red, s.blue].flatMap((sec) =>
              sec ? [{ closed: true, points: simplify(sec.ring, 8).map(point) }] : [],
          );
    const refs = sectors.reduce((n, l) => n + l.points.length, 0);
    const front = simplify(s.front, Math.min(9, 20 - refs)).map(point);
    const c = options.settings!;
    const lines = options.advanced
        ? chain(s.front, Math.min(+c.LINES, Math.floor(20 / +c.LINE_PTS)), +c.LINE_PTS).map((seg) => ({
              closed: false,
              points: seg.map(point),
          }))
        : [{ closed: false, points: front }, ...sectors];
    const linePoints = lines.reduce((n, l) => n + l.points.length, 0);
    const candidates = [...s.objectives.map((o) => ({ ...o, key: o.code })), ...rings(s, 100, 50, 50).list];
    const visible = candidates.filter((p) => !p.friendly || options.friendlyPoints !== false);
    const marks = options.marks ?? [];
    const chosen = ranked(visible, (p) => s.depth(p) * (p.friendly ? 3 : 1)).slice(
        0,
        50 - linePoints - marks.length,
    );
    const additional_points = chosen.map((p) => ({ ...point(p), name: upper(p.key, 8) }));
    additional_points.unshift(...marks.map((p) => ({ ...point(p), name: p.name })));
    const enemy = chosen.filter((p) => !p.friendly).length;
    const NAV = [{ name: 'SARMAT', waypoints: [], lines, additional_points, route_as_line: false }];
    return {
        preview: additional_points.map((p) => ({ x: p.x, z: p.y, label: p.name })),
        data: { cartridge_name: 'SARMAT', NAV },
        summary: {
            points: additional_points.length,
            lines: lines.length,
            details: {
                'Точки линий': linePoints,
                Секторы: sectors.length,
                'Точки противника': enemy,
                'Свои точки': chosen.length - enemy,
            },
        },
        stats: {
            lines: lines.length,
            linePoints,
            points: additional_points.length,
            enemy,
            bullseye: 0,
        },
    };
}

export const f14: Preset = {
    firstWaypoint: 51,
    waypointSource(map, _settings, marks) {
        const bases = [...map.objectives.filter((p) => p.kind === 'Airfield'), ...map.farps];
        const points = ranked(
            bases.filter((p) => p.friendly),
            map.depth,
        ).map((p) => ({ ...p, name: p.label }));
        return prioritize(marks, points, 49);
    },
    app: 'F14BU',
    settings: {
        'План NAV · до 20 точек линий': {
            LINES: num('Линии фронта', 2, 1, 4),
            LINE_PTS: num('Точки на линию', 9, 2, 9),
        },
    },
    description: 'План NAV · цепочка линий фронта',
    omit: ['sectors'],
    name: 'F-14B(U)',
    model: 'Tomcat',
    options: {
        objectives: { label: 'Точки объектов' },
        threats,
        sectors,
        friendlyPoints: { label: 'Свои доп. точки' },
    },
    build: tomcat,
};
