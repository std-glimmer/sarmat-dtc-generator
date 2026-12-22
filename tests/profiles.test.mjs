import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, presets, normalize } from '../src/index.ts';
import { band, crosses } from '../src/geometry.ts';

const fixture = (name) => JSON.parse(readFileSync('tests/fixtures/' + name + '.json'));
const coords = (x, z) => ({ lat: 35 + x / 111000, lng: 39 + z / 91000, height: 100 });
const status = fixture('status'),
    { groups } = fixture('units');
const snapshot = { status, groups, side: 'blue' };
const front = [
    { x: 0, z: -30000 },
    { x: 0, z: 30000 },
];
const group = (x, z, side = 'red', type = 'BMP-2') => ({ x, z, side, type, cat: 'ground', count: 2 });
const small = { side: 'blue', status: { front, theatre: 'Caucasus', objectives: [] }, groups: [group(0, 0)] };
function run(type, settings = {}, map = snapshot, flags = {}) {
    const result = build(map, type, coords, undefined, {
        advanced: true,
        settings,
        waypoints: true,
        ...flags,
    });
    const doc = JSON.parse(result.json);
    return { ...result, data: doc.data ?? doc, wp: result.extra && JSON.parse(result.extra.json) };
}
test('F-15E uses one Modern/DCS-DTC document, route settings and optional equipment', () => {
    const { data, extra } = run('F-15ESE', {
        'DISPLAYS.Pilot.LeftMPD.1.page': 'TSD',
        'DISPLAYS.WSO.RightMPCD.3.page': 'SIT',
        'MISC.Bingo': 4200,
        'MISC.TACANChannel': 44,
        'MISC.TACANBand': 'Y',
        'MISC.TACANOn': false,
        ROUTE_A_LIMIT: 2,
        ROUTE_B_LIMIT: 0,
    });
    assert.equal(extra, undefined);
    assert.equal(data.Version, 2);
    assert.equal(data.Upload.RouteB, false);
    assert(!data.RouteB);
    assert.equal(data.RouteA.Waypoints.length, 2);
    assert.equal(data.RouteA.Waypoints[0].Target, true);
    assert.equal(data.RouteC.Waypoints[0].Target, false);
    assert.equal(data.Displays.Pilot.LeftMPD.FirstDisplay, 4);
    assert.equal(data.Displays.WSO.RightMPCD.ThirdDisplay, 14);
    assert.equal(data.Misc.TACANState, 0);
    assert.equal(data.Misc.TACANBand, 1);
    assert.equal(data.Misc.BingoToBeUpdated, true);
    assert.equal(data.drawings.length, 1);
});
test('SIT reserves the first shape for the front then sectors, and closes polygons', () => {
    const sectors = Array.from({ length: 40 }, (_, i) => ({
        owner: 'blue',
        name: 'S' + i,
        ring: Array.from({ length: 100 }, (_, j) => [Math.cos(j / 16) * 100, Math.sin(j / 16) * 100]),
    }));
    const map = {
        ...small,
        status: { ...small.status, geo: { sectors } },
        groups: [group(0, 1, 'red', 'Buk')],
    };
    const { data } = run('F-15ESE', { SECTOR_SOURCE: 'ACTIVE_SECTORS', THREATS: 24 }, map);
    const shapes = data.drawings.flatMap((d) => d.geojson.features);
    assert.equal(shapes.length, 32);
    assert.equal(shapes[0].geometry.type, 'LineString');
    for (const shape of shapes.slice(1)) {
        const points = shape.geometry.coordinates[0];
        assert(points.length <= 64);
        assert.deepEqual(points[0], points.at(-1));
    }
    const threat = run('F-15ESE', { THREATS: 3 }, map).data.drawings[1];
    assert.equal(threat.geojson.features[0].geometry.coordinates[0].length, 25);
});
test('Viper reserves GEO 42–55, balances DEST and applies CMDS and all colors', () => {
    const objectives = Array.from({ length: 32 }, (_, i) => ({
        x: 1000 * i,
        z: 0,
        name: 'A' + i,
        kind: 'Airfield',
        owner: i < 16 ? 'red' : 'blue',
    }));
    const { data, wp } = run(
        'F-16C_50',
        { cmds: true, colors: true, 'CMDS.MAN1.chaffBQ': 7, 'COLR.MFDFCR_SOIBox': '3' },
        { ...snapshot, status: { ...status, objectives } },
    );
    const { MPD } = data;
    assert.equal(MPD.GEO_LINES.at(-1).id, 'GEO_LINES41');
    assert.equal(MPD.DEST.at(-1).id, 'DEST99');
    assert.equal(MPD.DEST.filter((p) => p.note.startsWith('RED:')).length, 10);
    assert.equal(MPD.CMDS.CMDSProgramSettings.MAN1.Chaff.BurstQuantity, 7);
    assert.equal(Object.keys(data.COLR).length, 65);
    assert.equal(data.COLR.MFDFCR_SOIBox, 3);
    assert.equal(wp.Waypoints.Waypoints.length, 19);
    assert(!run('F-16C_50', { DEST_LIMIT: 0 }).extra);
});
test('Hornet shares FLOT endpoints, assigns two GPS tables and exports only waypoints', () => {
    const o = { x: 200, z: 100, name: 'Al-Dumayr', kind: 'Airfield', owner: 'blue' };
    const map = {
        ...small,
        status: {
            ...small.status,
            objectives: [o],
            strong: [{ x: 0, z: 120, kind: 'OPv', side: 'red', name: 'OP-110' }],
        },
    };
    const { data, wp } = run(
        'FA-18C_hornet',
        {
            FLOT_1: 'FRONT_WEST',
            FLOT_2: 'FRONT_CENTER',
            FLOT_3: 'FRONT_EAST',
            DEFAULT_FLOT: 2,
            cmds: true,
            'CMDS.MAN_1.chaffI': 1.25,
        },
        map,
    );
    const lines = data.SA.FAOR_FLOT.FLOT;
    assert.equal(data.SA.Default_FLOT_Line, 2);
    assert.equal(lines[0].points.at(-1).y, lines[1].points[0].y);
    assert.equal(lines[1].points.at(-1).y, lines[2].points[0].y);
    assert.equal(data.ALR67.CMDS.CMDSProgramSettings.MAN_1.Chaff.Interval, 1.25);
    assert.deepEqual(
        data.GPS_WYPT.map((p) => p.wypt_num),
        [1, 101],
    );
    assert.deepEqual(
        wp.Waypoints.Waypoints.map((p) => p.Sequence),
        [1, 2],
    );
    assert.deepEqual(wp.Upload, { Waypoints: true });
    assert.equal(wp.Waypoints.Waypoints[0].Elevation, 328);
});
test('Sector edges and separated bands do not require a front vertex inside', () => {
    assert(
        crosses(front, [
            { x: -5, z: -5 },
            { x: 5, z: -5 },
            { x: 5, z: 5 },
            { x: -5, z: 5 },
        ]),
    );
    const pieces = band(
        [
            { x: 0, z: 0 },
            { x: 0, z: 90 },
            { x: 99, z: 90 },
            { x: 99, z: 29 },
        ],
        1,
        3,
    );
    assert.equal(pieces.length, 2);
    assert.equal(pieces[0].x, pieces[1].x);
});
test('F14BU point limits and app waypoint numbering', () => {
    const { data, wp } = run('F-14BU', { LINES: 4, LINE_PTS: 5 });
    const lines = data.NAV[0].lines;
    assert.equal(lines.length, 4);
    assert(lines.every((l) => l.points.length <= 5));
    assert.equal(wp.Waypoints.Waypoints[0].Sequence, 51);
    assert(wp.Waypoints.Waypoints.at(-1).Sequence <= 99);
});
test('Apache separates missions, live depots, OPs, WPTs and connected areas', () => {
    const status = {
        ...small.status,
        objectives: [
            { x: 0, z: -2000, name: '22-1', kind: 'FARP', owner: 'blue' },
            { x: 0, z: 9000, name: 'Al-Dumayr', kind: 'Airfield', owner: 'blue' },
        ],
        depots3: [
            { x: 0, z: 2000, label: 'Depot 10', side: 'red', alive: 1 },
            { x: 0, z: 3000, label: 'Depot 20', side: 'red', alive: 0 },
        ],
        strong: [{ x: 0, z: 2500, name: 'OP-12', kind: 'OP', side: 'blue' }],
    };
    const groups = Array.from({ length: 5 }, (_, i) =>
        group(0, -15000 + 2500 * i, 'red', i === 0 ? 'Buk' : 'BMP-2'),
    );
    groups.push(group(0, -8000, 'blue'), group(12000, 4000), group(0, 5000, 'red', 'Buk'));
    const map = { status, groups, side: 'blue' };
    const { data, wp } = run('AH-64D_BLK_II', { WP_SOURCES: 'GROUPS', WP_SIDE: 'OWN' }, map);
    const { Mission_1: a, Mission_2: b } = data.NAV;
    assert.deepEqual(a.Lines.at(-1).vertices.at(-1), b.Lines[0].vertices[0]);
    assert.equal(a.Points.WPTHZ.POINTS[0].text, 'F22');
    assert.equal(b.Points.WPTHZ.POINTS[0].text, 'DUM');
    assert.equal(a.Areas.length, 1);
    assert.equal(a.Points.CTRLM.POINTS.length, 2);
    assert.equal(a.Points.TGT.POINTS.length, 0);
    assert.equal(b.Points.TGT.POINTS[0].text, 'S2');
    assert.deepEqual(b.Points.CTRLM.POINTS.map((p) => p.text).sort(), ['D10', 'O12']);
    assert.equal(wp.Waypoints.Waypoints.length, 1);
    const plain = run('AH-64D_BLK_II', { AREA_MIN_GROUPS: 0, CLUSTER_M: 0 }, map).data.NAV.Mission_1;
    assert.equal(plain.Areas.length, 0);
    assert.equal(plain.Points.CTRLM.POINTS.length, 5);
    assert.equal(plain.Points.TGT.POINTS.length, 1);
});
test('Apache single-mission fallback and no stale ground layers with empty visibility', () => {
    const map = {
        ...snapshot,
        groups: [],
        status: {
            ...status,
            front: [
                { x: 0, z: 0 },
                { x: 20, z: 0 },
            ],
        },
    };
    const { data } = run('AH-64D_BLK_II', { AO_DEPTH_M: 0 }, map);
    assert(!data.NAV.Mission_2);
    assert.equal(data.NAV.Mission_1.Points.CTRLM.POINTS.length, 0);
    assert.equal(data.NAV.Mission_1.Points.TGT.POINTS.length, 0);
    assert.equal(run('F-15ESE', { SECTOR_SOURCE: 'ALL_SECTORS', THREATS: 15 }, map).data.drawings.length, 1);
});
test('Out-of-range and unknown imported values cannot enter cartridge blocks', () => {
    assert.throws(() => normalize(presets['F-16C_50'].settings, { POINTS: 20 }));
    assert.throws(() => normalize(presets['FA-18C_hornet'].settings, { 'CMDS.MAN_1.chaffI': 0.3 }));
    assert.equal(normalize(presets['F-15ESE'].settings, { unknown: true }).unknown, undefined);
});

