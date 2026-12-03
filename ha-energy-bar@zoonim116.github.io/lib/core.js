// Sensor detection, snapshot and day totals: a port of HomeEnergyCore from the
// macOS app (HA Energy Bar). No GNOME imports, so the tests run under node.

/** What a sensor is used for. */
export const ROLES = [
    'pv', 'pv1', 'pv2', 'load', 'grid', 'batterySoc', 'batteryPower', 'car', 'inverterTemp',
    'microPower', 'genPower', 'genPortMode',
    'pvEnergy', 'loadEnergy', 'importEnergy', 'exportEnergy', 'forecast',
];

/** Defaults are the Deye via Solarman/Modbus names from the mobile app; anything missing is auto-detected. */
export const DEFAULT_ENTITIES = {
    pv: 'sensor.deye_pv_power',
    pv1: 'sensor.deye_pv1_power',
    pv2: 'sensor.deye_pv2_power',
    load: 'sensor.deye_load_power',
    grid: 'sensor.deye_grid_power',
    batterySoc: 'sensor.deye_battery_soc',
    batteryPower: 'sensor.deye_battery_power',
    car: 'sensor.ev_charger_power',
    inverterTemp: 'sensor.deye_radiator_temperature',
    pvEnergy: 'sensor.deye_today_production',
    loadEnergy: 'sensor.deye_today_load_consumption',
    importEnergy: 'sensor.deye_today_energy_import',
    exportEnergy: 'sensor.deye_today_energy_export',
    forecast: 'sensor.energy_production_today_remaining',
};

export const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// MARK: - Entities

