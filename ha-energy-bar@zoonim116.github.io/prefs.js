// Preferences: connection, top bar, signs and sensor overrides.

import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {ROLES} from './lib/core.js';
import {MENU_ITEMS, PHOSPHORS, SIGN_MODES} from './lib/format.js';
import {L, setLanguage} from './lib/l10n.js';
import {getSecret, setSecret} from './lib/secrets.js';

function parseJSON(text, fallback) {
    try {
        return JSON.parse(text);
    } catch {
        return fallback;
    }
}

function comboRow(title, labels, selected, onChange) {
    const row = new Adw.ComboRow({title, model: Gtk.StringList.new(labels), selected});
    row.connect('notify::selected', () => onChange(row.selected));
    return row;
}

export default class HAEnergyBarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        setLanguage(GLib.get_language_names()[0]);
        const settings = this.getSettings();
        window._settings = settings;
        window.set_default_size(600, 760);

        const sensorRows = {};
        const apply = () => this._apply(settings, rows, sensorRows);
        const rows = {};

        window.add(this._connectionPage(settings, rows, apply));
        window.add(this._panelPage(settings));
        window.add(this._sensorsPage(settings, sensorRows, apply));

        const refresh = () => this._showState(settings, rows, sensorRows);
        const id = settings.connect('changed::runtime-state', refresh);
        window.connect('close-request', () => {
            settings.disconnect(id);
            return false;
        });
        refresh();
    }

    _connectionPage(settings, rows, apply) {
        const page = new Adw.PreferencesPage({title: L.connection, icon_name: 'network-server-symbolic'});

        const group = new Adw.PreferencesGroup({title: L.connection, description: L.tokenHint});
        rows.url = new Adw.EntryRow({title: L.serverURL, text: settings.get_string('base-url')});
        rows.token = new Adw.PasswordEntryRow({title: L.token});
        group.add(rows.url);
        group.add(rows.token);

        const cf = new Adw.ExpanderRow({title: L.cloudflare});
        rows.cfId = new Adw.EntryRow({title: 'CF-Access-Client-Id', text: settings.get_string('cf-client-id')});
        rows.cfSecret = new Adw.PasswordEntryRow({title: 'CF-Access-Client-Secret'});
        cf.add_row(rows.cfId);
        cf.add_row(rows.cfSecret);
        group.add(cf);

        rows.status = new Adw.ActionRow({title: L.status});
        const save = new Gtk.Button({label: L.saveConnect, valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        save.connect('clicked', apply);
        rows.status.add_suffix(save);
        group.add(rows.status);
        page.add(group);

        getSecret(settings, 'token').then(v => {
            rows.token.text = v;
        }).catch(logError);
        getSecret(settings, 'cfClientSecret').then(v => {
            rows.cfSecret.text = v;
            cf.expanded = !!v;
        }).catch(logError);

        const signs = new Adw.PreferencesGroup({title: L.signs});
        rows.gridSign = comboRow(L.gridSign, [L.auto, L.importWord, L.exportWord],
            Math.max(0, SIGN_MODES.indexOf(settings.get_string('grid-sign'))),
            i => settings.set_string('grid-sign', SIGN_MODES[i]));
        rows.batterySign = comboRow(L.batterySign, [L.auto, L.chargeWord, L.dischargeWord],
            Math.max(0, SIGN_MODES.indexOf(settings.get_string('battery-sign'))),
            i => settings.set_string('battery-sign', SIGN_MODES[i]));
        signs.add(rows.gridSign);
        signs.add(rows.batterySign);
        page.add(signs);
        return page;
    }

    _panelPage(settings) {
        const page = new Adw.PreferencesPage({title: L.panel, icon_name: 'preferences-desktop-display-symbolic'});

        const items = new Adw.PreferencesGroup({title: L.panel});
        for (const item of MENU_ITEMS) {
            const row = new Adw.SwitchRow({title: L.item(item), active: settings.get_strv('menu-items').includes(item)});
            row.connect('notify::active', () => {
                const set = new Set(settings.get_strv('menu-items'));
                if (row.active)
                    set.add(item);
                else
                    set.delete(item);
                settings.set_strv('menu-items', MENU_ITEMS.filter(i => set.has(i)));
            });
            items.add(row);
        }
        const icons = new Adw.SwitchRow({title: L.showIcons, active: settings.get_boolean('show-icons')});
        icons.connect('notify::active', () => settings.set_boolean('show-icons', icons.active));
        items.add(icons);
        page.add(items);

        const look = new Adw.PreferencesGroup();
        look.add(comboRow(L.units, [L.kW, L.W], settings.get_boolean('use-watts') ? 1 : 0,
            i => settings.set_boolean('use-watts', i === 1)));
        look.add(comboRow(L.color, PHOSPHORS.map(p => L.phosphor(p)),
            Math.max(0, PHOSPHORS.indexOf(settings.get_string('phosphor'))),
            i => settings.set_string('phosphor', PHOSPHORS[i])));
        page.add(look);
        return page;
    }

    _sensorsPage(settings, sensorRows, apply) {
        const page = new Adw.PreferencesPage({title: L.sensors, icon_name: 'find-location-symbolic'});
        const group = new Adw.PreferencesGroup({title: L.sensors, description: L.sensorsHint});
        const overrides = parseJSON(settings.get_string('overrides'), {});
        for (const role of ROLES) {
            const row = new Adw.EntryRow({title: role, text: overrides[role] ?? ''});
            sensorRows[role] = row;
            group.add(row);
        }
        page.add(group);

        const actions = new Adw.PreferencesGroup();
        const save = new Gtk.Button({label: L.saveConnect, halign: Gtk.Align.END, css_classes: ['suggested-action']});
        save.connect('clicked', apply);
        actions.add(save);
        page.add(actions);
        return page;
    }

    /** Status line, learned signs and detected sensors from the running extension. */
    _showState(settings, rows, sensorRows) {
        const state = parseJSON(settings.get_string('runtime-state'), {});
        const status = {
            online: L.online,
            connecting: `${L.connecting}…`,
            unauthorized: L.unauthorized,
            offline: L.offline + (state.error ? ` — ${state.error}` : ''),
        }[state.status] ?? '';
        rows.status.subtitle = GLib.markup_escape_text(status, -1);

        const learned = state.learned ?? {};
        if (learned.gridImportPositive !== undefined)
            rows.gridSign.subtitle = `${L.auto}: ${learned.gridImportPositive ? L.importWord : L.exportWord}`;
        if (learned.batteryChargePositive !== undefined)
            rows.batterySign.subtitle = `${L.auto}: ${learned.batteryChargePositive ? L.chargeWord : L.dischargeWord}`;

        const roles = state.roles ?? {};
        for (const [role, row] of Object.entries(sensorRows))
            row.title = `${role} · ${roles[role] ?? '—'}`;
    }

    async _apply(settings, rows, sensorRows) {
        settings.set_string('base-url', rows.url.text.trim());
        settings.set_string('cf-client-id', rows.cfId.text.trim());
        const overrides = {};
        for (const [role, row] of Object.entries(sensorRows)) {
            const v = row.text.trim();
            if (v)
                overrides[role] = v;
        }
        settings.set_string('overrides', JSON.stringify(overrides));
        try {
            await setSecret(settings, 'token', rows.token.text.trim());
            await setSecret(settings, 'cfClientSecret', rows.cfSecret.text.trim());
        } catch (e) {
            logError(e);
        }
        settings.set_uint('reconnect-request', settings.get_uint('reconnect-request') + 1);
    }
}
