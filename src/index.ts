import { f15 } from './preset/f-15.ts';
import { normalize } from './preset/settings.ts';
import { waypoint } from './preset/routes.ts';
export { normalize };
import { valid, type Point } from './geometry.ts';
import { type Coordinates, type Snapshot, situation } from './map.ts';
import { selectLayers, type Options } from './preset/common.ts';
import { f16 } from './preset/f-16.ts';
import { f18 } from './preset/f-18.ts';
import { f14 } from './preset/f-14.ts';
import { ah64 } from './preset/ah-64.ts';

export const presets = {
    'F-16C_50': f16,
    'FA-18C_hornet': f18,
    'F-14BU': f14,
    'AH-64D_BLK_II': ah64,
    'F-15ESE': f15,
};

export function build(
    snapshot: Snapshot,
    type: keyof typeof presets,
    coords: Coordinates,
    spawn?: Point,
    options: Options = {},
) {
    if (!Object.hasOwn(presets, type)) throw Error('Unsupported aircraft');
    const preset = presets[type];
    const map = situation(snapshot, coords);
    const settings = normalize(preset.settings, options.settings);
    const s = selectLayers(map, options);
    const marks = options.marks ?? [];
    if (marks.length > 3 || marks.some((p) => !valid(p) || !['MAP', 'RLA', 'RLB'].includes(p.name)))
        throw Error('Invalid map selection');
    const { data, stats, summary, route, preview } = preset.build(s, { ...options, settings }, spawn);
    const modern = preset.json;
    let extra;
    if (options.waypoints && !modern) {
        const points = preset.waypointSource?.(map, settings, marks) ?? route ?? [];
        const Waypoints = points.map((p, i) => waypoint(map, p, i + (preset.firstWaypoint ?? 1)));
        if (Waypoints.length)
            extra = {
                file: 'SARMAT.json',
                count: Waypoints.length,
                json: JSON.stringify(
                    {
                        Aircraft: preset.app,
                        Version: 2,
                        Upload: { Waypoints: true },
                        Waypoints: { Waypoints },
                    },
                    null,
                    2,
                ),
            };
    }
    const content = { type, name: 'SARMAT', terrain: s.terrain, ...data };
    const json = JSON.stringify(
        modern ? data : { data: content, name: '', type },
        (_, v) => {
            if (typeof v !== 'number') return v;
            if (!Number.isFinite(v)) throw Error('Invalid DTC number');
            return Number(v.toPrecision(14));
        },
        2,
    );
    if (marks.length) summary.details['Из них с карты'] = marks.length;
    return { preview, extra, file: modern ? 'SARMAT.json' : 'SARMAT_' + type + '.dtc', json, stats, summary };
}
