import { prioritize } from './common.ts';
import { type Situation } from '../map.ts';
import { type Point, simplify, close } from '../geometry.ts';
import { type Preset, type Options } from './common.ts';
import {
    type Values,
    type Sections,
    type Fields,
    choice,
    num,
    flag,
    selection,
    bases,
    posts,
    defence,
    sectorChoices,
} from './settings.ts';
import { places, sectorsFor, enemyRings, waypoint } from './routes.ts';

const pages = [
    '',
    'ADI',
    'ARMT',
    'HSI',
    'TSD',
    'ENG',
    'HUD',
    'AARDR',
    'AGRDR',
    'TEWS',
    'TPOD',
    'AGDLVRY',
    'TF',
    'SMART',
    'SIT',
];
const modes = ['', 'AA', 'AG', 'NAV'];
const displays = {
    Pilot: ['LeftMPD', 'RightMPD', 'MPCD'],
    WSO: ['LeftMPCD', 'LeftMPD', 'RightMPD', 'RightMPCD'],
};
const slots = ['First', 'Second', 'Third'];
const styles = { solid: 'Сплошная', dash: 'Штрих', dot: 'Точки', dotdash: 'Штрихпунктир' };
const settings: Sections = {};
for (const route of ['A', 'B', 'C']) {
    const k = 'ROUTE_' + route;
    settings['Маршрут ' + route] = {
        ...selection(
            k,
            route === 'A' ? bases : route === 'B' ? posts : 'AIRFIELDS',
            route === 'C' ? 'OWN' : 'ENEMY',
            99,
            99,
            route === 'A' ? 50 : route === 'B' ? 20 : 0,
            route === 'B' ? 'EAST_WEST' : 'FRONT',
        ),
        [k + '_TARGET']: flag('Целевые точки', route !== 'C'),
    };
}
settings['Карта SIT'] = {
    MAX_WP: num('Общий предел на маршрут', 99, 1, 99),
    FRONT_PTS: num('Точки фронта', 30, 2, 100),
    FRONT_COLOR: { label: 'Цвет фронта', value: '#ff0000' },
    FRONT_STYLE: choice('Линия фронта', 'solid', styles),
    SECTOR_SOURCE: choice('Сектора', 'NONE', sectorChoices),
    SECTOR_COLOR: { label: 'Цвет секторов', value: '#ffffff' },
    SECTOR_STYLE: choice('Контур сектора', 'dot', styles),
    ...defence(30, 0),
    RING_PTS: num('Сегменты кольца', 24, 8, 48),
    RING_COLOR: { label: 'Цвет ПВО', value: '#ffff00' },
    RING_STYLE: choice('Контур ПВО', 'dash', styles),
};
for (const [seat, screens] of Object.entries(displays)) {
    const fields: Fields = {};
    for (const screen of screens)
        slots.forEach((_, i) => {
            const key = 'DISPLAYS.' + seat + '.' + screen + '.' + (i + 1);
            fields[key + '.page'] = choice(
                screen + ' · ' + (i + 1),
                '',
                Object.fromEntries(pages.map((p) => [p, p || 'Не менять'])),
            );
            fields[key + '.mode'] = choice('Режим', 'NAV', { AA: 'A/A', AG: 'A/G', NAV: 'NAV' });
        });
    settings['Дисплеи · ' + seat] = fields;
}
settings['Оборудование'] = {
    'MISC.Bingo': num('Bingo, lb', 0, 0, 99999),
    'MISC.CARAALOW': num('CARA ALOW, ft', 0, 0, 99999),
    'MISC.TACANChannel': num('Канал TACAN', 0, 0, 126),
    'MISC.TACANBand': choice('Диапазон', 'X', { X: 'X', Y: 'Y' }),
    'MISC.TACANMode': choice('Режим', 'TR', { TR: 'TR', AA: 'AA' }),
    'MISC.TACANOn': flag('Включить TACAN', true),
    'MISC.ILSFrequency': num('ILS, МГц', 0, 0, 112, 0.05),
    'MISC.TGPCode': num('Код TGP', 0, 0, 9999),
};
function equipment(c: Values) {
    const Displays: Record<string, Record<string, Record<string, number>>> = {};
    for (const [seat, screens] of Object.entries(displays))
        for (const screen of screens)
            slots.forEach((slot, i) => {
                const key = 'DISPLAYS.' + seat + '.' + screen + '.' + (i + 1);
                const page = pages.indexOf(String(c[key + '.page']));
                if (page <= 0) return;
                const block = ((Displays[seat] ??= {})[screen] ??= {});
                block[slot + 'Display'] = page;
                block[slot + 'DisplayMode'] = modes.indexOf(String(c[key + '.mode']));
            });
    const Misc: Values = {};
    for (const [key, update] of Object.entries({
        Bingo: 'Bingo',
        CARAALOW: 'CARAALOW',
        TACANChannel: 'TACAN',
        ILSFrequency: 'ILS',
        TGPCode: 'LaserSettings',
    })) {
        if (!c['MISC.' + key]) continue;
        Misc[key] = c['MISC.' + key];
        Misc[update + 'ToBeUpdated'] = true;
    }
    if (Misc.TACANChannel) {
        Misc.TACANBand = Number(c['MISC.TACANBand'] === 'Y');
        Misc.TACANMode = Number(c['MISC.TACANMode'] === 'AA');
        Misc.TACANState = Number(c['MISC.TACANOn']);
    }
    return { Displays, Misc };
}
function eagle(s: Situation, o: Options) {
    const c = o.settings!;
    const { Displays, Misc } = equipment(c);
    const Upload: Values = {
        DisplayUploadMode: 1,
        Radios: false,
        Displays: !!Object.keys(Displays).length,
        SmartWeapons: false,
        Misc: !!Object.keys(Misc).length,
        Kneeboard: false,
    };
    const routes: Record<string, object> = {},
        counts: Record<string, number> = {};
    const preview = [];
    for (const id of ['A', 'B', 'C']) {
        const key = 'ROUTE_' + id;
        const selected = prioritize(
            id === 'A' ? (o.marks ?? []) : [],
            places(s, c, key),
            Math.min(+c.MAX_WP, +c[key + '_LIMIT']),
        );
        preview.push(...selected.map((p, i) => ({ x: p.x, z: p.z, label: id + (i + 1) })));
        const Waypoints = selected.map((p, i) => ({ ...waypoint(s, p, i + 1), Target: c[key + '_TARGET'] }));
        counts[id] = Waypoints.length;
        Upload['Route' + id] = !!Waypoints.length;
        if (Waypoints.length) routes['Route' + id] = { FirstAllowedWaypointNumber: 1, Waypoints };
    }
    const round = (x: number) => Math.round(x * 1e6) / 1e6;
    const coord = (p: Point) => {
        const { lat, lng } = s.coords(p.x, p.z);
        return [round(lng), round(lat)];
    };
    const feature = (key: string, name: string, points: number[][]) => ({
        type: 'Feature',
        properties: { name, side: 'all', color: c[key + '_COLOR'], style: c[key + '_STYLE'] },
        geometry:
            key === 'FRONT'
                ? { type: 'LineString', coordinates: points }
                : { type: 'Polygon', coordinates: [points] },
    });
    const path = simplify(s.front, +c.FRONT_PTS).map(coord);
    const sectors = sectorsFor(s, String(c.SECTOR_SOURCE))
        .slice(0, 31)
        .map((sec, i) =>
            feature(
                'SECTOR',
                'SARMAT SECTOR ' + (sec.name || i + 1),
                close(simplify(sec.ring, 63)).map(coord),
            ),
        );
    const rings = enemyRings(s, c, Math.min(+c.THREATS, 31 - sectors.length)).list.map((t) => {
        const { lat, lng } = s.coords(t.x, t.z),
            radius = t.range / 111320;
        const points = Array.from({ length: +c.RING_PTS }, (_, i) => {
            const a = (2 * Math.PI * i) / +c.RING_PTS;
            return [
                round(lng + (radius * Math.sin(a)) / Math.cos((lat * Math.PI) / 180)),
                round(lat + radius * Math.cos(a)),
            ];
        });
        return feature('RING', t.key + ' ' + (t.range / 1852).toFixed(1) + 'NM', [...points, points[0]]);
    });
    const drawings = Object.entries({
        front: [feature('FRONT', 'SARMAT FLOT', path)],
        sectors,
        threats: rings,
    })
        .filter(([, f]) => f.length)
        .map(([key, features]) => ({
            name: 'SARMAT ' + key + '.geojson',
            geojson: { type: 'FeatureCollection', features },
        }));
    return {
        data: {
            Aircraft: 'F15E',
            Version: 2,
            Upload,
            ...routes,
            ...(Upload.Displays && { Displays }),
            ...(Upload.Misc && { Misc }),
            drawings,
        },
        preview,
        stats: counts,
        summary: {
            points: counts.A + counts.B + counts.C,
            lines: 1 + sectors.length + rings.length,
            details: {
                'Точки фронта': path.length,
                'Маршрут A': counts.A,
                'Маршрут B': counts.B,
                'Маршрут C': counts.C,
                Секторы: sectors.length,
                'Кольца ПВО': rings.length,
            },
        },
    };
}
export const f15: Preset = {
    name: 'F-15E',
    model: 'Strike Eagle',
    app: 'F15E',
    json: true,
    settings,
    options: {},
    build: eagle,
};
