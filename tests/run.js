// Tests for the pure logic (lib/core.js, lib/format.js): `node tests/run.js`.
// Ported from the macOS app's CoreTests.swift.

import assert from 'node:assert/strict';

import {
    SignLearner, applyEntityEvent, buildSnapshot, dayTotals, detectEntities, devicePrefix, emptyMeters,
    entity, kilowatts, parseEnergyPrefs, resolveMeters, sumStatisticChanges,
} from '../ha-energy-bar@zoonim116.github.io/lib/core.js';
import {PowerFormat, kwh, sunLine, titleItems} from '../ha-energy-bar@zoonim116.github.io/lib/format.js';
import {setLanguage} from '../ha-energy-bar@zoonim116.github.io/lib/l10n.js';

const tests = [];
const test = (name, fn) => tests.push({name, fn});
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≉ ${b}`);
const power = (name, w, unit = 'W') =>
    entity(w, {unit_of_measurement: unit, device_class: 'power', friendly_name: name});

test('detects Solarman names and a microinverter', () => {
    const states = {
        'sensor.inverter_pv_power': power('Inverter PV Power', '6420'),
        'sensor.inverter_pv1_power': power('Inverter PV1 Power', '3310'),
        'sensor.inverter_pv2_power': power('Inverter PV2 Power', '3110'),
        'sensor.inverter_load_power': power('Inverter Load Power', '3080'),
        'sensor.inverter_grid_power': power('Inverter Grid Power', '340'),
        'sensor.inverter_battery_power': power('Inverter Battery Power', '1200'),
        'sensor.inverter_battery_soc': entity('78', {unit_of_measurement: '%', device_class: 'battery'}),
        'sensor.phone_battery_level': entity('55', {unit_of_measurement: '%', device_class: 'battery'}),
        'sensor.hoymiles_ac_power': power('Hoymiles AC Power', '800'),
        'select.inverter_gen_port_mode': entity('Micro INV Input',
            {options: ['Generator Input', 'SmartLoad Output', 'Micro INV Input']}),
    };
    const r = detectEntities(states);
    assert.equal(r.pv, 'sensor.inverter_pv_power');
    assert.equal(r.pv1, 'sensor.inverter_pv1_power');
    assert.equal(r.load, 'sensor.inverter_load_power');
    assert.equal(r.batterySoc, 'sensor.inverter_battery_soc');
    assert.equal(r.microPower, 'sensor.hoymiles_ac_power');
    assert.equal(r.genPortMode, 'select.inverter_gen_port_mode');

    const s = buildSnapshot(states, r, {batteryChargePositive: true, gridImportPositive: true});
    close(s.pv, 6.42);
    assert.equal(s.genSource, 'micro');
    close(s.gen, 0.8);
    assert.equal(s.soc, 78);
    assert.equal(s.hasCar, false);
});

test('an override wins when it exists', () => {
    const states = {'sensor.a_pv_power': power('A PV Power', '1'), 'sensor.my_sun': power('x', '2')};
    assert.equal(detectEntities(states, {pv: 'sensor.my_sun'}).pv, 'sensor.my_sun');
    assert.equal(detectEntities(states, {pv: 'sensor.gone'}).pv, 'sensor.a_pv_power');
});

test('compressed subscribe_entities events', () => {
    const e = {};
    applyEntityEvent(e, {a: {'sensor.x': {s: '100', a: {unit_of_measurement: 'W', foo: 1}}}});
    applyEntityEvent(e, {c: {'sensor.x': {'+': {s: '250'}, '-': {a: ['foo']}}}});
    assert.equal(e['sensor.x'].state, '250');
    assert.equal(e['sensor.x'].attributes.foo, undefined);
    assert.equal(kilowatts(e['sensor.x']), 0.25);
    applyEntityEvent(e, {r: ['sensor.x']});
    assert.equal(e['sensor.x'], undefined);
});

test('unavailable states have no number', () => {
    assert.equal(kilowatts(entity('unavailable', {unit_of_measurement: 'W'})), null);
    assert.equal(kilowatts(entity('1.5', {unit_of_measurement: 'kW'})), 1.5);
});

test('the sign learner flips the grid', () => {
    const l = new SignLearner();
    // Real: pv 2, load 3, import 1 reported as −1 (inverter uses + = export).
    for (let i = 0; i < 5; i++)
        l.observe({pv: 2, load: 3, grid: -1, battery: 0});
    assert.equal(l.gridImportPositive(true), false);
});

test('totals fall back to home consumption', () => {
    const m = {...emptyMeters(), pv: ['a', 'b'], imports: ['i'], exports: ['x']};
    const values = {a: 10, b: 2, i: 3, x: 5};
    const t = dayTotals(m, id => values[id] ?? null);
    assert.equal(t.generation, 12);
    assert.equal(t.consumption, 10);
});

test('energy dashboard prefs', () => {
    const p = parseEnergyPrefs({energy_sources: [
        {type: 'solar', stat_energy_from: 'sensor.pv_today'},
        {type: 'grid', flow_from: [{stat_energy_from: 'sensor.imp'}], flow_to: [{stat_energy_to: 'sensor.exp'}]},
    ]});
    assert.deepEqual(p.solar, ['sensor.pv_today']);
    assert.deepEqual(p.gridImport, ['sensor.imp']);
    assert.deepEqual(p.gridExport, ['sensor.exp']);

    const m = resolveMeters(p, {pvEnergy: 'sensor.mine', importEnergy: 'sensor.i2'}, new Set(['pvEnergy']),
        id => id !== 'sensor.gone');
    assert.deepEqual(m.pv, ['sensor.mine']);
    assert.deepEqual(m.imports, ['sensor.imp']);
});

test('statistics changes are summed', () => {
    const sums = sumStatisticChanges({'sensor.a': [{change: 1.5}, {change: 2}], 'sensor.b': []});
    assert.deepEqual(sums, {'sensor.a': 3.5});
});

test('device prefix', () => {
    assert.equal(devicePrefix(['sensor.living_room_deye_pv_power', 'sensor.living_room_deye_load_power']),
        'living_room_deye_');
    assert.equal(devicePrefix(['sensor.deye_pv_power']), 'deye_');
    assert.equal(devicePrefix(['sensor.a_pv', 'sensor.b_load']), null);
});

test('formats', () => {
    setLanguage('en');
    const kw = new PowerFormat(false);
    const w = new PowerFormat(true);
    assert.equal(kw.value(6.4199), '6.42');
    assert.equal(w.value(-0.34), '340');
    assert.equal(kw.signed(-0.34), '−0.34');
    assert.equal(kw.signed(-0.004), '0.00');
    assert.equal(kwh(31.24), '31.2');
    assert.equal(kwh(123.4), '123');
    assert.equal(kwh(null), '—');
});

test('top bar items', () => {
    setLanguage('en');
    const s = buildSnapshot({
        'sensor.p': power('PV Power', '0'),
        'sensor.b': power('Battery Power', '-900'),
        'sensor.soc': entity('41.4', {unit_of_measurement: '%', device_class: 'battery'}),
        'sun.sun': entity('below_horizon',
            {next_rising: '2026-12-03T07:20:00+00:00', next_setting: '2026-12-03T15:00:00+00:00'}),
    }, {pv: 'sensor.p', batteryPower: 'sensor.b', batterySoc: 'sensor.soc'},
    {batteryChargePositive: true, gridImportPositive: true});
    const items = titleItems(s, 'online', {menuItems: ['pv', 'battery', 'grid', 'car'], useWatts: false});
    assert.deepEqual(items, [
        {icon: 'moon', text: '0.00'},
        {icon: 'battery', text: '41%↑'},
        {icon: 'bolt', text: '—'},
    ]);
    assert.deepEqual(titleItems(null, 'notConfigured', {menuItems: [], useWatts: false}), [{icon: 'bolt', text: ''}]);
    assert.equal(sunLine(s, () => '07:20'), 'Sunrise at 07:20');
});

test('sunset countdown and forecast', () => {
    setLanguage('ru');
    const now = Date.parse('2026-12-02T12:00:00Z');
    const s = {sun: {isUp: true, nextRising: new Date(now + 3600e3 * 19), nextSetting: new Date(now + 125 * 60e3)},
        forecastRemaining: 3.25};
    assert.equal(sunLine(s, () => '', now), 'До заката 2:05 · прогноз ещё ~3.3 кВт·ч');
});

let failed = 0;
for (const {name, fn} of tests) {
    try {
        fn();
        console.log(`ok   ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL ${name}\n     ${e.message}`);
    }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
