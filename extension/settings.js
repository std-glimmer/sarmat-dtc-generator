// Only mount one section at a time. Nothing is committed until Apply.
let draft;
function renderSection() {
    const preset = DTC.presets[preferences.type];
    const section = $('section').value;
    const fields = $('fields');
    fields.replaceChildren();
    fields.dataset.current = section;
    fields.scrollTop = 0;
    const independent = section.includes('CMDS') || section.includes('COLR') || section.startsWith('ППМ');
    fields.onchange = () => {
        if (!independent) $('advanced').checked = true;
    };
    for (const [key, f] of Object.entries(preset.settings[section])) {
        const label = document.createElement('label');
        label.append(f.label);
        if (f.multi) {
            const box = document.createElement('div');
            for (const [value, text] of Object.entries(f.choices)) {
                const row = document.createElement('label');
                const check = document.createElement('input');
                check.type = 'checkbox';
                check.value = value;
                check.name = key;
                check.checked = draft[key].split(',').includes(value);
                check.onchange = () =>
                    (draft[key] = Array.from(box.querySelectorAll(':checked'), (el) => el.value).join(','));
                row.append(check, text);
                box.append(row);
            }
            const group = document.createElement('div');
            group.className = 'sources';
            group.append(f.label, box);
            fields.append(group);
            continue;
        }
        const input = document.createElement(f.choices ? 'select' : 'input');
        input.name = key;
        if (f.choices) {
            for (const [value, text] of Object.entries(f.choices)) input.add(new Option(text, value));
            input.value = draft[key];
        } else if (typeof f.value === 'boolean') {
            input.type = 'checkbox';
            input.checked = draft[key];
        } else {
            input.type = typeof f.value === 'number' ? 'number' : 'color';
            if (input.type === 'number')
                Object.assign(input, { min: f.min, max: f.max, step: f.step, required: true });
            input.value = draft[key];
        }
        input.oninput = () => {
            if (key.startsWith('CMDS.')) draft.cmds = true;
            if (key.startsWith('COLR.')) draft.colors = true;
            if (key.startsWith('CMDS.') && fields.querySelector('[name=cmds]'))
                fields.querySelector('[name=cmds]').checked = true;
            if (input.validity.valid)
                draft[key] =
                    input.type === 'checkbox'
                        ? input.checked
                        : input.type === 'number'
                          ? input.valueAsNumber
                          : input.value;
        };
        label.append(input);
        fields.append(label);
    }
}
$('customize').onclick = () => {
    const type = preferences.type,
        preset = DTC.presets[type];
    const modern = !!preset.json;
    draft = DTC.normalize(preset.settings, preferences[type]?.settings);
    $('advanced').checked = modern || !!preferences[type]?.advanced;
    $('toggle').hidden = modern;
    $('heading').textContent = preset.name + ' · Параметры экспорта';
    $('info').textContent = modern
        ? 'Нулевой радиус маршрута снимает ограничение. Нулевые поля оборудования не записываются.'
        : 'Изменение отбора включает расширенный профиль. CMDS, COLR и ППМ доступны в обоих профилях.';
    $('section').replaceChildren(...Object.keys(preset.settings).map((key) => new Option(key, key)));
    renderSection();
    $('settings').showModal();
};
$('section').onchange = () => {
    if (!$('config').reportValidity()) {
        $('section').value = $('fields').dataset.current;
        return;
    }
    renderSection();
};
$('cancel').onclick = () => $('settings').close();
$('defaults').onclick = () => {
    draft = DTC.normalize(DTC.presets[preferences.type].settings);
    renderSection();
};
$('config').onsubmit = (event) => {
    event.preventDefault();
    const type = preferences.type;
    const settings = DTC.normalize(DTC.presets[type].settings, draft);
    const advanced = $('advanced').checked;
    if (
        type === 'FA-18C_hornet' &&
        advanced &&
        !Object.entries(settings).some(
            ([key, v]) => /^(CORRIDOR|FLOT|FAOR)_\d/.test(key) && String(v).startsWith('FRONT'),
        )
    ) {
        $('info').textContent = 'Назначьте фронт хотя бы одной линии SA.';
        return;
    }
    preferences[type] = { ...preferences[type], advanced, settings };
    savePreferences();
    $('settings').close();
    showOptions();
    render();
};
