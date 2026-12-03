// Number formats, panel items, labels and the phosphor palette. No GNOME
// imports, so the tests run under node.

import {flowOn} from './core.js';
import {L} from './l10n.js';

/** Values the top bar can show, in this order. */
export const MENU_ITEMS = ['pv', 'pvTotal', 'load', 'battery', 'batteryPower', 'grid', 'gen', 'car', 'temp'];
export const PHOSPHORS = ['green', 'amber', 'ice'];
export const SIGN_MODES = ['auto', 'plus', 'minus'];

/** Rounds .5 away from zero, like Swift's `rounded()`. */
const round = x => Math.sign(x) * Math.round(Math.abs(x));

/** Power numbers: kW with two decimals (`6.42`) or whole watts (`6420`). */
export class PowerFormat {
    constructor(watts) {
        this.watts = watts;
    }

    get unit() {
        return this.watts ? L.W : L.kW;
    }

    value(kw, digits = 2) {
        if (kw === null || kw === undefined)
            return '—';
        return this.watts ? String(Math.round(Math.abs(kw) * 1000)) : Math.abs(kw).toFixed(digits);
    }

    /** `1.20` positive, `−2.40` negative (U+2212); no `+`, no sign below 10 W. */
    signed(kw) {
        if (kw === null || kw === undefined)
            return '—';
        return (kw <= -0.01 ? '−' : '') + this.value(kw);
    }
}

export function kwh(v) {
    if (v === null || v === undefined)
        return '—';
    return v >= 100 ? v.toFixed(0) : v.toFixed(1);
}

export const percent = v => (v === null || v === undefined ? '—' : `${round(v)}%`);
export const degrees = v => `${round(v)}°`;

export function genLabel(source) {
    switch (source) {
    case 'micro': return L.micro;
    case 'generator': return L.generator;
    case 'smartLoad': return L.smartLoad;
    default: return '';
    }
}

/** Line icon (icons/*.svg) for the GEN port device. */
export function genIcon(source) {
    switch (source) {
    case 'micro': return 'micro_inverter';
    case 'generator': return 'generator';
    case 'smartLoad': return 'smart_load';
    default: return 'inverter';
    }
}

export function batteryLabel(kw) {
    if (kw === null || kw === undefined || !flowOn(kw))
        return `${L.battery} · ${L.idle}`;
    return `${L.battery} · ${kw > 0 ? L.charging : L.discharging}`;
}

export function gridLabel(kw) {
    if (kw === null || kw === undefined || !flowOn(kw))
        return L.grid;
    return kw > 0 ? L.fromGrid : L.toGrid;
}

/**
 * The top bar: `[{icon, text}]` for the chosen items. `icon` is a name from
 * icons/; an empty text means icon only.
 */
export function titleItems(s, status, {menuItems, useWatts}) {
    if (!s)
        return [{icon: 'bolt', text: status === 'notConfigured' ? '' : '—'}];
    const f = new PowerFormat(useWatts);
    const out = [];
    for (const item of menuItems) {
        switch (item) {
        case 'pv': {
            const night = s.sun ? !s.sun.isUp : false;
            out.push({icon: night && !flowOn(s.pv ?? 0) ? 'moon' : 'sun', text: f.value(s.pv)});
            break;
        }
        case 'pvTotal': {
            // Inverter PV + what the GEN port feeds in (microinverter / generator, not SmartLoad).
            const extra = s.genSource === 'micro' || s.genSource === 'generator' ? Math.max(s.gen ?? 0, 0) : 0;
            const total = s.pv === null && extra === 0 ? null : (s.pv ?? 0) + extra;
            out.push({icon: 'solar_panel', text: f.value(total)});
            break;
        }
        case 'load':
            out.push({icon: 'house', text: f.value(s.house)});
            break;
        case 'battery': {
            // ↓ charging (into the battery), ↑ discharging, nothing when idle (< 10 W).
            const bat = s.battery ?? 0;
            const arrow = !flowOn(bat) ? '' : bat > 0 ? '↓' : '↑';
            out.push({icon: 'battery', text: percent(s.soc) + arrow});
            break;
        }
        case 'batteryPower':
            // Shown + discharging, − charging.
            out.push({icon: 'battery', text: f.signed(s.battery === null ? null : -s.battery)});
            break;
        case 'grid':
            // + import, − export (as in the mobile app).
            out.push({icon: 'bolt', text: f.signed(s.grid)});
            break;
        case 'gen':
            if (s.genSource !== 'none')
                out.push({icon: genIcon(s.genSource), text: f.value(s.gen)});
            break;
        case 'car':
            if (s.hasCar)
                out.push({icon: 'car', text: f.value(s.car)});
            break;
        case 'temp':
            if (s.inverterTemp !== null)
                out.push({icon: 'inverter', text: degrees(s.inverterTemp)});
            break;
        }
    }
    return out.length === 0 ? [{icon: 'bolt', text: ''}] : out;
}

/** `Sunset in 4:10 · forecast ~14 kWh more`, or null without `sun.sun`. */
export function sunLine(s, formatTime, now = Date.now()) {
    const sun = s.sun;
    if (!sun)
        return null;
    const parts = [];
    if (sun.isUp) {
        const left = Math.max(0, Math.trunc((sun.nextSetting.getTime() - now) / 60000));
        parts.push(L.sunsetIn(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`));
    } else {
        parts.push(L.sunriseAt(formatTime(sun.nextRising)));
    }
    const f = s.forecastRemaining;
    if (f !== null && sun.isUp && f >= 0.05)
        parts.push(L.forecastLeft(f >= 10 ? f.toFixed(0) : f.toFixed(1)));
    return parts.join(' · ');
}

/**
 * Monochrome «phosphor» palette from the mobile app: every tone is the phosphor
 * RGB × t. `glow(a)` is the full ink at opacity a, for shadows.
 */
export function palette(phosphor) {
    const [r, g, bl] = {amber: [0xFF, 0xB2, 0x38], ice: [0xBF, 0xE6, 0xFF]}[phosphor] ?? [0x5C, 0xFF, 0x8A];
    const tone = (t, a = 1) => `rgba(${Math.round(r * t)}, ${Math.round(g * t)}, ${Math.round(bl * t)}, ${a})`;
    const hex = t => `#${[r, g, bl].map(c => Math.round(c * t).toString(16).padStart(2, '0')).join('')}`;
    return {
        ink: hex(1), ink2: hex(0.80), ink3: hex(0.38), ink4: hex(0.16), card: hex(0.06), bg: hex(0.025),
        tone, glow: a => tone(1, a),
    };
}
