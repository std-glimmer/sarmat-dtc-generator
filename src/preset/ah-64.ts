import { prioritize } from './common.ts';
import { places } from './routes.ts';
import { type Preset, type Options } from './common.ts';
import { type Point, distance, ranked, simplify, xy } from '../geometry.ts';
import { type Situation, definitions, majority, upper } from '../map.ts';
import { cluster, symbols, targetIds } from './apache-symbols.ts';
import { missions, settings } from './apache-missions.ts';

type SymbolPoint = Point & { friendly: boolean; id: number; note: string; text?: string };
type Target = Point & { ad: string; count: number; note: string };
const pad = (n: number) => String(n).padStart(2, '0');
const sum = (items: { count: number }[]) => items.reduce((n, g) => n + g.count, 0);

function apache(s: Situation, options: Options, spawn?: Point) {
    const base = spawn ? s.depth(spawn) : Infinity;
    const range = (p: Point) => (spawn ? distance(p, spawn) : 0);
    const score = (p: Point & { friendly: boolean }) =>
        (s.depth(p) + 0.5 * range(p)) * (p.friendly ? 1 : 0.7);
    const reach = (t: Target) => Math.min(definitions[t.ad]?.range ?? 0, 15000);
    const inArea = (p: Point, extra = 0) => range(p) - extra <= base + 80000;
    const bases = s.farps
        .filter((f) => inArea(f) && (!f.friendly || s.depth(f) <= base + 5000))
        .map((f) => ({ ...f, count: 0 }));
    const units =
        options.units === false
            ? []
            : s.groups.filter((g) => !g.ad && inArea(g) && (!g.friendly || s.depth(g) <= 10000));
    const free = ranked(units, score).filter((g) => {
        const f = bases.find((p) => p.friendly === g.friendly && distance(p, g) < 2000);
        if (f) f.count += g.count;
        return !f;
    });
    const markers: SymbolPoint[] = bases.map((f) => ({
        ...f,
        id: 68,
        note: f.label + (f.friendly ? ' OWN' : ' ENEMY') + (!f.friendly && f.count ? ' X' + f.count : ''),
    }));
    const groups = cluster(free, (g) => g.friendly);
    for (const members of groups) {
        const { x, z, friendly } = members[0];
        const category = majority(members);
        const representative =
            ranked(
                members.filter((g) => g.category === category),
                (g) => -g.count,
            )[0] ?? members[0];
        const count = sum(members);
        const label = category === 'generic' ? 'UNIT' : category;
        const suffix = members.length > 1 ? ' ' + members.length + ' GRP' : '';
        markers.push({
            x,
            z,
            friendly,
            id: symbols[category][friendly ? 0 : 1],
            text: String(Math.min(count, 999)),
            note: (friendly ? 'OWN ' : 'ENEMY ') + label + ' X' + count + suffix + ' ' + representative.type,
        });
    }
    const selected = ranked(markers, score).slice(0, 49);
    const ordered = ranked(selected, (p) => score(p) + (p.friendly ? (p.id === 68 ? 0 : 2) : 1) * 1e9);
    let own = 0,
        enemy = 0;
    const controls = ordered.map((p, i) => ({
        ...xy(p),
        alt: s.height(p),
        num: 51 + i,
        id: p.id,
        note: upper(p.note, 40),
        text: p.text ?? (p.friendly ? 'F' + pad(++own) : 'E' + pad(++enemy)),
    }));

    const targets: Target[] = [];
    for (const g of s.airDefence) {
        if (g.ad && !g.friendly)
            targets.push({ ...g, ad: g.ad, note: g.ad + (g.lead ? '' : ' + ' + g.type) + ' X' + g.count });
    }
    for (const p of s.sites) {
        if (!p.friendly) targets.push({ ...p, count: 0, note: p.ad + ' SITE ' + p.name });
    }
    const visible = targets.filter((p) => inArea(p, reach(p)));
    const sites = cluster(
        ranked(visible, (p) => s.depth(p) - reach(p) + 0.5 * range(p)),
        (t) => t.ad,
    );
    const threats = sites.slice(0, 25).map((members, i) => {
        const seed = members[0],
            count = sum(members);
        const note =
            members.length === 1
                ? seed.note
                : seed.ad + (count ? ' X' + count : '') + ' ' + members.length + ' GRP';
        return {
            ...xy(seed),
            alt: s.height(seed),
            num: i + 1,
            id: targetIds[seed.ad] ?? 2,
            note: upper(note, 40),
            text: 'T' + pad(i + 1),
        };
    });
    const front = simplify(s.front, 46);
    const Lines = [];
    for (let i = 0; i < front.length - 1; i += 3) {
        Lines.push({ note: 'FRONT', text: '', type_num: 4, vertices: front.slice(i, i + 4).map(xy) });
    }
    const pins = (options.marks ?? []).map((p, i) => ({
        ...xy(p),
        alt: s.height(p),
        num: i + 1,
        id: 6,
        note: p.name,
        text: p.name,
    }));
    const Points = {
        ...(pins.length ? { WPTHZ: { isEnabled: true, POINTS: pins } } : {}),
        CTRLM: { isEnabled: true, POINTS: controls },
        TGT: { isEnabled: true, POINTS: threats },
    };
    const NAV = { MissionFile: 1, Mission_1: { Points, Lines } };
    return {
        preview: [...pins, ...controls].map((p) => ({
            x: p.x,
            z: p.y,
            label: p.num < 51 ? p.text : 'C' + p.num,
        })),
        data: { NAV },
        summary: {
            points: controls.length + threats.length + pins.length,
            lines: Lines.length,
            details: {
                'Точки линий': front.length,
                'Метки CTRLM': controls.length,
                'Из них баз': own + enemy,
                'Цели TGT': threats.length,
            },
        },
        stats: {
            ctrlm: controls.length,
            tgt: threats.length,
            lines: Lines.length,
            farps: own + enemy,
            enemy: selected.filter((p) => !p.friendly).length,
            merged: units.length - groups.length + visible.length - sites.length,
        },
    };
}

export const ah64: Preset = {
    waypointSource: (map, c, marks) => prioritize(marks, places(map, c, 'WP'), +c.WP_LIMIT),
    app: 'AH64D',
    settings,
    description: 'Две миссии · запад и восток',
    omit: [],
    name: 'AH-64D',
    model: 'Apache',
    base: true,
    options: {
        objectives: { label: 'Места посадки и снабжение' },
        threats: { label: 'Цели ПВО (TGT)', needsGroups: true },
        units: { label: 'Наземные группы', needsGroups: true },
    },
    build: (s, o, spawn) => (o.advanced ? missions(s, o, spawn) : apache(s, o, spawn)),
};
