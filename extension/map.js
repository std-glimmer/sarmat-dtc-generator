// Executed in the active map tab. The site's own session helper handles login.
async function readMap() {
    if (
        location.origin !== 'https://baikalprimestudio.com' ||
        !['/map.html', '/k/map.html'].includes(location.pathname)
    ) {
        return { error: 'Откройте карту Сирии или Кавказа и нажмите на значок расширения.' };
    }
    if (!window.PilotSession?.request) return { error: 'Дождитесь загрузки карты и нажмите «Обновить».' };
    const prefix = location.pathname.startsWith('/k/') ? '/k' : '';
    const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) };
    async function request(send) {
        try {
            const response = await send();
            if (response.status < 500) return response;
        } catch (error) {
            if (options.signal.aborted) throw error;
        }
        return send();
    }
    async function read(response) {
        const limit = 16 * 1024 * 1024;
        if (Number(response.headers.get('content-length')) > limit) throw Error();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = '',
            size = 0;
        while (true) {
            const { value, done } = await reader.read();
            if (done) return JSON.parse(text + decoder.decode());
            size += value.byteLength;
            if (size > limit) {
                await reader.cancel();
                throw Error();
            }
            text += decoder.decode(value, { stream: true });
        }
    }
    try {
        const [map, response] = await Promise.all([
            request(() => fetch(prefix + '/data/status.json', options)),
            request(() => window.PilotSession.request(prefix + '/api/side_data', options)),
        ]);
        if (response.status === 401 || response.status === 403) {
            return { error: 'Войдите на карте по коду из DCS, затем снова откройте расширение.' };
        }
        if (!map.ok || !response.ok) throw Error();
        const { ok, side, units, seeAll, unitsAt, groups: aircraftGroups } = await read(response);
        if (!ok || !['blue', 'red'].includes(side))
            return { error: 'Проверьте вход на карте и выбор коалиции в DCS.' };
        if (!Array.isArray(units)) throw Error();
        const { theatre, front, objectives, geo, strong, depots3, live, syncedAt, weather } = await read(map);
        if (
            theatre !== (prefix ? 'Caucasus' : 'Syria') ||
            !Array.isArray(front) ||
            front.length < 2 ||
            !Array.isArray(objectives) ||
            !Number.isFinite(syncedAt)
        )
            throw Error();
        // Same visibility rule as the official map. Never return the session or pilot profile.
        const groups = units
            .filter(
                (g) =>
                    g?.cat === 'ground' &&
                    ['blue', 'red'].includes(g.side) &&
                    (seeAll === true || g.side === side || g.foe === true) &&
                    Number.isFinite(g.x) &&
                    Number.isFinite(g.z),
            )
            .map(({ x, z, side, type, types, count, cat }) => ({ x, z, side, type, types, count, cat }));
        // Read optional controls only after the authenticated snapshot has been verified.
        // The site's lexical variables are available in the MAIN world on both map pages.
        const marks = [];
        function add(name, p) {
            if (
                !Number.isFinite(p?.x) ||
                !Number.isFinite(p.z) ||
                Math.max(Math.abs(p.x), Math.abs(p.z)) > 2000000
            )
                return;
            if (!marks.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1))
                marks.push({ name, x: p.x, z: p.z });
        }
        let aircraft;
        try {
            const pilot = typeof ME === 'string' && ME;
            const own =
                pilot &&
                Array.isArray(live?.players) &&
                live.players.find((p) => p?.side === side && p.name === pilot);
            const slot =
                pilot &&
                Array.isArray(aircraftGroups) &&
                aircraftGroups.find((g) => g?.side === side && g.pilot === pilot);
            const model = slot?.type || own?.what || slot?.what;
            if (typeof model === 'string') aircraft = model.slice(0, 40);
            if (typeof PICK !== 'undefined') add('MAP', PICK);
            const ruler = window.__SARMAT_RL;
            if (ruler?.a && ruler.b && typeof ll2dcs === 'function') {
                for (const [name, pt] of [
                    ['RLA', ruler.a],
                    ['RLB', ruler.b],
                ]) {
                    if (Number.isFinite(pt.lat) && Number.isFinite(pt.lon)) add(name, ll2dcs(pt.lat, pt.lon));
                }
            }
        } catch {
            // The site's UI may change independently of its data service.
        }
        const previewAvailable =
            typeof sync === 'function' &&
            typeof put === 'function' &&
            typeof dcs2ll === 'function' &&
            typeof ORDER !== 'undefined' &&
            Array.isArray(ORDER) &&
            typeof ON === 'object' &&
            typeof GRP === 'object' &&
            typeof MYSIDE !== 'undefined' &&
            MYSIDE === side &&
            !!document.getElementById('mapwrap');
        const stale =
            Number.isFinite(unitsAt) &&
            unitsAt > 1e9 &&
            Date.now() - (unitsAt < 1e12 ? unitsAt * 1000 : unitsAt) > 10800000;
        return {
            side,
            aircraft,
            marks,
            previewAvailable,
            stale,
            groups: stale ? [] : groups,
            weather: { temp: weather?.temp, vis: weather?.vis, wind: weather?.wind },
            status: {
                theatre,
                front,
                objectives,
                geo,
                strong,
                depots3,
                syncedAt,
                live: {
                    flights: Array.isArray(live?.flights)
                        ? live.flights
                              .filter((f) => f?.side === side && /tanker|awacs/i.test(f.what))
                              .map(({ x, z, name, what, side }) => ({ x, z, name, what, side }))
                        : [],
                },
            },
        };
    } catch {
        return { error: 'Не удалось получить снимок. Проверьте вход на карте и повторите попытку.' };
    }
}

