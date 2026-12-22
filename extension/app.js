const $ = (id) => document.getElementById(id);

// Store only the selected module and explicit overrides. Map data stays in memory.
function readPreferences() {
    try {
        const saved = JSON.parse(localStorage.getItem('export'));
        if (saved && Object.hasOwn(DTC.presets, saved.type)) return saved;
    } catch {
        // Private windows may block local storage.
    }
    return { type: Object.keys(DTC.presets)[0] };
}
const preferences = readPreferences();
function savePreferences() {
    try {
        localStorage.setItem('export', JSON.stringify(preferences));
    } catch {
        // The current popup can still use in-memory preferences.
    }
}

function initPlanes() {
    const tabs = $('planes');
    for (const [type, preset] of Object.entries(DTC.presets)) {
        const tab = document.createElement('button');
        tab.id = 'tab-' + type;
        tab.value = type;
        tab.textContent = preset.name + ' ' + preset.model;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', 'module');
        tab.onclick = () => {
            if (type === preferences.type) return;
            preferences.type = type;
            savePreferences();
            showOptions();
            render();
        };
        tabs.append(tab);
    }
    tabs.onkeydown = (event) => {
        const tab = event.target;
        const next = {
            ArrowLeft: tab.previousElementSibling ?? tabs.lastElementChild,
            ArrowRight: tab.nextElementSibling ?? tabs.firstElementChild,
            Home: tabs.firstElementChild,
            End: tabs.lastElementChild,
        }[event.key];
        if (!next) return;
        event.preventDefault();
        next.focus();
        next.click();
    };
}

function showOptions() {
    const type = preferences.type;
    const preset = DTC.presets[type];
    for (const tab of $('planes').children) {
        const selected = tab.value === type;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (selected) $('module').setAttribute('aria-labelledby', tab.id);
    }
    $('spawn').hidden = !preset.base || !snapshot;
    const modern = !!preset.json;
    const options = preferences[type] ?? {};
    $('folder').textContent = preset.app;
    $('secondary').hidden = modern;
    $('wp').checked = !!options.waypoints;
    $('downloadLabel').textContent = modern ? 'Скачать JSON' : 'Скачать DTC';
    $('legend').textContent = modern ? 'Линии включают полигоны SIT.' : 'Точки линий считаются отдельно.';
    $('profile').textContent = modern
        ? 'Modern F-15E и DTC for DCS используют один файл SARMAT.json. В параметрах задайте маршруты A, B и C, рисунки SIT, дисплеи пилота и WSO.'
        : options.advanced
          ? preset.description
          : 'Стандартный профиль · фронт включён';
    $('options').replaceChildren();
    for (const [key, { label: text }] of Object.entries(preset.options)) {
        if (options.advanced && preset.omit?.includes(key)) continue;
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = key;
        label.append(input, text);
        $('options').append(label);
    }
    updateAvailability();
}

function updateAvailability() {
    const options = preferences[preferences.type] ?? {};
    for (const input of $('options').querySelectorAll('input')) {
        const { needsGroups, requires } = DTC.presets[preferences.type].options[input.name];
        input.disabled = Boolean(
            (requires && options[requires] === false) || (needsGroups && snapshot?.groups.length === 0),
        );
        input.checked = !input.disabled && options[input.name] !== false;
    }
}
$('options').onchange = (event) => {
    const options = (preferences[preferences.type] ??= {});
    options[event.target.name] = event.target.checked;
    savePreferences();
    updateAvailability();
    render();
};
$('reset').onclick = () => {
    delete preferences[preferences.type];
    for (const input of $('marks').querySelectorAll('input')) input.checked = false;
    if (DTC.presets[preferences.type].base) $('base').value = '';
    savePreferences();
    showOptions();
    render();
};

let snapshot, cartridge, lastLanding;
let revision = 0;
function message(text, warning = false) {
    $('status').textContent = text;
    $('status').classList.toggle('warn', warning);
}
function showSummary({ points, lines, details }) {
    for (const [label, count] of Object.entries({ 'Отдельные точки': points, Линии: lines, ...details })) {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const value = document.createElement('dd');
        term.textContent = label;
        value.textContent = count;
        row.append(term, value);
        $('stats').append(row);
    }
}

