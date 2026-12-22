// One definition drives both the browser controls and validation of imported profiles.
export type Value = string | number | boolean;
export type Values = Record<string, Value>;
export interface Field {
    label: string;
    value: Value;
    min?: number;
    max?: number;
    step?: number;
    choices?: Record<string, string>;
    multi?: boolean;
}
export type Fields = Record<string, Field>;
export type Sections = Record<string, Fields>;
export const num = (label: string, value: number, min: number, max: number, step = 1) => ({
    label,
    value,
    min,
    max,
    step,
});
export const choice = (label: string, value: string, choices: Record<string, string>) => ({
    label,
    value,
    choices,
});
export const flag = (label: string, value = false) => ({ label, value });

export function normalize(sections: Sections, input: Values = {}) {
    const out: Values = {};
    for (const fields of Object.values(sections))
        for (const [key, f] of Object.entries(fields)) {
            const raw = input[key] ?? f.value;
            if (typeof raw !== typeof f.value) throw Error(f.label);
            if (
                typeof raw === 'number' &&
                (!Number.isFinite(raw) ||
                    raw < f.min! ||
                    raw > f.max! ||
                    Math.abs(raw / f.step! - Math.round(raw / f.step!)) > 1e-6)
            )
                throw Error(f.label);
            if (
                f.choices &&
                !(f.multi && raw === '') &&
                !(f.multi ? String(raw).split(',') : [String(raw)]).every((k) => Object.hasOwn(f.choices!, k))
            )
                throw Error(f.label);
            if (String(f.value).startsWith('#') && !/^#[a-f0-9]{6}$/i.test(String(raw))) throw Error(f.label);
            out[key] = raw;
        }
    return out;
}
export const sectorChoices = {
    NONE: 'Нет',
    ACTIVE_SECTORS: 'Активные сектора',
    OWN_SECTORS: 'Свои сектора',
    ENEMY_SECTORS: 'Чужие сектора',
    ALL_SECTORS: 'Все сектора',
};
export const bases = 'AIRFIELDS,FARPS',
    posts = 'STRONGPOINTS,STRONGHOLDS';
export function selection(
    prefix: string,
    sources: string,
    side: string,
    limit: number,
    max: number,
    nm = 0,
    order = 'FRONT',
): Fields {
    return {
        [prefix + '_SOURCES']: {
            ...choice('Источники', sources, {
                AIRFIELDS: 'Аэродромы',
                FARPS: 'FARP и FOB',
                STRONGPOINTS: 'Опорные пункты OP',
                STRONGHOLDS: 'Стронгхолды',
                ...(prefix === 'WP' ? { GROUPS: 'Группы' } : {}),
            }),
            multi: true,
        },
        [prefix + '_SIDE']: choice('Сторона', side, { ALL: 'Обе', OWN: 'Свои', ENEMY: 'Противник' }),
        [prefix + '_ORDER']: choice('Порядок', order, {
            FRONT: 'Сначала ближние к фронту',
            FRONT_FAR: 'Сначала дальние',
            WEST_EAST: 'Запад → восток',
            EAST_WEST: 'Восток → запад',
            NORTH_SOUTH: 'Север → юг',
            SOUTH_NORTH: 'Юг → север',
            NAME: 'По имени',
            MAP: 'Как на карте',
        }),
        [prefix + '_NM']: num('От фронта, NM (0 — вся карта)', nm, 0, 10000),
        [prefix + '_LIMIT']: num('Лимит точек', limit, 0, max),
    };
}
export const defence = (max: number, initial = max) => ({
    THREATS: num('Кольца противника', initial, 0, max),
    MIN_RANGE: num('Мин. дальность ПВО, м', 6000, 0, 1000000),
    DEDUP_M: num('Объединять однотипные ближе, м', 5000, 0, 1000000),
});
