// Parse literal settings only. Never evaluate the user's file or store its source.
const byId = (id) => document.getElementById(id);
const preferences = () =>
    JSON.parse(localStorage.getItem('export') || 'null') ?? { type: Object.keys(DTC.presets)[0] };
const aliases = {
    ROUTE_B_LIMIT: 'TARGETS',
    DEST_LIMIT: 'DEST_PTS',
    WP_LIMIT: 'WP_PTS',
    GPS1_LIMIT: 'GPS1_MAX',
    GPS2_LIMIT: 'GPS2_MAX',
};
const wpPath = 'outputs.dcs-dtc-waypoints.enabled';
function root(text) {
    const node = luaparse.parse(text.replace(/^\uFEFF/, ' '), { ranges: true }).body.at(-1);
    if (node?.type !== 'ReturnStatement' || !node.arguments[0]?.fields) throw Error('Некорректная таблица');
    return node.arguments[0];
}
function lookup(table, key) {
    return entries(table).get(key);
}
function entries(table) {
    const result = new Map();
    let index = 0;
    for (const field of table?.fields ?? []) {
        const k = field.key;
        const key =
            k === undefined
                ? String(++index)
                : (k.name ?? (k.type === 'StringLiteral' ? k.raw.slice(1, -1) : String(k.value)));
        if (result.has(key)) throw Error('Повтор ключа');
        result.set(key, field.value);
    }
    return result;
}
function at(node, path) {
    return path.split('.').reduce(lookup, node);
}
function literal(node) {
    if (!node || node.type === 'NilLiteral') return undefined;
    if (node.type === 'StringLiteral') return node.raw.slice(1, -1);
    if (['BooleanLiteral', 'NumericLiteral'].includes(node.type)) return node.value;
    throw Error('Ожидалось простое значение');
}
// Only editor fields are imported. Never retain mission coordinates from a base DTC.
function readNative(doc) {
    const data = doc.data ?? doc,
        type = data.type ?? doc.type;
    if (!['F-16C_50', 'FA-18C_hornet'].includes(type)) throw Error();
    const prior = preferences()[type] ?? {};
    const settings = { ...prior.settings };
    const viper = type === 'F-16C_50';
    const cmds = viper ? data.MPD?.CMDS : data.ALR67?.CMDS;
    const programs = cmds?.CMDSProgramSettings;
    let changed = false;
    for (const key of Object.keys(DTC.normalize(DTC.presets[type].settings))) {
        const [block, name, param] = key.split('.');
        if (block === 'COLR') {
            if (data.COLR?.[name] !== undefined) {
                settings[key] = String(data.COLR[name]);
                settings.colors = changed = true;
            }
            continue;
        }
        if (block !== 'CMDS' || !cmds) continue;
        let value;
        if (name === 'delay')
            value = viper ? cmds.CMDSPrograms?.delayBetweenPrograms : programs?.delay_between_programs;
        else if (name === 'bingo') value = cmds.CMDSBingoSettings?.[param];
        else {
            const store = param[0].toUpperCase() + param.slice(1, viper ? -2 : -1);
            const field = viper
                ? { BQ: 'BurstQuantity', BI: 'BurstInterval', SQ: 'SalvoQuantity', SI: 'SalvoInterval' }[
                      param.slice(-2)
                  ]
                : { Q: 'Quantity', I: 'Interval', R: 'Repeat' }[param.at(-1)];
            value = programs?.[name]?.[store]?.[field];
        }
        if (value !== undefined) {
            settings[key] = value;
            settings.cmds = changed = true;
        }
    }
    if (!changed) throw Error();
    return { [type]: { ...prior, settings } };
}

