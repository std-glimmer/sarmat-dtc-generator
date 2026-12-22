import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { build } from '../src/index.ts';

const fixture = (name) => JSON.parse(readFileSync(new URL('./fixtures/' + name + '.json', import.meta.url)));
const status = fixture('status');
const { groups } = fixture('units');
const coords = (x, z) => ({ lat: 35 + x / 111000, lng: 39 + z / 91000, height: 123.4 });
for (const [name, spawn] of Object.entries({
    blue_nospawn: null,
    red_nospawn: null,
    blue_taftanaz: { x: 103379, z: 83165 },
    red_hama: { x: 8419, z: 75521 },
})) {
    const side = name.split('_')[0];
    for (const [type, ref] of Object.entries(fixture(name))) {
        test(name + ' ' + type, () => {
            const result = build({ status, groups, side }, type, coords, spawn);
            assert.equal(result.file, ref.file);
            assert.deepEqual(result.stats, ref.stats);
            assert.deepEqual(JSON.parse(result.json), { name: '', type, data: ref.content });
        });
    }
}

const ground = { cat: 'ground', type: 'BMP-2', count: 3, x: 100, z: 100, side: 'blue' };
const minimal = {
    theatre: 'Caucasus',
    front: [
        { x: 0, z: 0 },
        { x: 0, z: 2000 },
    ],
    objectives: [{ x: 400, z: 300, kind: 'FARP', owner: 'red', name: '1-1' }],
    strong: [{ x: 200, z: 400, kind: 'SAM', side: 'red', name: 'SAM Buk' }],
    live: { flights: [{ x: 500, z: 1600, side: 'blue', what: 'Tanker', name: 'Texaco' }] },
};
function generate(type, groups, status = minimal) {
    const result = build({ side: 'blue', status, groups }, type, coords);
    return { stats: result.stats, data: JSON.parse(result.json).data };
}
test('Without usable ground positions only the front and objective points remain', () => {
    for (const type of Object.keys(fixture('blue_nospawn'))) {
        const { stats, data } = generate(type, [
            { ...ground, x: null },
            { ...ground, cat: 'ship' },
        ]);
        assert.equal(data.terrain, 'Caucasus');
        assert.equal(stats.threats ?? stats.tgt ?? 0, 0);
        assert.equal(stats.dest ?? stats.gps ?? stats.ctrlm ?? stats.points, 1);
        assert.equal(
            stats.front ?? stats.corridor ?? stats.linePoints ?? stats.lines,
            type === 'AH-64D_BLK_II' ? 1 : 2,
        );
        assert.equal(stats.cap ?? stats.tanker ?? 0, 0);
    }
});
test('Visible threats and support flights use aircraft-specific layers and units', () => {
    const jet = generate('F-16C_50', [ground]);
    assert.equal(jet.stats.tanker, 5);
    assert.equal(jet.data.MPD.DEST[0].text, 'TNK');
    assert.equal(jet.data.MPD.THREAT_PTS[0].radius, 50000);
    const hornet = generate('FA-18C_hornet', [ground]);
    assert.equal(hornet.data.SA.CAP_PTS[0].course, 90);
    assert.equal(hornet.data.SA.MEZ_THRTS[0].threat_ring_radius, 27);
    const hidden = { ...minimal, strong: [{ ...minimal.strong[0], fog: 'blue' }] };
    assert.equal(generate('F-16C_50', [ground], hidden).stats.threats, 0);
});
test('Apache merges nearby groups and labels a single target for a covered site', () => {
    const enemy = { ...ground, side: 'red', type: 'Buk', count: 1 };
    const { data, stats } = generate('AH-64D_BLK_II', [ground, { ...ground, z: 101 }, enemy]);
    assert.equal(stats.tgt, 1);
    assert.equal(stats.merged, 1);
    assert.equal(data.NAV.Mission_1.Points.TGT.POINTS[0].text, 'T01');
    assert(data.NAV.Mission_1.Points.CTRLM.POINTS.some((p) => p.text === '6'));
});
test('Invalid aircraft, coalition and incomplete front are rejected', () => {
    assert.throws(() => generate('unknown', []));
    assert.throws(() => build({ side: 'invalid', status, groups }, 'F-14BU', coords));
    assert.throws(() => generate('F-14BU', [], { ...minimal, front: [] }));
});

function configured(type, options, map = status, units = groups) {
    const result = build({ status: map, groups: units, side: 'blue' }, type, coords, undefined, options);
    return { data: JSON.parse(result.json).data, stats: result.stats };
}

