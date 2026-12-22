import { type Point, inside, ranked } from '../geometry.ts';
import { type Situation, upper, rings } from '../map.ts';
import type { Values } from './settings.ts';

export type Place = Point & { name: string; friendly: boolean };
export function places(s: Situation, c: Values, key: string, active = false) {
    const sources = String(c[key + '_SOURCES']).split(',');
    const pool: Place[] = [];
    if (sources.includes('AIRFIELDS')) pool.push(...s.objectives.filter((o) => o.kind === 'Airfield'));
    if (sources.includes('FARPS')) pool.push(...s.farps.map((o) => ({ ...o, name: o.label })));
    if (sources.includes('STRONGPOINTS')) pool.push(...s.posts);
    if (sources.includes('STRONGHOLDS')) pool.push(...s.objectives.filter((o) => o.kind === 'Stronghold'));
    if (sources.includes('GROUPS')) pool.push(...s.groups.map((g) => ({ ...g, name: g.type })));
    const side = c[key + '_SIDE'],
        range = Number(c[key + '_NM']) * 1852;
    const result = pool.filter(
        (p) =>
            (side === 'ALL' || p.friendly === (side === 'OWN')) &&
            (!range || s.depth(p) <= range) &&
            (!active || !s.sectors.length || s.activeSectors.some((sec) => inside(p, sec.ring))),
    );
    const byName = (a: Place, b: Place) => a.name.localeCompare(b.name);
    switch (c[key + '_ORDER']) {
        case 'MAP':
            return result;
        case 'NAME':
            return result.sort(byName);
        case 'WEST_EAST':
            return result.sort((a, b) => a.z - b.z || byName(a, b));
        case 'EAST_WEST':
            return result.sort((a, b) => b.z - a.z || byName(a, b));
        case 'NORTH_SOUTH':
            return result.sort((a, b) => b.x - a.x || byName(a, b));
        case 'SOUTH_NORTH':
            return result.sort((a, b) => a.x - b.x || byName(a, b));
        case 'FRONT_FAR':
            return ranked(result, (p) => -s.depth(p));
        default:
            return ranked(result, s.depth);
    }
}
export function sectorsFor(s: Situation, source: string) {
    if (source === 'ACTIVE_SECTORS') return s.activeSectors;
    if (source === 'ALL_SECTORS') return s.sectors;
    if (source === 'NONE') return [];
    return s.sectors.filter((sec) => (sec.owner === s.side) === (source === 'OWN_SECTORS'));
}
export function enemyRings(s: Situation, c: Values, max = Number(c.THREATS)) {
    return rings(s, max, 0, max, Number(c.MIN_RANGE), Number(c.DEDUP_M));
}
function dm(value: number, lat: boolean) {
    const total = Math.round(Math.abs(value) * 60000);
    const direction = (lat ? 'NS' : 'EW')[Number(value < 0)];
    return (
        direction +
        ' ' +
        String(Math.floor(total / 60000)).padStart(lat ? 2 : 3, '0') +
        '°' +
        ((total % 60000) / 1000).toFixed(3).padStart(6, '0') +
        '’'
    );
}
export function waypoint(s: Situation, p: Point & { name: string }, Sequence: number) {
    const { lat, lng, height } = s.coords(p.x, p.z);
    return {
        Sequence,
        Name: upper(p.name, 12),
        Latitude: dm(lat, true),
        Longitude: dm(lng, false),
        Elevation: Math.round(height * 3.28084),
    };
}