function readLua(text) {
    const table = root(text),
        options = lookup(table, 'OPTIONS'),
        result = {};
    for (const [type, preset] of Object.entries(DTC.presets)) {
        const block = lookup(options, type);
        if (!block?.fields) continue;
        const settings = {};
        for (const [key, value] of Object.entries(preferences()[type]?.settings ?? {})) {
            if (/^(CMDS\.|COLR\.|cmds$|colors$)/.test(key)) settings[key] = value;
        }
        for (const fields of Object.values(preset.settings))
            for (const [key, f] of Object.entries(fields)) {
                const value = literal(at(block, aliases[key] ?? key));
                if (value !== undefined)
                    settings[key] = key.startsWith('COLR.')
                        ? String(value)
                        : f.multi
                          ? String(value).replace(/\s/g, '').toUpperCase()
                          : value;
            }
        if (lookup(block, 'CMDS')) settings.cmds = !!lookup(block, 'CMDS')?.fields;
        if (lookup(block, 'COLR')) settings.colors = !!lookup(block, 'COLR')?.fields;
        result[type] = { advanced: true, settings, waypoints: literal(at(block, wpPath)) === true };
    }
    const refresh = literal(lookup(table, 'LANDING_REFRESH'));
    if (typeof refresh === 'boolean') result.landingRefresh = refresh;
    return result;
}
function clean(input) {
    const result = {};
    if (typeof input.saveAs === 'boolean') result.saveAs = input.saveAs;
    if (typeof input.landingRefresh === 'boolean') result.landingRefresh = input.landingRefresh;
    if (Object.hasOwn(DTC.presets, input.type)) result.type = input.type;
    for (const [type, preset] of Object.entries(DTC.presets)) {
        const item = input[type];
        if (!item) continue;
        const out = { settings: DTC.normalize(preset.settings, item.settings) };
        for (const key of [...Object.keys(preset.options), 'advanced', 'waypoints'])
            if (typeof item[key] === 'boolean') out[key] = item[key];
        result[type] = out;
    }
    return result;
}
function setPath(node, path, value) {
    const parts = path.split('.');
    const key = parts.pop();
    for (const part of parts) node = node[part] ??= {};
    node[key] = value;
}
function values(profile) {
    const OPTIONS = {};
    for (const [type, preset] of Object.entries(DTC.presets)) {
        const block = (OPTIONS[type] = {});
        const options = profile[type] ?? {};
        const c = DTC.normalize(preset.settings, options.settings);
        for (const [key, value] of Object.entries(c)) {
            if (['colors', 'cmds', 'SUPPLY'].includes(key)) continue;
            if ((key.startsWith('CMDS.') && !c.cmds) || (key.startsWith('COLR.') && !c.colors)) continue;
            if (key.startsWith('DISPLAYS.') && !c[key.replace(/mode$/, 'page')]) continue;
            if (key.startsWith('MISC.') && value === 0) continue;
            setPath(block, aliases[key] ?? key, key.startsWith('COLR.') ? Number(value) : value);
        }
        if (!preset.json) setPath(block, wpPath, !!options.waypoints);
    }
    return { OPTIONS, LANDING_REFRESH: !!profile.landingRefresh };
}
function keyText(k) {
    return /^\d+$/.test(k) ? '[' + k + ']' : /^\w+$/.test(k) ? k : '[' + JSON.stringify(k) + ']';
}
function encode(value, indent) {
    if (value === null) return 'nil';
    if (typeof value !== 'object') return JSON.stringify(value);
    return (
        '{\n' +
        Object.entries(value)
            .map(([key, v]) => indent + '    ' + keyText(key) + ' = ' + encode(v, indent + '    ') + ',\n')
            .join('') +
        indent +
        '}'
    );
}
// Replace only known scalar ranges. Insert missing keys just inside the opening brace.
function writeLua(text, profile) {
    const edits = [];
    function patch(table, object, indent) {
        const existing = entries(table);
        const insert = [];
        for (const [key, value] of Object.entries(object)) {
            const old = existing.get(key);
            const pad = indent + '    ';
            if (!old) insert.push(pad + keyText(key) + ' = ' + encode(value, pad) + ',');
            else if (old.fields && value && typeof value === 'object') patch(old, value, pad);
            else edits.push([...old.range, encode(value, pad)]);
        }
        if (insert.length)
            edits.push([table.range[0] + 1, table.range[0] + 1, '\n' + insert.join('\n') + '\n' + indent]);
    }
    const parsed = root(text),
        config = values(profile);
    for (const [type, block] of Object.entries(config.OPTIONS)) {
        const previous = lookup(lookup(parsed, 'OPTIONS'), type);
        for (const key of ['CMDS', 'COLR']) if (!block[key] && lookup(previous, key)) block[key] = null;
        for (const key of ['Bingo', 'CARAALOW', 'ILSFrequency', 'TGPCode', 'TACANChannel'])
            if (block.MISC && !block.MISC[key] && at(previous, 'MISC.' + key)) block.MISC[key] = null;
        if (type === 'F-15ESE') {
            for (const key of Object.keys(DTC.normalize(DTC.presets[type].settings))) {
                if (
                    key.startsWith('DISPLAYS.') &&
                    at(previous, key) &&
                    !key.split('.').reduce((v, k) => v?.[k], block)
                )
                    setPath(block, key, null);
            }
        }
    }
    patch(parsed, config, '');
    for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0]))
        text = text.slice(0, start) + value + text.slice(end);
    root(text);
    return text;
}
let original = 'return {\n}\n',
    pending;