/** State of one Home Assistant entity: `{state, attributes}`. */
export function entity(state, attributes = {}) {
    return {state, attributes};
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Numeric state; null for `unavailable` / `unknown`. */
export function numberOf(e) {
    if (!e || typeof e.state !== 'string' || !NUMBER.test(e.state))
        return null;
    return Number(e.state);
}

export function unitOf(e) {
    const u = e?.attributes?.unit_of_measurement;
    return typeof u === 'string' ? u : null;
}

/** Power in kW, converting from W / MW by unit (W when not given). */
export function kilowatts(e) {
    const v = numberOf(e);
    if (v === null)
        return null;
    switch (unitOf(e)?.toLowerCase()) {
    case 'kw': return v;
    case 'mw': return v * 1000;
    default: return v / 1000;
    }
}

/** Energy in kWh (Wh / MWh converted, kWh when not given). */
export function kilowattHours(e) {
    const v = numberOf(e);
    if (v === null)
        return null;
    switch (unitOf(e)?.toLowerCase()) {
    case 'wh': return v / 1000;
    case 'mwh': return v * 1000;
    default: return v;
    }
}

/** HA sends states as strings, but be tolerant of numbers. */
export function stringify(value) {
    if (typeof value === 'string')
        return value;
    if (value === null || value === undefined)
        return 'unknown';
    return String(value);
}

/**
 * Applies a compressed `subscribe_entities` event to `entities` (mutated):
 * `a` added (full), `c` changed (`+` new values, `-` removed attributes), `r` removed.
 */
export function applyEntityEvent(entities, event) {
    if (isObject(event.a)) {
        for (const [id, v] of Object.entries(event.a)) {
            if (!isObject(v))
                continue;
            entities[id] = entity(stringify(v.s), isObject(v.a) ? {...v.a} : {});
        }
    }
    if (isObject(event.c)) {
        for (const [id, diff] of Object.entries(event.c)) {
            if (!isObject(diff))
                continue;
            const old = entities[id];
            const e = old ? entity(old.state, {...old.attributes}) : entity('unknown');
            const plus = isObject(diff['+']) ? diff['+'] : null;
            const minus = isObject(diff['-']) ? diff['-'] : null;
            for (const key of Array.isArray(minus?.a) ? minus.a : [])
                delete e.attributes[key];
            if (isObject(plus?.a))
                Object.assign(e.attributes, plus.a);
            if (plus && plus.s !== undefined && plus.s !== null)
                e.state = stringify(plus.s);
            entities[id] = e;
        }
    }
    if (Array.isArray(event.r)) {
        for (const id of event.r)
            delete entities[id];
    }
}

// MARK: - Detection

const regexCache = new Map();

function regex(pattern) {
    let r = regexCache.get(pattern);
    if (!r) {
        r = new RegExp(pattern);
        regexCache.set(pattern, r);
    }
    return r;
}

/** `sensor.inverter_pv_power` → `inverter_pv_power`. */
export function objectId(id) {
    const dot = id.indexOf('.');
    return dot < 0 ? id : id.slice(dot + 1);
}

function normalize(s) {
    const words = s.toLowerCase().replace(/[^a-z0-9а-яё%]+/g, ' ').trim();
    return ` ${words} `;
}

/** One entity as seen by auto-detection: id + friendly name as words, unit, classes. */
export class Candidate {
    constructor(id, e) {
        const a = e.attributes ?? {};
        this.id = id;
        this.text = normalize(`${objectId(id)} ${typeof a.friendly_name === 'string' ? a.friendly_name : ''}`);
        this.unit = (unitOf(e) ?? '').toLowerCase();
        this.deviceClass = typeof a.device_class === 'string' ? a.device_class : '';
        this.stateClass = typeof a.state_class === 'string' ? a.state_class : '';
        this.state = e.state;
        this.options = Array.isArray(a.options) ? a.options.map(stringify) : null;
    }

    get domain() {
        const dot = this.id.indexOf('.');
        return dot < 0 ? this.id : this.id.slice(0, dot);
    }

    get isEnergy() {
        return this.deviceClass === 'energy' || ['kwh', 'wh', 'mwh'].includes(this.unit);
    }

    get isMeter() {
        return this.isEnergy && (this.stateClass === 'total_increasing' || this.stateClass === 'total');
    }

    get isPower() {
        return this.deviceClass === 'power' || ['w', 'kw', 'mw'].includes(this.unit);
    }

    has(pattern) {
        return regex(pattern).test(this.text);
    }

    ownedBy(prefix) {
        return prefix ? objectId(this.id).startsWith(prefix) : false;
    }
}

/**
 * The device part shared by several entities' object ids:
 * `living_room_deye_pv_power` + `living_room_deye_load_power` → `living_room_deye_`.
 */
export function devicePrefix(ids) {
    const words = ids.map(id => objectId(id).split('_').filter(w => w.length > 0));
    if (words.length === 0)
        return null;
    const first = words[0];
    if (words.length === 1)
        return first.length > 0 ? `${first[0]}_` : null;
    const common = [];
    for (let i = 0; i < Math.max(0, first.length - 1); i++) {
        const w = first[i];
        if (words.some(x => x.length <= i + 1 || x[i] !== w))
            break;
        common.push(w);
    }
    return common.length === 0 ? null : `${common.join('_')}_`;
}

/**
 * Best-scoring candidate (score null = no match); ties go to the shorter id.
 * `configured` wins when it exists; entities of the device `prefix` get a bonus.
 */
function pickEntity(states, candidates, configured, prefix, score) {
    if (configured && states[configured] !== undefined)
        return configured;
    let top = null;
    let topScore = -1;
    for (const c of candidates) {
        let s = score(c);
        if (s === null)
            continue;
        if (c.ownedBy(prefix))
            s += 5;
        if (s > topScore || (s === topScore && c.id.length < (top?.id.length ?? Infinity))) {
            top = c;
            topScore = s;
        }
    }
    return top?.id ?? null;
}

/**
 * Finds the inverter sensors among all entities (same rules as the mobile app).
 * `overrides`: role → entity chosen by hand in Settings; it wins when it exists.
 * Returns role → entity id (roles without a match are left out).
 */
export function detectEntities(states, overrides = {}) {
    const all = Object.keys(states).sort().map(id => new Candidate(id, states[id]));
    const sensors = all.filter(c => c.domain === 'sensor');

    const best = (role, score, {prefix = null, among = null} = {}) =>
        pickEntity(states, among ?? sensors, overrides[role] ?? DEFAULT_ENTITIES[role] ?? null, prefix, score);

    const out = {};
    const put = (role, id) => {
        if (id)
            out[role] = id;
    };

    put('pv', best('pv', scorePv));
    put('load', best('load', scoreLoad));
    put('grid', best('grid', scoreGrid));
    const prefix = devicePrefix([out.pv, out.load, out.grid].filter(Boolean));

    put('pv1', best('pv1', c => scoreString(c, 1), {prefix}));
    put('pv2', best('pv2', c => scoreString(c, 2), {prefix}));
    put('batterySoc', best('batterySoc', scoreSoc, {prefix}));
    put('batteryPower', best('batteryPower', scoreBatteryPower, {prefix}));
    put('car', best('car', scoreCar));
    put('inverterTemp', best('inverterTemp', c => scoreTemperature(c, prefix), {prefix}));
    put('pvEnergy', best('pvEnergy', scorePvEnergy, {prefix}));
    put('loadEnergy', best('loadEnergy', scoreLoadEnergy, {prefix}));
    put('importEnergy', best('importEnergy', scoreImportEnergy, {prefix}));
    put('exportEnergy', best('exportEnergy', scoreExportEnergy, {prefix}));
    put('forecast', best('forecast', scoreForecast));
    put('microPower', best('microPower', scoreMicroPower, {prefix}));
    put('genPower', best('genPower', scoreGenPower, {prefix}));
    put('genPortMode', best('genPortMode', scoreGenPortMode, {prefix, among: all}));
    return out;
}

// MARK: - Scores (ported from entity_detection.dart / device_entities.dart)

// Limits, settings or per-phase sensors — never the live total.
const notLive = ' (max|min|limit|rated|setting|peak|l1|l2|l3|phase|ct|external|internal|frequency|voltage|current) ';
// Meters for other periods, prices and forecasts — not today's measured energy.
const notMeter = ' (week|weekly|month|monthly|year|yearly|yesterday|tomorrow|hour|forecast|remaining|estimate|estimated|solcast|cost|price|compensation|l1|l2|l3|phase) ';
const setting = ' (max|min|limit|rated|setting|set|target|threshold|cutoff|shutdown|restart|low|high|equalization|float|absorption|protect|protection) ';
const micro = ' (micro|microinverter|micro inverter|hoymiles|apsystems|enphase|opendtu|ahoy|ahoydtu) ';
const gen = ' (gen|generator|genset) ';
const numbered = String.raw` (pv|mppt|string|dc) ?\d `;

const b = (v, score) => v ? score : 0;

export function scorePv(c) {
    if (!c.isPower || !c.has(' (pv|solar|photovoltaic|production) ') || c.has(numbered) || c.has(notLive))
        return null;
    return b(c.has(' total '), 1) + b(c.has(' (pv|solar) power '), 2);
}

export function scoreString(c, n) {
    if (!c.isPower || !c.has(` (pv|mppt|string|dc) ?${n} `) || c.has(notLive))
        return null;
    return b(c.has(' power '), 1);
}

export function scoreLoad(c) {
    if (!c.isPower || !c.has(' (load|consumption|house) ') ||
        c.has(' (ups|smart|backup|gen|generator) ') || c.has(notLive))
        return null;
    return b(c.has(' total '), 1) + b(c.has(' load power '), 2);
}

export function scoreGrid(c) {
    if (!c.isPower || !c.has(' grid ') || c.has(notLive))
        return null;
    return b(c.has(' total '), 1) + b(c.has(' grid power '), 2);
}

export function scoreBatteryPower(c) {
    if (!c.isPower || !c.has(' (battery|bms) ') ||
        c.has(' (charge|charging|discharge|discharging) (limit|current)') || c.has(notLive))
        return null;
    return b(c.has(' battery power '), 2);
}

export function scoreSoc(c) {
    if (c.unit !== '%' || !(c.deviceClass === 'battery' || c.has(' (soc|state of charge|battery) ')) ||
        c.has(' (soh|health|max|min|limit|shutdown|low|restart|capacity|grid charge|setting) '))
        return null;
    return b(c.has(' soc ') || c.has(' state of charge '), 2) + b(c.has(' battery '), 1);
}

export function scoreTemperature(c, inverterPrefix) {
    if (!(c.unit === '°c' || c.deviceClass === 'temperature') || !c.has(' temp(erature)? ') ||
        c.has(' (battery|bms) '))
        return null;
    const inverterWord = c.has(' (radiator|heat ?sink|dc|inverter|igbt|ac) ');
    if (!c.ownedBy(inverterPrefix) && (!inverterWord || c.has(' (outdoor|room|weather) ')))
        return null;
    return b(inverterWord, 2);
}

export function scoreCar(c) {
    if (!c.isPower || !c.has(' (ev|charger|wallbox|car|evse|charging station) ') || c.has(notLive))
        return null;
    return b(c.has(' charg'), 1);
}

function meterScore(c) {
    return b(c.has(' (today|daily|day) '), 2) + b(c.has(' total '), 1);
}

export function scorePvEnergy(c) {
    if (!c.isMeter || !c.has(' (pv|solar|production|generation|yield) ') || c.has(numbered) ||
        c.has(' (grid|load|battery|gen|generator) ') || c.has(notMeter))
        return null;
    return meterScore(c);
}

export function scoreLoadEnergy(c) {
    if (!c.isMeter || !c.has(' (load|consumption|house|home) ') ||
        c.has(' (grid|ups|smart|backup|gen|generator|battery|ev|car|charger) ') || c.has(notMeter))
        return null;
    return meterScore(c) + b(c.has(' load '), 1);
}

export function scoreImportEnergy(c) {
    if (!c.isMeter || !c.has(' (import|imported|bought|purchased|buy|from grid) ') ||
        c.has(' (export|exported|sold|sell|battery) ') || c.has(notMeter))
        return null;
    return meterScore(c) + b(c.has(' grid '), 1);
}

export function scoreExportEnergy(c) {
    if (!c.isMeter || !c.has(' (export|exported|sold|sell|feed ?in|to grid) ') ||
        c.has(' (import|imported|bought|purchased|battery) ') || c.has(notMeter))
        return null;
    return meterScore(c) + b(c.has(' grid '), 1);
}

export function scoreForecast(c) {
    if (!c.isEnergy || !c.has(' remaining ') || !c.has(' (forecast|production|solcast|solar|pv) ') ||
        c.has(' (tomorrow|battery) '))
        return null;
    return b(c.has(' today '), 1);
}

export function scoreMicroPower(c) {
    if (!c.isPower || !c.has(micro) || c.has(setting))
        return null;
    return b(c.has(' (ac|output|total) '), 1);
}

export function scoreGenPower(c) {
    if (!c.isPower || !c.has(gen) || c.has(micro) || c.has(setting) ||
        c.has(' (l ?2|phase ?2|ph ?2) ') || c.has(' (l ?3|phase ?3|ph ?3) '))
        return null;
    return b(c.has(' power '), 1);
}

/** The inverter's «GEN port» setting, read from its select (or a sensor mirroring it). */
export function scoreGenPortMode(c) {
    if (c.unit !== '' || !['select', 'input_select', 'sensor'].includes(c.domain) ||
        !c.has(gen) || !c.has(' (port|mode|use|usage|function) '))
        return null;
    const options = [c.state, ...(c.options ?? [])];
    return options.some(o => parseGenPortMode(o) !== null) ? 1 : 0;
}

// MARK: - Snapshot

/**
 * Device on the inverter's GEN port: 'none' | 'micro' | 'generator' | 'smartLoad'.
 * A microinverter or a generator feeds the inverter; SmartLoad is an output.
 * Parses the «GEN port» setting as HA shows it (Deye: `Generator Input`,
 * `SmartLoad Output`, `Micro INV Input`); null — unknown.
 */
export function parseGenPortMode(state) {
    const s = (state ?? '').toLowerCase();
    if (s.includes('micro') || s.includes('микро'))
        return 'micro';
    if (s.includes('smart') || s.includes('load') || s.includes('нагруз'))
        return 'smartLoad';
    if (s.includes('gen') || s.includes('генер'))
        return 'generator';
    return null;
}

/** Below 10 W a flow counts as idle. */
export const flowOn = kw => Math.abs(kw) >= 0.01;

/**
 * Everything the panel shows. Powers are kW; null = sensor missing/unavailable.
 * battery: + charging, − discharging. grid: + import, − export.
 * gen: GEN port power, + into the inverter; SmartLoad — the magnitude it takes.
 */
export function emptySnapshot() {
    return {
        pv: null, pv1: null, pv2: null, house: null,
        battery: null, soc: null, grid: null,
        car: null, hasCar: false,
        gen: null, genSource: 'none',
        inverterTemp: null,
        sun: null, // {isUp, nextRising: Date, nextSetting: Date}
        forecastRemaining: null, // kWh left today
    };
}

/** Power the inverter passes: sun, GEN input, battery discharge, import. */
export function inverterThroughput(s) {
    const bat = s.battery ?? 0;
    const g = s.grid ?? 0;
    const m = s.genSource === 'smartLoad' ? 0 : (s.gen ?? 0);
    return (s.pv ?? 0) + Math.max(m, 0) + Math.max(-bat, 0) + Math.max(g, 0);
}

/**
 * The GEN port node. With the port setting known it is what it says; without it
 * the device producing now, microinverter first, else whichever exists.
 */
export function pickGenPort({micro: microId = null, generator = null, mode = null}, e) {
    const exists = id => id !== null && id !== undefined && e[id] !== undefined;
    const source = parseGenPortMode(mode !== null ? e[mode]?.state : null);
    if (source) {
        const ids = source === 'micro' ? [microId, generator] : [generator, microId];
        const id = ids.find(exists) ?? ids[0] ?? mode;
        return id !== null && id !== undefined ? {id, source} : null;
    }
    const options = [];
    if (exists(microId))
        options.push({id: microId, source: 'micro'});
    if (exists(generator))
        options.push({id: generator, source: 'generator'});
    return options.find(o => flowOn(kilowatts(e[o.id]) ?? 0)) ?? options[0] ?? null;
}

/** PV1 + PV2 when there is no total sensor; null when neither exists. */
export function sumStrings(a, b2) {
    if ((a === null || a === undefined) && (b2 === null || b2 === undefined))
        return null;
    return (a ?? 0) + (b2 ?? 0);
}

function parseDate(value) {
    if (typeof value !== 'string')
        return null;
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : new Date(t);
}

/** Entity map → snapshot. */
export function buildSnapshot(e, roles, {batteryChargePositive, gridImportPositive}) {
    const ent = r => (roles[r] ? e[roles[r]] ?? null : null);
    const kw = r => kilowatts(ent(r));
    const signed = (r, positive) => {
        const v = kw(r);
        return v === null ? null : positive ? v : -v;
    };

    const s = emptySnapshot();
    s.pv1 = kw('pv1');
    s.pv2 = kw('pv2');
    s.pv = kw('pv') ?? sumStrings(s.pv1, s.pv2);
    s.house = kw('load');
    s.battery = signed('batteryPower', batteryChargePositive);
    s.soc = numberOf(ent('batterySoc'));
    s.grid = signed('grid', gridImportPositive);
    s.car = kw('car');
    s.hasCar = ent('car') !== null;
    s.inverterTemp = numberOf(ent('inverterTemp'));

    const port = pickGenPort({micro: roles.microPower ?? null, generator: roles.genPower ?? null,
        mode: roles.genPortMode ?? null}, e);
    if (port) {
        s.genSource = port.source;
        const v = kilowatts(e[port.id]);
        s.gen = port.source === 'smartLoad' && v !== null ? Math.abs(v) : v;
    }

    const f = ent('forecast');
    const fv = numberOf(f);
    if (f && fv !== null)
        s.forecastRemaining = unitOf(f)?.toLowerCase() === 'wh' ? fv / 1000 : fv;

    const sun = e['sun.sun'];
    if (sun) {
        const rising = parseDate(sun.attributes?.next_rising);
        const settingAt = parseDate(sun.attributes?.next_setting);
        if (rising && settingAt)
            s.sun = {isUp: sun.state === 'above_horizon', nextRising: rising, nextSetting: settingAt};
    }
    return s;
}

/**
 * Learns sign conventions from the energy balance: sun + grid − battery ≈ load
 * (grid + import, battery + charging). A sign flips only after a clear majority.
 */
export class SignLearner {
    constructor() {
        this._battery = 0;
        this._grid = 0;
        this._cap = 20;
    }

    batteryChargePositive(fallback) {
        return this._battery === 0 ? fallback : this._battery > 0;
    }

    gridImportPositive(fallback) {
        return this._grid === 0 ? fallback : this._grid > 0;
    }

    /** Raw values in kW as reported by the sensors. */
    observe({pv, load, grid, battery}) {
        if ([pv, load, grid, battery].some(v => v === null || v === undefined))
            return;
        const residual = (sg, sb) => Math.abs(pv + sg * grid - sb * battery - load);
        const candidates = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
            .map(([sg, sb]) => [sg, sb, residual(sg, sb)])
            .sort((x, y) => x[2] - y[2]);
        const [sg, sb, r] = candidates[0];
        // Only trust samples where the best reading is good and the components matter.
        if (r > 0.3 + 0.1 * load)
            return;
        const clamp = v => Math.min(Math.max(v, -this._cap), this._cap);
        if (Math.abs(battery) > 0.15 && residual(sg, -sb) - r > 0.1)
            this._battery = clamp(this._battery + sb);
        if (Math.abs(grid) > 0.15 && residual(-sg, sb) - r > 0.1)
            this._grid = clamp(this._grid + sg);
    }
}

// MARK: - Day totals

/** Meters picked in HA's Energy dashboard (`energy/get_prefs`). */
export function parseEnergyPrefs(result) {
    const p = {solar: [], gridImport: [], gridExport: [], batteryIn: [], batteryOut: []};
    if (!isObject(result) || !Array.isArray(result.energy_sources))
        return p;
    const str = v => typeof v === 'string';
    for (const s of result.energy_sources.filter(isObject)) {
        switch (s.type) {
        case 'solar':
            if (str(s.stat_energy_from))
                p.solar.push(s.stat_energy_from);
            break;
        case 'grid':
            for (const f of Array.isArray(s.flow_from) ? s.flow_from.filter(isObject) : []) {
                if (str(f.stat_energy_from))
                    p.gridImport.push(f.stat_energy_from);
            }
            for (const f of Array.isArray(s.flow_to) ? s.flow_to.filter(isObject) : []) {
                if (str(f.stat_energy_to))
                    p.gridExport.push(f.stat_energy_to);
            }
            // Newer single-entry format.
            if (str(s.stat_energy_from))
                p.gridImport.push(s.stat_energy_from);
            if (str(s.stat_energy_to))
                p.gridExport.push(s.stat_energy_to);
            break;
        case 'battery':
            if (str(s.stat_energy_to))
                p.batteryIn.push(s.stat_energy_to);
            if (str(s.stat_energy_from))
                p.batteryOut.push(s.stat_energy_from);
            break;
        }
    }
    return p;
}

export function emptyMeters() {
    return {pv: [], imports: [], exports: [], load: [], batteryIn: [], batteryOut: []};
}

/** Every statistic id the meters use, sorted, no duplicates. */
export function allMeterIds(m) {
    return [...new Set([...m.pv, ...m.imports, ...m.exports, ...m.load, ...m.batteryIn, ...m.batteryOut])].sort();
}

/**
 * Statistic ids per role, summed (two solar arrays, two tariffs).
 * A meter picked by hand first, then the Energy dashboard, then the detected one.
 */
export function resolveMeters(prefs, roles, manual, exists) {
    const detected = role => (roles[role] && exists(roles[role]) ? [roles[role]] : []);
    const pick = (role, fromPrefs) => (manual.has(role) || fromPrefs.length === 0 ? detected(role) : fromPrefs);
    return {
        pv: pick('pvEnergy', prefs.solar),
        imports: pick('importEnergy', prefs.gridImport),
        exports: pick('exportEnergy', prefs.gridExport),
        load: detected('loadEnergy'),
        batteryIn: prefs.batteryIn,
        batteryOut: prefs.batteryOut,
    };
}

/**
 * Day totals in kWh from per-meter values (null = no data). Without a load meter
 * consumption is HA's «home consumption»: solar + import − export + discharge − charge.
 */
export function dayTotals(m, value) {
    const sum = ids => {
        let out = null;
        for (const id of ids) {
            const v = value(id);
            if (v !== null && v !== undefined)
                out = (out ?? 0) + v;
        }
        return out;
    };
    const generation = sum(m.pv);
    const imported = sum(m.imports);
    const exported = sum(m.exports);
    let consumption = sum(m.load);
    if (m.load.length === 0 && (generation !== null || imported !== null)) {
        const battery = (sum(m.batteryOut) ?? 0) - (sum(m.batteryIn) ?? 0);
        consumption = Math.max(0, (generation ?? 0) + (imported ?? 0) - (exported ?? 0) + battery);
    }
    return {generation, consumption, imported, exported};
}

/** `recorder/statistics_during_period` with `types: [change]` → sum per statistic id. */
export function sumStatisticChanges(result) {
    const out = {};
    if (!isObject(result))
        return out;
    for (const [id, rows] of Object.entries(result)) {
        if (!Array.isArray(rows) || rows.length === 0)
            continue;
        out[id] = rows.reduce((acc, row) => acc + (typeof row?.change === 'number' ? row.change : 0), 0);
    }
    return out;
}
