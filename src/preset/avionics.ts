import defaults from '../avionics.json' with { type: 'json' };
import { type Sections, type Values, num, flag, choice } from './settings.ts';

const bingo = {
    ChaffNum: 10,
    FlaresNum: 10,
    Other1Num: 0,
    Other2Num: 0,
    FDBK: true,
    REQCTR: true,
    BINGO: true,
};
const stores = ['Chaff', 'Flare', 'Other1', 'Other2'];
const titles = { BQ: 'Количество в пачке', BI: 'Интервал, с', SQ: 'Число пачек', SI: 'Между пачками, с' };
const params = { BQ: 'BurstQuantity', BI: 'BurstInterval', SQ: 'SalvoQuantity', SI: 'SalvoInterval' };

export function avionics(viper: boolean) {
    const main = 'Программы CMDS';
    const fields: Sections = {
        [main]: { cmds: flag('Записать CMDS'), 'CMDS.delay': num('Задержка между программами, с', 0, 0, 10) },
    };
    if (viper) {
        fields[main].colors = flag('Записать цвета COLR');
        for (const [key, v] of Object.entries(bingo))
            fields[main]['CMDS.bingo.' + key] =
                typeof v === 'boolean' ? flag(key, v) : num('Bingo · ' + key, v, 0, 99);
    }
    for (const [name, values] of Object.entries(viper ? defaults.viper : defaults.hornet)) {
        const group = (fields['CMDS · ' + name] = {} as Sections[string]);
        for (const [key, v] of Object.entries(values) as [string, number][]) {
            const interval = key.endsWith('I');
            const label = viper
                ? key.slice(0, -2) + ' · ' + titles[key.slice(-2) as keyof typeof params]
                : key === 'chaffR'
                  ? 'Повторы импульса'
                  : interval
                    ? 'Интервал, с'
                    : key.slice(0, -1) + ' за импульс';
            group['CMDS.' + name + '.' + key] = interval
                ? viper
                    ? num(label, v, 0, 10, 0.01)
                    : num(label, v, 0.25, 5, 0.25)
                : num(label, v, 0, 99);
        }
    }
    if (viper)
        for (const [key, v] of Object.entries(defaults.colors)) {
            const [group, label] = key.split('_');
            (fields['COLR · ' + group] ??= {})['COLR.' + key] = choice(label, String(v), {
                1: 'Белый',
                2: 'Красный',
                3: 'Зелёный',
                4: 'Голубой',
                5: 'Жёлтый',
                6: 'Пурпурный',
                7: 'Синий',
                8: 'Серый',
            });
        }
    return fields;
}
export function colors(c: Values) {
    return Object.fromEntries(Object.keys(defaults.colors).map((k) => [k, Number(c['COLR.' + k])]));
}
export function viperCmds(c: Values) {
    const programs = Object.keys(defaults.viper).map((name) => [
        name,
        Object.fromEntries(
            stores.map((store) => [
                store,
                Object.fromEntries(
                    Object.entries(params).map(([suffix, key]) => [
                        key,
                        c['CMDS.' + name + '.' + store.toLowerCase() + suffix],
                    ]),
                ),
            ]),
        ),
    ]);
    return {
        CMDSBingoSettings: Object.fromEntries(Object.keys(bingo).map((k) => [k, c['CMDS.bingo.' + k]])),
        CMDSPrograms: { delayBetweenPrograms: c['CMDS.delay'] },
        CMDSProgramSettings: Object.fromEntries(programs),
    };
}
export function hornetCmds(c: Values) {
    const programs = Object.keys(defaults.hornet).map((name) => {
        const get = (key: string) => c['CMDS.' + name + '.' + key];
        return [
            name,
            {
                Chaff: { Quantity: get('chaffQ'), Repeat: get('chaffR'), Interval: get('chaffI') },
                Flare: { Quantity: get('flareQ') },
                Other1: { Quantity: get('other1Q') },
                Other2: { Quantity: get('other2Q') },
            },
        ];
    });
    return {
        CMDSProgramSettings: { delay_between_programs: c['CMDS.delay'], ...Object.fromEntries(programs) },
    };
}