const marks = [
    { name: 'MAP', x: 4021, z: -1907 },
    { name: 'RLA', x: 2911, z: -3012 },
    { name: 'RLB', x: 1012, z: 9012 },
];
test('Explicit map marks go into native and companion files on every aircraft, even without groups', () => {
    for (const advanced of [false, true]) {
        for (const type of Object.keys(presets)) {
            const { data, wp, summary, preview } = run(
                type,
                {},
                { ...small, groups: [] },
                { advanced, marks, objectives: false },
            );
            assert.equal(summary.details['Из них с карты'], 3);
            for (const { x, z } of marks)
                assert(
                    preview.some((p) => p.x === x && p.z === z),
                    type,
                );
            const names = marks.map((p) => p.name);
            const route = wp?.Waypoints.Waypoints ?? data.RouteA.Waypoints;
            assert.deepEqual(
                route.slice(0, 3).map((p) => p.Name),
                names,
                type,
            );
            if (type === 'F-16C_50')
                assert.deepEqual(
                    data.MPD.DEST.slice(0, 3).map((p) => p.text),
                    names,
                );
            if (type === 'FA-18C_hornet')
                assert.deepEqual(
                    data.GPS_WYPT.slice(0, 3).map((p) => p.text),
                    names,
                );
            if (type === 'F-14BU')
                assert.deepEqual(
                    data.NAV[0].additional_points.slice(0, 3).map((p) => p.name),
                    names,
                );
            if (type === 'AH-64D_BLK_II') {
                const { Mission_1, Mission_2 } = data.NAV;
                assert.deepEqual(
                    [Mission_1, Mission_2]
                        .filter(Boolean)
                        .flatMap((m) => m.Points.WPTHZ.POINTS.map((p) => p.text)),
                    names,
                );
            }
        }
    }
});
test('Manual marks reserve slots without shifting GPS2 or exceeding configured limits', () => {
    const options = { marks };
    const { data } = run(
        'FA-18C_hornet',
        { GPS1_LIMIT: 3, GPS2_SOURCES: 'AIRFIELDS', GPS2_SIDE: 'ALL', GPS2_LIMIT: 1 },
        snapshot,
        options,
    );
    assert.deepEqual(
        data.GPS_WYPT.map((p) => p.wypt_num),
        [1, 2, 3, 101],
    );
    const { data: viper } = run('F-16C_50', { DEST_LIMIT: 4 }, snapshot, options);
    assert.deepEqual(
        viper.MPD.DEST.map((p) => p.id),
        ['DEST81', 'DEST82', 'DEST83', 'DEST84'],
    );
    assert.throws(() => run('F-15ESE', { ROUTE_A_LIMIT: 2 }, snapshot, options), /MAP_POINT_LIMIT/);
    assert.throws(
        () => run('F-16C_50', {}, snapshot, { marks: [{ x: NaN, z: 1, name: 'MAP' }] }),
        /Invalid map selection/,
    );
});