// Executed only on explicit request. Use the map renderer so marks follow pan and zoom.
function previewMap(side, theatre, points, aircraft) {
    const host = document.getElementById('mapwrap');
    if (
        !host ||
        location.origin !== 'https://baikalprimestudio.com' ||
        location.pathname !== (theatre === 'Syria' ? '/map.html' : '/k/map.html') ||
        typeof MYSIDE === 'undefined' ||
        MYSIDE !== side ||
        !points.length
    )
        return false;
    const key = 'sarmatDtcPreview';
    const id = 'sarmat-dtc-remove';
    const dots = [],
        labels = [];
    for (const { x, z, label } of points) {
        const [lat, lon] = dcs2ll(x, z);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
        dots.push({ lat, lon, r: 5, color: '#47c8c2', edge: '#091012', width: 2 });
        labels.push({ lat, lon, text: label, dy: -14, size: 11, pri: 6, color: '#8cfff7', edge: '#071417' });
    }
    document.getElementById(id)?.click();
    if (ORDER.includes(key)) return false;
    const close = document.createElement('button');
    close.type = 'button';
    close.id = id;
    close.className = 'btn';
    close.textContent = 'DTC · ' + aircraft + ' · ' + dots.length + '  ×';
    close.title = 'Убрать точки DTC с карты';
    close.style.cssText =
        'position:absolute;bottom:42px;left:50%;transform:translateX(-50%);z-index:600;background:#101c1f;color:#47c8c2;border:1px solid #47c8c2;padding:8px 14px;border-radius:9px;white-space:nowrap';
    const until = Date.now() + 300000;
    const timer = setInterval(() => {
        if (MYSIDE !== side || Date.now() >= until || !close.isConnected) remove();
    }, 1000);
    function remove() {
        clearInterval(timer);
        close.remove();
        const i = ORDER.indexOf(key);
        if (i >= 0) ORDER.splice(i, 1);
        delete ON[key];
        delete GRP[key];
        sync();
    }
    close.onclick = (event) => {
        event.stopPropagation();
        remove();
    };
    host.append(close);
    ORDER.push(key);
    ON[key] = true;
    try {
        put(key, { dots, labels });
        return true;
    } catch {
        remove();
        return false;
    }
}