test('Viper support points and lines can be switched independently of objectives', () => {
    const map = {
        ...minimal,
        live: {
            flights: [
                ...minimal.live.flights,
                { x: 400, z: 1000, side: 'blue', what: 'AWACS', name: 'Magic' },
            ],
        },
    };
    const viper = (options) => configured('F-16C_50', options, map, [ground]).data.MPD;
    assert.deepEqual(
        viper({ objectives: false }).DEST.map((p) => p.text),
        ['AWC', 'TNK'],
    );
    const mpd = viper({ tanker: false, threats: false, objectives: false });
    assert.deepEqual(mpd.THREAT_PTS, []);
    assert(mpd.GEO_LINES.every((p) => p.L1 && !p.L4));
    assert.deepEqual(
        mpd.DEST.map((p) => p.text),
        ['AWC'],
    );
    assert.equal(viper({ awacs: false, tanker: false, objectives: false }).DEST, undefined);
    assert.equal(configured('F-16C_50', { sectors: false }).stats.sectors, 0);
});

test('Hornet exports only enemy GPS points and omits disabled SA layers', () => {
    const { data } = configured('FA-18C_hornet', { friendlyGPS: false, threats: false, sectors: false });
    assert(data.GPS_WYPT.length && data.GPS_WYPT.every((p) => p.text.startsWith('R ')));
    assert.deepEqual(data.SA.MEZ_THRTS, []);
    assert.deepEqual(data.SA.FAOR_FLOT, { FAOR: [], FLOT: [] });
    assert.equal(data.SA.Default_FLOT_Line, undefined);
    const { data: stripped } = configured('FA-18C_hornet', { objectives: false, tanker: false }, minimal, [
        ground,
    ]);
    assert.deepEqual(stripped.GPS_WYPT, []);
    assert.equal(stripped.SA.CAP_PTS, undefined);
    assert(stripped.SA.CORRIDORS[0].points.length > 0);
});

test('Tomcat reallocates line slots before selecting extra points', () => {
    const { stats } = configured('F-14BU', { sectors: false, friendlyPoints: false });
    assert.equal(stats.lines, 1);
    assert.equal(stats.enemy, stats.points);
    assert.equal(stats.points + stats.linePoints, 50);
    const { data } = configured('F-14BU', { objectives: false, threats: false });
    assert.deepEqual(data.NAV[0].additional_points, []);
});

test('Apache separates control markers, bases and air defence targets', () => {
    const { stats } = configured('AH-64D_BLK_II', { units: false });
    assert(stats.farps && stats.tgt);
    assert.equal(stats.ctrlm, stats.farps);
    const { data } = configured('AH-64D_BLK_II', { objectives: false, threats: false, units: false });
    const mission = data.NAV.Mission_1;
    assert.deepEqual(mission.Points.TGT.POINTS, []);
    assert.deepEqual(mission.Points.CTRLM.POINTS, []);
    assert(mission.Lines.length);
});

test('Summary counts match exported records and shared line vertices', () => {
    function check(type, options, counts) {
        const { json, summary } = build({ side: 'blue', status, groups }, type, coords, undefined, options);
        const [points, lines, vertices] = counts(JSON.parse(json).data);
        assert.deepEqual(
            [summary.points, summary.lines, summary.details['Точки линий']],
            [points, lines, vertices],
            type,
        );
    }
    for (const options of [{}, { sectors: false, threats: false, units: false, objectives: false }]) {
        check('F-16C_50', options, ({ MPD }) => [
            (MPD.DEST?.length ?? 0) + MPD.THREAT_PTS.length,
            new Set(MPD.GEO_LINES.flatMap((p) => Object.keys(p).filter((k) => /^L[1-4]$/.test(k) && p[k])))
                .size,
            MPD.GEO_LINES.length,
        ]);
        check('FA-18C_hornet', options, ({ SA, GPS_WYPT }) => {
            const lines = [...SA.CORRIDORS, ...SA.FAOR_FLOT.FLOT, ...SA.FAOR_FLOT.FAOR];
            return [
                GPS_WYPT.length + SA.MEZ_THRTS.length + (SA.CAP_PTS?.length ?? 0),
                lines.length,
                lines.flatMap((line) => line.points).length,
            ];
        });
        check('F-14BU', options, ({ NAV: [nav] }) => [
            nav.additional_points.length,
            nav.lines.length,
            nav.lines.flatMap((line) => line.points).length,
        ]);
        check('AH-64D_BLK_II', options, ({ NAV }) => {
            const { Points, Lines } = NAV.Mission_1;
            return [
                Points.TGT.POINTS.length + Points.CTRLM.POINTS.length,
                Lines.length,
                Lines.flatMap((line, i) => line.vertices.slice(i ? 1 : 0)).length,
            ];
        });
    }
});
