import { type Point, distance } from '../geometry.ts';
import catalog from '../catalog.json' with { type: 'json' };
export const symbols: Record<string, number[]> = {
    armor: [14, 34],
    mech: [29, 43],
    arty: [23, 39],
    inf: [22, 41],
    generic: [24, 46],
};
export const targetIds: Record<string, number> = catalog.apacheIds;

// The highest priority point remains the centre of its cluster.
export function cluster<T extends Point>(list: T[], key: (p: T) => string | boolean, radius = 2000) {
    const sets: T[][] = [];
    for (const p of list) {
        const group = sets.find(([first]) => key(p) === key(first) && distance(p, first) < radius);
        if (group) group.push(p);
        else sets.push([p]);
    }
    return sets;
}
