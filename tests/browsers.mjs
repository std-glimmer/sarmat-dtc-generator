// Exercise the shipped popup and download in both engines with offline map responses.
import { chromium, firefox } from 'playwright';
import { unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const archive = unzipSync(readFileSync('site/SarmatDTC.zip'));
const manifest = JSON.parse(Buffer.from(archive['manifest.json']));
assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
assert(!Object.keys(archive).some((name) => /wasmoon|\.wasm|lua/i.test(name)));
const fixture = (name) => JSON.parse(readFileSync('tests/fixtures/' + name + '.json'));
const status = fixture('status');
status.syncedAt = Date.now() / 1000;
const { groups } = fixture('units');
const mime = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
    png: 'image/png',
    svg: 'image/svg+xml',
    woff: 'font/woff',
    woff2: 'font/woff2',
};
for (const engine of [chromium, firefox]) {
    const browser = await engine.launch({
        executablePath: process.env[engine.name().toUpperCase() + '_PATH'],
    });
    try {
        const page = await browser.newPage({ viewport: { width: 720, height: 600 } });
        const violations = [];
        page.on('console', (msg) => {
            if (/content.security.policy/i.test(msg.text())) violations.push(msg.text());
        });
        await page.route('**/*', (route) => {
            const { origin, pathname } = new URL(route.request().url());
            if (origin === 'https://baikalprimestudio.com')
                return route.fulfill({ contentType: 'text/html', body: '<html></html>' });
            const name = pathname.slice(1);
            if (origin !== 'https://extension.test' || !archive[name]) return route.abort();
            return route.fulfill({
                body: Buffer.from(archive[name]),
                contentType: mime[name.split('.').pop()] ?? 'application/octet-stream',
                headers: { 'Content-Security-Policy': manifest.content_security_policy.extension_pages },
            });
        });
        await page.addInitScript(
            (namespace) => {
                const api = (window[namespace] ??= {});
                api.runtime = { getURL: (name) => location.origin + '/' + name };
                api.tabs = { query: async () => [{ id: 7, url: 'https://baikalprimestudio.com/map.html' }] };
                api.scripting = {
                    executeScript: async ({ target, world, func }) => {
                        if (world !== 'MAIN' || target.tabId !== 7 || func.name !== 'readMap') throw Error();
                        return [{ result: window.fixture ?? { error: 'Sign in' } }];
                    },
                };
            },
            engine === firefox ? 'browser' : 'chrome',
        );
        await page.goto('https://extension.test/popup.html');
        assert(await page.isDisabled('#download'));
        const tabs = page.getByRole('tab');
        assert.equal(await tabs.count(), 5);
        assert.equal(await tabs.locator('img').count(), 0);
        assert.equal(
            await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor),
            'rgb(7, 12, 13)',
        );
        assert.deepEqual(violations, []);
        await tabs.first().press('ArrowLeft');
        assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'F-15E Strike Eagle');
        await tabs.last().press('ArrowRight');
        assert.equal(await page.getByRole('tabpanel').getAttribute('aria-labelledby'), 'tab-F-16C_50');
        await tabs.first().press('End');
        await tabs.last().press('Home');
        assert(await tabs.first().evaluate((tab) => tab === document.activeElement));
        for (const side of ['blue', 'red']) {
            await page.evaluate(
                (data) => {
                    window.fixture = data;
                    return refresh();
                },
                { status, groups, side },
            );
            assert.equal(await page.innerText('#code'), side.toUpperCase());
            await page.click('[role=tab][value="AH-64D_BLK_II"]');
            assert(await page.isVisible('#base'));
            await page.waitForSelector('#download:enabled');
            assert(await page.evaluate(() => document.body.offsetHeight <= 600));
            await page.click('[role=tab][value="F-16C_50"]');
            assert(await page.isHidden('#base'));
            await page.waitForSelector('#download:enabled');
            for (const [type, ref] of Object.entries(fixture(side + '_nospawn'))) {
                const result = await page.evaluate((type) => generate(snapshot, type, null), type);
                assert.equal(result.file, ref.file);
                assert.deepEqual(result.stats, ref.stats);
                assert.equal(result.missing, false);
                const { data } = JSON.parse(result.json);
                assert.equal(data.type, type);
                assert.equal(data.terrain, 'Syria');
                if (type === 'F-14BU') {
                    const p = data.NAV[0].lines[0].points[0];
                    assert(p.lat > 30 && p.lat < 40 && p.lon > 30 && p.lon < 45);
                }
            }
        }
        // Exercise saved overrides, dependencies and the actual downloaded files.
        async function downloadData() {
            const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
            return JSON.parse(readFileSync(await file.path())).data;
        }
        await page.uncheck('[name=threats]');
        const viper = (await downloadData()).MPD;
        assert.deepEqual(viper.THREAT_PTS, []);
        const counters = page.locator('#stats dd');
        assert.equal(await counters.first().innerText(), String(viper.DEST.length));
        assert.equal(await counters.nth(2).innerText(), String(viper.GEO_LINES.length));
        await page.click('[role=tab][value="FA-18C_hornet"]');
        assert(await page.isChecked('[name=threats]'));
        await page.uncheck('[name=objectives]');
        assert(await page.isDisabled('[name=friendlyGPS]'));
        assert.deepEqual((await downloadData()).GPS_WYPT, []);
        await page.click('[role=tab][value="F-14BU"]');
        await page.uncheck('[name=sectors]');
        assert.equal((await downloadData()).NAV[0].lines.length, 1);
        assert.equal(await counters.nth(1).innerText(), '1');
        await page.click('[role=tab][value="AH-64D_BLK_II"]');
        await page.selectOption('#base', { index: 1 });
        await page.uncheck('[name=units]');
        await page.uncheck('[name=objectives]');
        assert.deepEqual((await downloadData()).NAV.Mission_1.Points.CTRLM.POINTS, []);
        await page.click('#reset');
        assert.equal(await page.inputValue('#base'), '');
        await page.reload();
        assert.equal(await counters.count(), 0);
        assert(await page.isVisible('[role=tab][aria-selected=true][value="AH-64D_BLK_II"]'));
        assert(await page.isDisabled('#download'));
        await page.click('[role=tab][value="F-16C_50"]');
        assert(!(await page.isChecked('[name=threats]')));
        await page.click('#reset');
        assert(await page.isChecked('[name=threats]'));
        await page.evaluate(
            (data) => {
                window.fixture = data;
                return refresh();
            },
            { status, groups: [], side: 'blue' },
        );
        assert(await page.isDisabled('[name=threats]'));
        assert(await page.isEnabled('[name=objectives]'));
        const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
        const { data } = JSON.parse(readFileSync(await download.path()));
        assert.deepEqual(data.MPD.THREAT_PTS, []);
        assert(data.MPD.GEO_LINES.length && data.MPD.DEST.length);

        // Use the actual injected function against both map paths.
        const script = await page.evaluate(() => readMap.toString());
        const overlay = await page.evaluate(() => previewMap.toString());
        await page.evaluate(async () => {
            Object.assign(window.fixture, {
                marks: [
                    { name: 'MAP', x: 18592, z: 25176 },
                    { name: 'RLA', x: 201, z: 302 },
                    { name: 'RLB', x: 804, z: 321 },
                ],
                aircraft: 'F-14B',
                weather: { temp: 16, vis: 35000 },
                previewAvailable: true,
            });
            await refresh();
        });
        await page.check('#marks input[value="0"]');
        await page.waitForSelector('#download:enabled');
        assert.equal((await downloadData()).MPD.DEST[0].text, 'MAP');
        assert.match(await page.innerText('#weather'), /35 км/);
        assert(!(await page.evaluate(() => localStorage.export.includes('18592'))));
        await page.click('#pilot');
        assert.equal(await page.getByRole('tab', { selected: true }).getAttribute('value'), 'F-14BU');
        await page.click('[role=tab][value="F-16C_50"]');
        // Exercise the extended profiles from the shipped popup.
        await page.evaluate(
            (data) => {
                window.fixture = data;
                return refresh();
            },
            { status, groups, side: 'blue' },
        );
        for (const [type, app] of Object.entries({
            'F-16C_50': 'F16C',
            'FA-18C_hornet': 'FA18C',
            'F-14BU': 'F14BU',
            'AH-64D_BLK_II': 'AH64D',
            'F-15ESE': 'F15E',
        })) {
            await page.click('[role=tab][value="' + type + '"]');
            await page.click('#reset');
            await page.click('#customize');
            if (app !== 'F15E') await page.check('#advanced');
            if (app === 'F16C') {
                await page.fill('[name=POINTS]', '6');
                await page.selectOption('#section', 'Программы CMDS');
                await page.check('[name=cmds]');
                await page.check('[name=colors]');
            }
            if (app === 'FA18C') {
                await page.selectOption('#section', 'Линии SA');
                await page.selectOption('[name=FLOT_1]', 'FRONT_WEST');
            }
            if (app === 'F15E') {
                await page.selectOption('#section', 'Карта SIT');
                await page.selectOption('[name=SECTOR_SOURCE]', 'ALL_SECTORS');
            }
            await page.click('#config [type=submit]');
            await page.waitForSelector('#download:enabled');
            assert(await page.evaluate(() => document.body.offsetHeight <= 600));
            if (app === 'F15E') {
                const [d] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
                const json = JSON.parse(readFileSync(await d.path()));
                assert.equal(d.suggestedFilename(), 'SARMAT.json');
                assert.equal(json.Aircraft, app);
                assert(json.drawings.some((item) => item.name === 'SARMAT sectors.geojson'));
            } else {
                const data = await downloadData();
                if (app === 'AH64D') assert(data.NAV.Mission_2.Points.WPTHZ);
                if (app === 'F16C') {
                    assert.equal(data.MPD.GEO_LINES.length, 6);
                    assert.equal(Object.keys(data.COLR).length, 65);
                    assert(data.MPD.CMDS.CMDSProgramSettings.MAN1.Chaff);
                }
                if (app === 'FA18C') assert(data.SA.FAOR_FLOT.FLOT[0].points.length <= 7);
                if (app === 'F14BU') assert.equal(data.NAV[0].lines.length, 2);
                await page.check('#wp');
                const [d] = await Promise.all([page.waitForEvent('download'), page.click('#extra')]);
                const json = JSON.parse(readFileSync(await d.path()));
                assert.equal(json.Aircraft, app);
                assert.deepEqual(json.Upload, { Waypoints: true });
            }
        }
        await page.goto('https://extension.test/profiles.html');
        const baseDtc = {
            type: 'F-16C_50',
            data: {
                MPD: {
                    CMDS: { CMDSProgramSettings: { MAN1: { Chaff: { SalvoQuantity: 8 } } } },
                    GEO_LINES: [{ note: 'secret-point' }],
                },
                COLR: { MFDFCR_SOIBox: 5 },
            },
        };
        await page.setInputFiles('#source', {
            name: 'pilot.dtc',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from(JSON.stringify(baseDtc)),
        });
        await page.click('#apply', { timeout: 3000 });
        assert(!(await page.evaluate(() => localStorage.export.includes('secret-point'))));
        const legacy =
            '-- keep\nreturn { MAP_CODE="private-code", BASE_DTC={ok=true}, LANDING_REFRESH=true, OPTIONS={["F-16C_50"]={POINTS=5, strange="test", CMDS={MAN1={chaffBQ=9}}}}}';
        await page.setInputFiles('#source', {
            name: 'config.user.lua',
            mimeType: 'text/plain',
            buffer: Buffer.from(legacy),
        });
        await page.click('#apply', { timeout: 3000 });
        assert(await page.isChecked('#landing'));
        assert(!(await page.evaluate(() => localStorage.export.includes('private-code'))));
        const [copy] = await Promise.all([page.waitForEvent('download'), page.click('#legacy')]);
        const text = readFileSync(await copy.path(), 'utf8');
        for (const key of ['-- keep', 'BASE_DTC={ok=true}', 'strange="test"', 'MAP_CODE="private-code"'])
            assert(text.includes(key));
        assert.equal(text.split('["F-16C_50"]').length, 2);
        const restored = await page.evaluate((text) => readLua(writeLua(text, preferences())), text);
        assert.equal(restored['F-16C_50'].settings.POINTS, 5);
        assert.equal(restored['F-16C_50'].settings['CMDS.MAN1.chaffBQ'], 9);
        assert.equal(restored['F-16C_50'].settings['CMDS.MAN1.chaffSQ'], 8);
        assert.equal(restored['F-16C_50'].settings['COLR.MFDFCR_SOIBox'], '5');
        assert.equal(restored['F-15ESE'].settings.SECTOR_SOURCE, 'ALL_SECTORS');

        for (const [prefix, theatre] of [
            ['', 'Syria'],
            ['/k', 'Caucasus'],
        ]) {
            await page.goto('https://baikalprimestudio.com' + prefix + '/map.html');
            await page.evaluate('window.readMap = ' + script);
            await page.evaluate('window.previewMap = ' + overlay);
            await page.evaluate(
                ({ prefix, theatre }) => {
                    window.fetch = async (path) =>
                        Response.json(
                            { theatre, syncedAt: Date.now() / 1000, front: [{}, {}], objectives: [{}] },
                            { status: path === prefix + '/data/status.json' ? 200 : 404 },
                        );
                    window.PilotSession = { request: async () => new Response('', { status: 401 }) };
                },
                { prefix, theatre },
            );
            assert((await page.evaluate(() => readMap())).error);
            const result = await page.evaluate((prefix) => {
                const unit = { cat: 'ground', x: 1, z: 2, side: 'red' };
                window.PilotSession.request = async (path) =>
                    Response.json(
                        {
                            ok: true,
                            side: 'blue',
                            units: [unit, { ...unit, foe: true }, { ...unit, side: 'blue' }],
                        },
                        { status: path === prefix + '/api/side_data' ? 200 : 404 },
                    );
                return readMap();
            }, prefix);
            assert.equal(result.groups.length, 2);
            assert.equal(result.side, 'blue');
            // Simulate the top-level bindings used on both SARMAT pages.
            await page.addScriptTag({
                content: `
                let MYSIDE='blue',ME='testpilot',PICK={x:101,z:202};
                const ORDER=['front'],ON={front:true},GRP={front:{}};
                const ll2dcs=(lat,lon)=>({x:lat*10,z:lon*10});
                const dcs2ll=(x,z)=>[x/10,z/10];
                const put=(key,shapes)=>{GRP[key]=shapes};
                const sync=()=>{};
                window.__SARMAT_RL={a:{lat:34,lon:35},b:{lat:35,lon:36}};
                document.body.innerHTML='<div id="mapwrap"></div>';
            `,
            });
            const picked = await page.evaluate(async (theatre) => {
                window.fetch = async () =>
                    Response.json({
                        theatre,
                        front: [{}, {}],
                        objectives: [],
                        syncedAt: Date.now() / 1000,
                        live: { players: [{ name: 'testpilot', side: 'blue', what: 'F-14B' }] },
                        weather: { temp: 11 },
                    });
                return readMap();
            }, theatre);
            assert.equal(picked.aircraft, 'F-14B');
            assert(!JSON.stringify(picked).includes('testpilot'));
            assert.equal(picked.previewAvailable, true);
            assert.deepEqual(
                picked.marks.map((p) => p.name),
                ['MAP', 'RLA', 'RLB'],
            );
            assert.equal(picked.marks[2].z, 360);
            await page.evaluate(
                ({ theatre, marks }) => {
                    const points = marks.map((p) => ({ ...p, label: p.name }));
                    for (let i = 0; i < 2; i++)
                        if (!previewMap('blue', theatre, points, 'F-14B')) throw Error('overlay');
                },
                { theatre, marks: picked.marks },
            );
            assert.equal(await page.evaluate(() => GRP.sarmatDtcPreview.dots.length), 3);
            assert.equal(await page.evaluate(() => ORDER.length), 2);
            await page.click('#sarmat-dtc-remove');
            assert.deepEqual(await page.evaluate(() => ORDER), ['front']);
            assert.equal(await page.evaluate(() => Object.keys(GRP).length), 1);
            const stale = await page.evaluate(async (theatre) => {
                window.PilotSession.request = async () =>
                    Response.json({
                        ok: true,
                        side: 'blue',
                        unitsAt: Date.now() / 1000 - 10801,
                        units: [{ side: 'blue', cat: 'ground', x: 1, z: 2 }],
                    });
                PICK = null;
                window.__SARMAT_RL = null;
                MYSIDE = 'red';
                return readMap();
            }, theatre);
            assert(!stale.previewAvailable);
            assert.equal(stale.groups.length, 0);
            assert.equal(stale.marks.length, 0);
        }
        console.log(engine.name(), browser.version(), 'passed');
    } finally {
        await browser.close();
    }
}