function clear() {
    cartridge = null;
    $('download').disabled = true;
    $('extra').disabled = true;
    $('extra').textContent = 'Скачать JSON';
    $('filename').textContent = $('notice').textContent = '';
    $('stats').replaceChildren();
    $('preview').disabled = true;
}
function expired() {
    return !snapshot || Date.now() / 1000 - snapshot.status.syncedAt > 10800;
}
async function render() {
    const id = ++revision;
    clear();
    const type = preferences.type;
    const { base } = DTC.presets[type];
    if (!snapshot) return;
    if (expired()) return message('Данные старше трёх часов. Обновите снимок.', true);
    const spawn = base ? snapshot.status.objectives[$('base').value] : undefined;
    try {
        const marks = Array.from(
            $('marks').querySelectorAll(':checked'),
            (input) => snapshot.marks[+input.value],
        );
        const result = await generate(snapshot, type, spawn, { ...preferences[type], marks });
        if (id !== revision) return;
        cartridge = result;
        $('preview').disabled = !result.preview?.length;
        $('preview').textContent = 'Показать на карте';
        $('filename').textContent = result.file;
        showSummary(result.summary);
        $('extra').disabled = !result.extra;
        if ($('wp').checked)
            $('extra').textContent = result.extra ? 'ППМ (' + result.extra.count + ') · JSON' : 'Нет ППМ';
        if (result.missing) $('notice').textContent = 'Для точек вне модели рельефа указана высота 0 м.';
        const time = new Date(snapshot.status.syncedAt * 1000).toLocaleTimeString('ru-RU');
        const count = snapshot.groups.length;
        message(
            time +
                ' · ' +
                (count
                    ? 'Наземных групп на карте — ' + count
                    : snapshot.stale
                      ? 'Группы устарели. Только фронт и объекты.'
                      : 'Нет групп. Доступны фронт и точки объектов.'),
        );
        $('download').disabled = false;
    } catch (error) {
        if (id === revision)
            message(
                error.message === 'MAP_POINT_LIMIT'
                    ? 'Увеличьте лимит точек в параметрах или снимите часть меток карты.'
                    : 'Не удалось собрать DTC. Обновите данные карты.',
                true,
            );
    }
}

function showContext(result) {
    const aircraft = {
        'F-16C': 'F-16C_50',
        'F-16C bl.50': 'F-16C_50',
        'F/A-18C': 'FA-18C_hornet',
        'FA-18C': 'FA-18C_hornet',
        'F-14B': 'F-14BU',
        'F-15E': 'F-15ESE',
        'AH-64D': 'AH-64D_BLK_II',
    };
    const type = Object.hasOwn(aircraft, result.aircraft) ? aircraft[result.aircraft] : result.aircraft;
    if (Object.hasOwn(DTC.presets, type)) {
        $('pilot').hidden = false;
        $('pilot').textContent = 'Мой ЛА · ' + DTC.presets[type].name;
        $('pilot').onclick = () => $('tab-' + type).click();
    }
    const { temp, vis, wind } = result.weather ?? {};
    $('weather').textContent = [
        Number.isFinite(temp) && temp + ' °C',
        Number.isFinite(vis) && 'видимость ' + Math.round(vis / 100) / 10 + ' км',
        Number.isFinite(wind) && 'ветер ' + Math.round(wind) + ' м/с',
    ]
        .filter(Boolean)
        .join(' · ');
    $('preview').hidden = !result.previewAvailable;
    if (result.marks?.length) $('marks').append('В картридж');
    for (const [i, p] of (result.marks ?? []).entries()) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = i;
        label.title = 'DCS X / Z · ' + Math.round(p.x) + ' / ' + Math.round(p.z);
        label.append(input, { MAP: 'Точка карты', RLA: 'Линейка A', RLB: 'Линейка B' }[p.name]);
        $('marks').append(label);
    }
}
$('marks').onchange = render;
$('preview').onclick = async () => {
    if (!cartridge || expired()) return message('Обновите снимок карты.', true);
    const current = cartridge;
    try {
        const target = { tabId: snapshot.tabId };
        if (snapshot.documentId) target.documentIds = [snapshot.documentId];
        const [reply] = await extensionAPI.scripting.executeScript({
            target,
            world: 'MAIN',
            func: previewMap,
            args: [
                snapshot.side,
                snapshot.status.theatre,
                current.preview,
                DTC.presets[preferences.type].name,
            ],
        });
        if (!reply?.result) throw Error();
        if (current === cartridge) $('preview').textContent = 'На карте · 5 мин';
    } catch {
        if (current === cartridge) message('Слой недоступен. Обновите карту и снимок.', true);
    }
};

