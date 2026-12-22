import { prioritize } from './common.ts';
import { type Preset, sectors, threats, type Options } from './common.ts';
import { type Point, xy, close, ranked, simplify } from '../geometry.ts';
import { type Situation, rings, upper } from '../map.ts';
import editor from '../editor.json' with { type: 'json' };

const layerOne = new Set([
    'PATRIOT',
    'HAWK',
    'NASAMS',
    'IRIS-T',
    'SA-10',
    'SA-11',
    'SA-6',
    'PANTSIR',
    'SA-15',
]);
import { band } from '../geometry.ts';
import {
    type Values,
    type Fields,
    selection,
    defence,
    flag,
    num,
    choice,
    sectorChoices,
    bases,
    posts,
} from './settings.ts';
import { places, sectorsFor, enemyRings } from './routes.ts';
import { avionics, hornetCmds } from './avionics.ts';

const assignments: Fields = { CORRIDOR_PTS: num('Точки на коридор', 14, 2, 14) };
for (const prefix of ['CORRIDOR', 'FAOR', 'FLOT']) {
    const choices: Record<string, string> = { ...sectorChoices, FRONT: 'Весь фронт' };
    if (prefix === 'FLOT')
        Object.assign(choices, { FRONT_WEST: 'Запад', FRONT_CENTER: 'Центр', FRONT_EAST: 'Восток' });
    for (let i = 1; i <= (prefix === 'CORRIDOR' ? 7 : 3); i++) {
        const key = prefix + '_' + i;
        assignments[key] = choice(prefix + ' ' + i, key === 'CORRIDOR_1' ? 'FRONT' : 'NONE', choices);
    }
}