const report = (text) => (byId('result').textContent = text);
byId('choose').hidden = !window.showSaveFilePicker;
byId('picker').checked = !!preferences().saveAs;
byId('picker').onchange = () =>
    localStorage.setItem('export', JSON.stringify({ ...preferences(), saveAs: byId('picker').checked }));
byId('landing').checked = !!preferences().landingRefresh;
byId('landing').onchange = () =>
    localStorage.setItem(
        'export',
        JSON.stringify({ ...preferences(), landingRefresh: byId('landing').checked }),
    );
byId('source').onchange = async (event) => {
    byId('apply').disabled = true;
    original = 'return {\n}\n';
    try {
        const file = event.target.files[0];
        if (!file || file.size > 2_000_000) throw Error();
        const text = await file.text(),
            lua = /\.lua$/i.test(file.name);
        pending = clean(
            lua ? readLua(text) : /\.dtc$/i.test(file.name) ? readNative(JSON.parse(text)) : JSON.parse(text),
        );
        if (lua) original = text;
        const names = Object.keys(pending)
            .filter((k) => DTC.presets[k])
            .map((k) => DTC.presets[k].name);
        if (!names.length && pending.landingRefresh === undefined) throw Error();
        report('К импорту готовы ' + (names.join(', ') || 'общие настройки'));
        byId('apply').disabled = false;
    } catch {
        report('Проверьте формат файла и диапазоны параметров. Настройки не изменены.');
    }
};
byId('apply').onclick = () => {
    const merged = { ...preferences(), ...pending };
    localStorage.setItem('export', JSON.stringify(merged));
    byId('landing').checked = !!merged.landingRefresh;
    byId('picker').checked = !!merged.saveAs;
    report('Настройки импортированы. Снова откройте расширение на карте.');
};
function download(name, text) {
    const link = document.createElement('a');
    link.download = name;
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
byId('backup').onclick = () =>
    download('SARMAT-settings.json', JSON.stringify(clean(preferences()), null, 2));
async function exportLua(direct) {
    try {
        const text = writeLua(original, preferences());
        if (!direct) return download('config.user.lua', text);
        const handle = await window.showSaveFilePicker({ suggestedName: 'config.user.lua' });
        const writer = await handle.createWritable();
        await writer.write(text);
        await writer.close();
        report('Файл сохранён.');
    } catch (e) {
        if (e.name !== 'AbortError') report('Не удалось сохранить файл. Проверьте исходный конфиг.');
    }
}
byId('legacy').onclick = () => exportLua(false);
byId('saveAs').hidden = !window.showSaveFilePicker;
byId('saveAs').onclick = () => exportLua(true);