async function refresh(landing) {
    if ($('refresh').disabled) return;
    const previous = snapshot;
    ++revision;
    snapshot = null;
    clear();
    $('refresh').disabled = true;
    $('code').textContent = '';
    $('map').textContent = 'Карта SARMAT';
    $('marks').replaceChildren();
    $('weather').textContent = '';
    $('pilot').hidden = $('preview').hidden = true;
    $('spawn').hidden = true;
    $('base').disabled = true;
    updateAvailability();
    $('base').replaceChildren(new Option('Без привязки к базе', ''));
    message('Загрузка данных карты…');
    try {
        const [tab] = await extensionAPI.tabs.query({ active: true, currentWindow: true });
        if (!/^https:\/\/baikalprimestudio\.com\/(k\/)?map\.html([?#]|$)/.test(tab?.url)) {
            return message('Откройте карту по ссылке выше и нажмите значок расширения на её вкладке.', true);
        }
        const [{ result, documentId }] = await extensionAPI.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'MAIN',
            func: readMap,
        });
        if (result?.error) return message(result.error, true);
        if (!result) throw Error();
        const blue = result.side === 'blue';
        $('map').textContent =
            (result.status.theatre === 'Syria' ? 'Сирия' : 'Кавказ') + (blue ? ' · Синие' : ' · Красные');
        $('code').textContent = result.side.toUpperCase();
        $('code').className = result.side;
        result.tabId = tab.id;
        result.documentId = documentId;
        showContext(result);
        result.status.objectives.forEach((o, index) => {
            if (o.owner === result.side && ['Airfield', 'FARP', 'FOB'].includes(o.kind)) {
                const selected =
                    previous?.side === result.side &&
                    previous?.status.theatre === result.status.theatre &&
                    landing?.name === o.name &&
                    landing?.kind === o.kind;
                $('base').add(new Option(o.kind + ' · ' + o.name, index, false, selected));
            }
        });
        $('base').disabled = false;
        snapshot = result;
        showOptions();
        await render();
    } catch {
        message('Откройте расширение на вкладке карты после входа.', true);
    } finally {
        $('refresh').disabled = false;
    }
}
async function download(output) {
    if (!cartridge || expired()) {
        clear();
        return message('Обновите снимок карты.', true);
    }
    if (!output) return;
    if (preferences.saveAs && window.showSaveFilePicker) {
        try {
            const handle = await window.showSaveFilePicker({ suggestedName: output.file });
            if (expired() || (output !== cartridge && output !== cartridge?.extra)) {
                return message('Снимок или параметры изменились. Повторите сохранение.', true);
            }
            const writer = await handle.createWritable();
            await writer.write(output.json);
            await writer.close();
            return;
        } catch (error) {
            if (error.name === 'AbortError') return;
            message('Выбор файла недоступен. Используется обычная загрузка.', true);
        }
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([output.json], { type: 'application/octet-stream' }));
    link.download = output.file;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
$('download').onclick = () => download(cartridge);
$('extra').onclick = () => download(cartridge?.extra);
$('wp').onchange = () => {
    (preferences[preferences.type] ??= {}).waypoints = $('wp').checked;
    savePreferences();
    render();
};
$('refresh').onclick = () => refresh();
initPlanes();
showOptions();
$('base').onchange = () => {
    const base = snapshot?.status.objectives[$('base').value];
    if (!base || !preferences.landingRefresh) return render();
    const key = JSON.stringify([snapshot.status.theatre, snapshot.side, base.kind, base.name]);
    if (lastLanding?.key === key && Date.now() - lastLanding.time < 15000) return render();
    lastLanding = { key, time: Date.now() };
    refresh(base);
};
refresh();
$('help').onclick = () => {
    const details = document.querySelector('details');
    details.open = !details.open;
    if (details.open) details.scrollIntoView();
};
