// Interface strings in Russian, Ukrainian and English (like the macOS and mobile
// apps). The language is set once from the system with setLanguage().

let lang = 2;

/** `ru`, `uk` or anything else (English); a locale like `uk_UA.UTF-8` works too. */
export function setLanguage(code) {
    const c = (code ?? '').slice(0, 2).toLowerCase();
    lang = c === 'ru' ? 0 : c === 'uk' ? 1 : 2;
}

const t = (ru, uk, en) => [ru, uk, en][lang];

export const L = {
    get home() { return t('Мой дом', 'Мій дім', 'My home'); },
    get online() { return t('онлайн', 'онлайн', 'online'); },
    get offline() { return t('офлайн', 'офлайн', 'offline'); },
    get connecting() { return t('подключение', 'підключення', 'connecting'); },
    get unauthorized() { return t('токен отклонён', 'токен відхилено', 'token rejected'); },
    get notConfigured() {
        return t('Укажите адрес Home Assistant и токен в настройках.',
            'Вкажіть адресу Home Assistant і токен у налаштуваннях.',
            'Enter your Home Assistant address and token in Settings.');
    },
    get openSettings() { return t('Открыть настройки', 'Відкрити налаштування', 'Open Settings'); },

    get sun() { return t('солнце', 'сонце', 'sun'); },
    get house() { return t('дом', 'дім', 'home'); },
    get battery() { return t('батарея', 'батарея', 'battery'); },
    get charging() { return t('заряд', 'заряд', 'charging'); },
    get discharging() { return t('разряд', 'розряд', 'discharging'); },
    get idle() { return t('покой', 'спокій', 'idle'); },
    get grid() { return t('сеть', 'мережа', 'grid'); },
    get fromGrid() { return t('из сети', 'з мережі', 'from grid'); },
    get toGrid() { return t('в сеть', 'в мережу', 'to grid'); },
    get micro() { return t('микроинвертор', 'мікроінвертор', 'microinverter'); },
    get generator() { return t('генератор', 'генератор', 'generator'); },
    get smartLoad() { return 'smart load'; },
    get ev() { return t('авто', 'авто', 'EV'); },
    get inverter() { return t('инвертор', 'інвертор', 'inverter'); },

    get today() { return t('СЕГОДНЯ', 'СЬОГОДНІ', 'TODAY'); },
    get generation() { return t('генерация', 'генерація', 'generation'); },
    get consumption() { return t('потребл.', 'спожив.', 'consumed'); },
    get imported() { return t('импорт', 'імпорт', 'import'); },
    get exported() { return t('экспорт', 'експорт', 'export'); },
    get kwhNote() { return t('все значения в кВт·ч', 'усі значення в кВт·год', 'all values in kWh'); },
    sunsetIn: s => t(`До заката ${s}`, `До заходу ${s}`, `Sunset in ${s}`),
    sunriseAt: s => t(`Восход в ${s}`, `Схід о ${s}`, `Sunrise at ${s}`),
    forecastLeft: s => t(`прогноз ещё ~${s} ${L.kWh}`, `прогноз ще ~${s} ${L.kWh}`, `forecast ~${s} ${L.kWh} more`),

    get kW() { return t('кВт', 'кВт', 'kW'); },
    get W() { return t('Вт', 'Вт', 'W'); },
    get kWh() { return t('кВт·ч', 'кВт·год', 'kWh'); },

    get settings() { return t('Настройки…', 'Налаштування…', 'Settings…'); },
    get refresh() { return t('Обновить', 'Оновити', 'Refresh'); },

    // Settings
    get connection() { return t('Подключение', 'Підключення', 'Connection'); },
    get serverURL() { return t('Адрес Home Assistant', 'Адреса Home Assistant', 'Home Assistant URL'); },
    get token() { return t('Долгосрочный токен', 'Довгостроковий токен', 'Long-lived access token'); },
    get tokenHint() {
        return t('Профиль → Безопасность → Долгосрочные токены доступа',
            'Профіль → Безпека → Довгострокові токени доступу',
            'Profile → Security → Long-lived access tokens');
    },
    get cloudflare() {
        return t('Cloudflare Access (необязательно)', "Cloudflare Access (необов'язково)", 'Cloudflare Access (optional)');
    },
    get saveConnect() { return t('Сохранить и подключиться', 'Зберегти і підключитися', 'Save & Connect'); },
    get status() { return t('Состояние', 'Стан', 'Status'); },
    get panel() { return t('Верхняя панель', 'Верхня панель', 'Top bar'); },
    get showIcons() { return t('Иконки', 'Іконки', 'Show icons'); },
    get units() { return t('Единицы мощности', 'Одиниці потужності', 'Power units'); },
    get color() { return t('Цвет', 'Колір', 'Color'); },
    get sensors() { return t('Сенсоры', 'Сенсори', 'Sensors'); },
    get sensorsHint() {
        return t('Пусто — автоопределение. Найденный сенсор показан в заголовке поля.',
            'Порожньо — автовизначення. Знайдений сенсор показано в заголовку поля.',
            'Empty = auto-detect. The detected sensor is shown in the field title.');
    },
    get signs() { return t('Знаки', 'Знаки', 'Signs'); },
    get gridSign() { return t('Сеть: «+» это', 'Мережа: «+» це', 'Grid: “+” means'); },
    get batterySign() { return t('Батарея: «+» это', 'Батарея: «+» це', 'Battery: “+” means'); },
    get auto() { return t('авто', 'авто', 'auto'); },
    get importWord() { return t('импорт', 'імпорт', 'import'); },
    get exportWord() { return t('экспорт', 'експорт', 'export'); },
    get chargeWord() { return t('заряд', 'заряд', 'charge'); },
    get dischargeWord() { return t('разряд', 'розряд', 'discharge'); },

    item(m) {
        switch (m) {
        case 'pv': return t('Солнце', 'Сонце', 'Solar');
        case 'pvTotal': return t('Солнце + микроинвертор', 'Сонце + мікроінвертор', 'Solar + microinverter');
        case 'load': return t('Дом', 'Дім', 'Home load');
        case 'battery': return t('Батарея %', 'Батарея %', 'Battery %');
        case 'batteryPower': return t('Батарея кВт', 'Батарея кВт', 'Battery power');
        case 'grid': return t('Сеть', 'Мережа', 'Grid');
        case 'gen': return t('Микроинвертор / GEN', 'Мікроінвертор / GEN', 'Microinverter / GEN');
        case 'car': return t('Авто', 'Авто', 'EV charger');
        case 'temp': return t('Темп. инвертора', 'Темп. інвертора', 'Inverter temp');
        default: return m;
        }
    },

    phosphor(p) {
        switch (p) {
        case 'amber': return t('янтарный', 'бурштиновий', 'amber');
        case 'ice': return t('холодный белый', 'холодний білий', 'ice');
        default: return t('зелёный', 'зелений', 'green');
        }
    },
};