function gpsTable(s: Situation, c: Values, key: string, options: Options) {
    if (options.objectives === false) return [];
    const selected = places(s, c, key, key === 'GPS1' && !!c.GPS1_ACTIVE_ONLY).filter(
        (p) => !p.friendly || options.friendlyGPS !== false,
    );
    return selected.slice(0, +c[key + '_LIMIT']).map((p) => {
        const name = upper(p.name).replaceAll(' ', '').replace(/^FARP/, 'F').replace(/^FOB/, 'B');
        const digits = name.match(/\d+$/)?.[0].slice(-5) ?? '';
        const text = digits
            ? name.replace(/[\d-]+$/, '').slice(0, 5 - digits.length) + digits
            : name.slice(0, 5);
        return { ...xy(p), alt: s.height(p), text, note: upper(p.name) };
    });
}
function hornet(s: Situation, options: Options) {
    const line = (id: string, note: string, pts: Point[]) => ({
        id,
        note,
        num: 1,
        points: pts.map((p, i) => ({ ...xy(p), id: id + '_PT_' + (i + 1) })),
    });
    const c = options.settings!,
        advanced = options.advanced;
    function assigned(prefix: string, count: number) {
        const result: ReturnType<typeof line>[] = [];
        const used: Record<string, number> = {};
        for (let slot = 1; slot <= count; slot++) {
            const source = String(c[prefix + '_' + slot]);
            if (source === 'NONE') continue;
            let pts: Point[],
                note = source;
            if (source === 'FRONT') pts = s.front;
            else if (source.startsWith('FRONT_'))
                pts = band(s.front, ['FRONT_WEST', 'FRONT_CENTER', 'FRONT_EAST'].indexOf(source), 3);
            else {
                if (options.sectors === false) continue;
                const sector = sectorsFor(s, source)[used[source] ?? 0];
                if (!sector) continue;
                used[source] = (used[source] ?? 0) + 1;
                pts = close(sector.ring);
                note = sector.name;
            }
            if (pts.length < 2) continue;
            result.push({
                ...line(
                    (prefix === 'CORRIDOR' ? 'CORR' : prefix) + '_' + slot,
                    note,
                    simplify(pts, prefix === 'CORRIDOR' ? +c.CORRIDOR_PTS : 7),
                ),
                num: slot,
            });
        }
        return result;
    }
    const FLOT = advanced
        ? assigned('FLOT', 3)
        : s.blue
          ? [line('FLOT_1', 'BLUE SECTOR ' + s.blue.name, simplify(close(s.blue.ring), 7))]
          : [];
    const FAOR = advanced
        ? assigned('FAOR', 3)
        : s.red
          ? [line('FAOR_1', 'RED SECTOR ' + s.red.name, simplify(close(s.red.ring), 7))]
          : [];
    const corridors = advanced ? assigned('CORRIDOR', 7) : [line('CORR_1', 'FRONT', simplify(s.front, 14))];
    if (![...corridors, ...FLOT, ...FAOR].some((l) => l.note.startsWith('FRONT'))) {
        const slot = Array.from({ length: 7 }, (_, i) => i + 1).find(
            (i) => !corridors.some((l) => l.num === i),
        );
        if (!slot) throw Error('Missing front slot');
        corridors.push({ ...line('CORR_' + slot, 'FRONT', simplify(s.front, +c.CORRIDOR_PTS)), num: slot });
    }
    const { list, threats, ownThreats } = advanced ? enemyRings(s, c) : rings(s, 40, 10);
    const mez = list.map((t, i) => ({
        ...xy(t),
        num: i + 1,
        id: 'MEZ_THRTS_' + (i + 1),
        text: t.text,
        threat_type: t.name,
        threat_ring_radius: Math.round(t.range / 1852 / 0.01) / 100,
        threat_level: advanced ? +c.THREAT_LEVEL : layerOne.has(t.key) ? 1 : 2,
    }));
    const z = s.tanker;
    const SA = {
        CORRIDORS: corridors,
        ...(advanced
            ? corridors.some((l) => l.num === c.DEFAULT_CORRIDOR)
                ? { Default_CORRIDORS_Point: c.DEFAULT_CORRIDOR }
                : {}
            : { Default_CORRIDORS_Point: 1 }),
        FAOR_FLOT: { FLOT, FAOR },
        ...(advanced ? { Default_FAOR_Line: c.DEFAULT_FAOR } : s.red && { Default_FAOR_Line: 1 }),
        ...(advanced ? { Default_FLOT_Line: c.DEFAULT_FLOT } : s.blue && { Default_FLOT_Line: 1 }),
        ...(z && {
            Default_CAP_Point: 1,
            CAP_PTS: [
                {
                    id: 'CAP_PTS_1',
                    num: 1,
                    ...xy(z),
                    note: upper('TANKER ' + z.name),
                    course: z.course,
                    length: z.length,
                    diameter: z.width,
                    turn_direction: 'Left',
                },
            ],
        }),
        mirror_MEZ_THRTS: false,
        MEZ_THRTS: mez,
        Default_MEZ_THRTS_Level: advanced ? c.DEFAULT_MEZ_LVL : 1,
    };
    const objectives = s.objectives.filter((o) => !o.friendly || options.friendlyGPS !== false);
    const auto = advanced
        ? gpsTable(s, c, 'GPS1', options)
        : ranked(objectives, (o) => s.depth(o) + (o.friendly ? 1e9 : 0))
              .slice(0, 200)
              .map((o) => ({
                  ...xy(o),
                  alt: s.height(o),
                  text: o.owner[0].toUpperCase() + ' ' + o.code,
                  note: upper(o.owner + ' ' + o.label),
              }));
    const manual = (options.marks ?? []).map((p) => ({
        ...xy(p),
        alt: s.height(p),
        text: p.name,
        note: p.name,
    }));
    const first = prioritize(manual, auto, advanced ? +c.GPS1_LIMIT : 200);
    const second = advanced ? gpsTable(s, c, 'GPS2', options) : [];
    const numbered = (points: typeof first, start: number) =>
        points.map((p, i) => ({ ...p, wypt_num: start + i, id: 'GPS_WYPT' + (start + i) }));
    const gps = [...numbered(first, 1), ...numbered(second, 101)];
    const { alr67, friends } = editor[s.side];
    return {
        data: { SA, GPS_WYPT: gps, ALR67: c.cmds ? { ...alr67, CMDS: hornetCmds(c) } : alr67 },
        preview: gps.map((p) => ({ x: p.x, z: p.y, label: 'GPS' + p.wypt_num })),
        route: gps.slice(0, 59).map((p) => ({ x: p.x, z: p.y, name: p.note })),
        summary: {
            points: gps.length + mez.length + Number(!!z),
            lines: SA.CORRIDORS.length + FLOT.length + FAOR.length,
            details: {
                'Точки линий': [...SA.CORRIDORS, ...FLOT, ...FAOR].reduce(
                    (sum, line) => sum + line.points.length,
                    0,
                ),
                'Точки GPS': gps.length,
                'Позиции ПВО': mez.length,
                'Заправщик (CAP)': Number(!!z),
            },
        },
        stats: {
            corridor: corridors.reduce((n, l) => n + l.points.length, 0),
            flot: FLOT.length,
            faor: FAOR.length,
            cap: Number(!!z),
            threats,
            ownThreats,
            layer1: mez.filter((m) => m.threat_level === 1).length,
            gps: gps.length,
            rwrFriends: friends,
        },
    };
}

export const f18: Preset = {
    app: 'FA18C',
    settings: {
        'GPS 1 · 1–100': {
            ...selection('GPS1', bases, 'ALL', 100, 100),
            GPS1_ACTIVE_ONLY: flag('Только активные сектора', true),
        },
        'GPS 2 · 101–200': selection('GPS2', posts, 'ENEMY', 100, 100),
        'Линии SA': assignments,
        'SA · значения по умолчанию': {
            DEFAULT_CORRIDOR: num('Коридор (0 — нет)', 1, 0, 7),
            DEFAULT_FLOT: num('FLOT (4 — нет)', 4, 1, 4),
            DEFAULT_FAOR: num('FAOR (4 — нет)', 4, 1, 4),
            DEFAULT_MEZ_LVL: num('MEZ (4 — нет)', 4, 1, 4),
            THREAT_LEVEL: num('Уровень угроз', 1, 1, 3),
            ...defence(40),
        },
        ...avionics(false),
    },
    description: 'Две таблицы GPS · линии SA',
    omit: [],
    name: 'F/A-18C',
    model: 'Hornet',
    options: {
        objectives: { label: 'Точки GPS' },
        friendlyGPS: { label: 'Свои точки GPS', requires: 'objectives' },
        threats,
        sectors,
        tanker: { label: 'Орбита заправщика (CAP)', needsGroups: true },
    },
    build: hornet,
};
