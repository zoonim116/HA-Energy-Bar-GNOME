// Live energy data: sensors detected from `/api/states`, kept live over
// `subscribe_entities`; today's totals from recorder statistics every 5 minutes.

import GLib from 'gi://GLib';

import {HAClient} from './client.js';
import {
    SignLearner, allMeterIds, buildSnapshot, dayTotals, detectEntities, kilowatts,
    parseEnergyPrefs, resolveMeters, sumStatisticChanges, sumStrings,
} from './core.js';

const BACKOFF = [1, 2, 5, 10, 30];

/**
 * status: notConfigured | connecting | online | offline | unauthorized.
 * `config` gives the current settings:
 * `{connection(): Promise<{url, token, headers}|null>, overrides(), gridSign(), batterySign()}`.
 */
export class EnergyStore {
    constructor(config) {
        this._config = config;
        this.status = 'notConfigured';
        this.lastError = null;
        this.snapshot = null;
        this.totals = null;
        this.updatedAt = null;
        /** Sensors in use, role → entity id. */
        this.roles = {};
        this.learned = {gridImportPositive: true, batteryChargePositive: true};
        /** Called after every change. */
        this.onUpdate = null;

        this._gen = 0;
        this._client = null;
        this._signs = new SignLearner();
        this._prefs = null;
        this._known = new Set();
        this._attempt = 0;
        this._sources = new Set();
        this._totalsTimer = 0;
    }

    /** (Re)connects with the current settings. */
    restart() {
        this._stop();
        this._prefs = null;
        this._signs = new SignLearner();
        this._attempt = 0;
        const gen = this._gen;
        this._runLoop(gen).catch(e => console.error('HA Energy Bar:', e));
    }

    destroy() {
        this.onUpdate = null;
        this._stop();
    }

    _stop() {
        this._gen++;
        this._stopTotals();
        for (const id of this._sources)
            GLib.source_remove(id);
        this._sources.clear();
        this._client?.close();
        this._client = null;
    }

    async _runLoop(gen) {
        while (gen === this._gen) {
            const conn = await this._config.connection();
            if (gen !== this._gen)
                return;
            if (!conn) {
                this._set('notConfigured');
                return;
            }
            if (this.status !== 'online')
                this._set('connecting');
            const client = new HAClient(conn);
            this._client = client;
            try {
                const states = await client.fetchStates();
                if (gen !== this._gen)
                    return;
                this._known = new Set(Object.keys(states));
                this.roles = detectEntities(states, this._config.overrides());
                client.onEntities = () => {
                    if (this._client === client)
                        this._entitiesChanged(client.entities);
                };
                client.onAuthenticated = () => {
                    if (this._client === client)
                        this._authenticated();
                };
                const ids = [...new Set([...Object.values(this.roles), 'sun.sun'])].sort();
                await client.run(ids);
            } catch (e) {
                if (gen !== this._gen)
                    return;
                if (e.kind === 'unauthorized') {
                    this.lastError = e.message;
                    this._set('unauthorized');
                    return;
                }
                this.lastError = e.message;
            }
            this._stopTotals();
            if (gen !== this._gen)
                return;
            this._set('offline');
            await this._sleep(BACKOFF[Math.min(this._attempt, BACKOFF.length - 1)]);
            this._attempt++;
        }
    }

    _sleep(seconds) {
        return new Promise(resolve => {
            const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                this._sources.delete(id);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            this._sources.add(id);
        });
    }

    _set(status) {
        if (this.status === status)
            return;
        this.status = status;
        this.onUpdate?.();
    }

    _authenticated() {
        this._attempt = 0;
        this.lastError = null;
        this._set('online');
        this._stopTotals();
        this._loadTotals();
        this._totalsTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 300, () => {
            this._loadTotals();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTotals() {
        if (this._totalsTimer) {
            GLib.source_remove(this._totalsTimer);
            this._totalsTimer = 0;
        }
    }

    _entitiesChanged(e) {
        const kw = r => (this.roles[r] ? kilowatts(e[this.roles[r]]) : null);
        this._signs.observe({
            pv: kw('pv') ?? sumStrings(kw('pv1'), kw('pv2')),
            load: kw('load'), grid: kw('grid'), battery: kw('batteryPower'),
        });
        const resolve = (mode, learned) => (mode === 'plus' ? true : mode === 'minus' ? false : learned);
        const grid = resolve(this._config.gridSign(), this._signs.gridImportPositive(true));
        const battery = resolve(this._config.batterySign(), this._signs.batteryChargePositive(true));
        this.learned = {gridImportPositive: grid, batteryChargePositive: battery};
        this.snapshot = buildSnapshot(e, this.roles, {batteryChargePositive: battery, gridImportPositive: grid});
        this.updatedAt = new Date();
        this.onUpdate?.();
    }

    /** Today's kWh: change of each meter since local midnight. */
    async _loadTotals() {
        const client = this._client;
        if (!client)
            return;
        try {
            if (!this._prefs) {
                try {
                    this._prefs = parseEnergyPrefs(await client.call({type: 'energy/get_prefs'}));
                } catch (e) {
                    if (e.kind !== 'command')
                        throw e;
                    this._prefs = parseEnergyPrefs(null); // Energy dashboard not set up
                }
            }
            const manual = new Set(Object.keys(this._config.overrides()));
            const meters = resolveMeters(this._prefs, this.roles, manual, id => this._known.has(id));
            const ids = allMeterIds(meters);
            if (ids.length === 0)
                return;
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const result = await client.call({
                type: 'recorder/statistics_during_period',
                start_time: start.toISOString(),
                end_time: now.toISOString(),
                statistic_ids: ids,
                period: '5minute',
                types: ['change'],
                units: {energy: 'kWh'},
            });
            if (client !== this._client)
                return;
            const sums = sumStatisticChanges(result);
            this.totals = dayTotals(meters, id => sums[id] ?? null);
            this.onUpdate?.();
        } catch (e) {
            if (client === this._client)
                console.warn(`HA Energy Bar totals: ${e.message}`);
        }
    }
}
