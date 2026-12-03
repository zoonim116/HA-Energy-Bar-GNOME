// HA Energy Bar for GNOME Shell: live values in the top bar, the dashboard in
// its popup menu.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {makeConnection} from './lib/client.js';
import {flowOn, inverterThroughput} from './lib/core.js';
import {
    PowerFormat, batteryLabel, degrees, genIcon, genLabel, gridLabel, kwh, palette, percent,
    sunLine, titleItems,
} from './lib/format.js';
import {L, setLanguage} from './lib/l10n.js';
import {getSecret} from './lib/secrets.js';
import {EnergyStore} from './lib/store.js';

const FONT = '"JetBrains Mono", monospace';

let vertical = null;

/** St.BoxLayout got `orientation` in GNOME 48 and deprecated `vertical`. */
function vbox(params = {}) {
    if (!vertical) {
        let hasOrientation = false;
        try {
            hasOrientation = !!GObject.Object.find_property.call(St.BoxLayout, 'orientation');
        } catch {}
        vertical = hasOrientation ? {orientation: Clutter.Orientation.VERTICAL} : {vertical: true};
    }
    return new St.BoxLayout({...params, ...vertical});
}

const hbox = (spacing, params = {}) => new St.BoxLayout({style: `spacing: ${spacing}px;`, ...params});

function parseJSON(text, fallback) {
    try {
        return JSON.parse(text);
    } catch {
        return fallback;
    }
}

/** Line icons (icons/*.svg, `currentColor`) recoloured into Gio.BytesIcons. */
class Icons {
    constructor(dir) {
        this._dir = dir;
        this._svg = new Map();
        this._icons = new Map();
    }

    get(name, color) {
        const key = `${name}|${color}`;
        let icon = this._icons.get(key);
        if (icon)
            return icon;
        if (!this._svg.has(name)) {
            try {
                const [, bytes] = GLib.file_get_contents(`${this._dir}/${name}.svg`);
                this._svg.set(name, new TextDecoder().decode(bytes));
            } catch {
                this._svg.set(name, null);
            }
        }
        const svg = this._svg.get(name);
        if (!svg)
            return null;
        icon = Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(svg.replaceAll('currentColor', color))));
        this._icons.set(key, icon);
        return icon;
    }
}

const Indicator = GObject.registerClass(
class HAEnergyIndicator extends PanelMenu.Button {
    _init(ext, settings, store) {
        super._init(0.5, 'HA Energy Bar', false);
        this._ext = ext;
        this._settings = settings;
        this._store = store;
        this._icons = new Icons(`${ext.path}/icons`);
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._panelColor = '#ffffff';

        this._box = new St.BoxLayout({style_class: 'hae-panel'});
        this.add_child(this._box);
        this._box.connect('style-changed', () => this._panelStyleChanged());

        this._content = vbox({style_class: 'hae-popup'});
        this.menu.box.add_child(this._content);
        this.menu.connect('open-state-changed', (_m, open) => {
            if (open)
                this._renderPopup();
        });

        this._settings.connectObject('changed', (_s, key) => {
            if (key !== 'runtime-state' && key !== 'overrides')
                this.update();
        }, this);
        this.update();
    }

    update() {
        this._renderPanel();
        if (this.menu.isOpen)
            this._renderPopup();
    }

    // MARK: top bar

    /** Icons follow the panel's text colour (light or dark top bar). */
    _panelStyleChanged() {
        let hex;
        try {
            const c = this._box.get_theme_node().get_foreground_color();
            hex = `#${[c.red, c.green, c.blue].map(v => v.toString(16).padStart(2, '0')).join('')}`;
        } catch {
            return;
        }
        if (hex !== this._panelColor) {
            this._panelColor = hex;
            this._renderPanel();
        }
    }

    _renderPanel() {
        const s = this._settings;
        const items = titleItems(this._store.snapshot, this._store.status, {
            menuItems: s.get_strv('menu-items'),
            useWatts: s.get_boolean('use-watts'),
        });
        const showIcons = s.get_boolean('show-icons');
        this._box.destroy_all_children();
        for (const item of items) {
            const cell = new St.BoxLayout({style_class: 'hae-panel-item'});
            if (showIcons || !item.text) {
                const gicon = this._icons.get(item.icon, this._panelColor);
                if (gicon)
                    cell.add_child(new St.Icon({gicon, icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
            }
            if (item.text) {
                cell.add_child(new St.Label({
                    text: item.text, style_class: 'hae-panel-label', y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            this._box.add_child(cell);
        }
        // Dimmed while not connected.
        this._box.opacity = this._store.status === 'online' ? 255 : 115;
    }

    // MARK: popup

    _renderPopup() {
        const p = palette(this._settings.get_string('phosphor'));
        this._p = p;
        this._f = new PowerFormat(this._settings.get_boolean('use-watts'));
        this.menu.box.set_style(
            `background-color: ${p.bg}; border: 1px solid ${p.ink4}; border-radius: 16px; padding: 16px;`);

        const c = this._content;
        c.destroy_all_children();
        c.add_child(this._header());

        const store = this._store;
        if (store.status === 'notConfigured') {
            c.add_child(this._message(L.notConfigured, true));
        } else if (store.status === 'unauthorized' && !store.snapshot) {
            c.add_child(this._message(store.lastError ?? L.unauthorized, true));
        } else if (store.snapshot) {
            c.add_child(this._flowCard(store.snapshot));
            const line = sunLine(store.snapshot, d => this._formatTime(d));
            if (line) {
                const card = this._card();
                card.add_child(this._text(line, 11, p.ink2));
                c.add_child(card);
            }
            c.add_child(this._totalsCard());
        } else {
            c.add_child(this._message(store.lastError ?? `${L.connecting}…`, false));
        }
        c.add_child(this._footer());
    }

    _header() {
        const p = this._p;
        const store = this._store;
        const online = store.status === 'online';
        const box = hbox(8);

        const left = vbox({x_expand: true, style: 'spacing: 4px;'});
        left.add_child(this._text(L.home, 20, p.ink, 'bold', `text-shadow: 0 0 6px ${p.glow(0.45)};`));
        const status = hbox(6);
        status.add_child(new St.Widget({
            width: 7, height: 7, y_align: Clutter.ActorAlign.CENTER,
            style: `background-color: ${online ? p.ink : p.ink3}; border-radius: 4px;` +
                (online ? ` box-shadow: 0 0 3px ${p.glow(0.6)};` : ''),
        }));
        status.add_child(this._text(this._statusLine(), 11, p.ink2));
        left.add_child(status);
        box.add_child(left);

        box.add_child(this._iconButton('view-refresh-symbolic', () => this._store.restart()));
        box.add_child(this._iconButton('emblem-system-symbolic', () => this._openSettings()));
        return box;
    }

    _statusLine() {
        const st = this._store.status;
        const state = st === 'online' ? L.online
            : st === 'connecting' ? L.connecting
                : st === 'unauthorized' ? L.unauthorized : L.offline;
        const at = this._store.updatedAt;
        return at ? `${state} · ${this._formatTime(at)}` : state;
    }

    _footer() {
        const p = this._p;
        const box = hbox(8);
        const settings = new St.Button({
            label: L.settings, can_focus: true,
            style: `font-family: ${FONT}; font-size: 11px; color: ${p.ink2};`,
        });
        settings.connect('clicked', () => this._openSettings());
        box.add_child(settings);
        return box;
    }

    _flowCard(s) {
        const p = this._p;
        const f = this._f;
        const card = this._card();
        const grid = vbox({style: 'spacing: 10px;'});

        const strings = s.pv1 === null && s.pv2 === null ? null
            : `PV1 ${f.value(s.pv1)} · PV2 ${f.value(s.pv2)}`;
        grid.add_child(this._row(
            this._tile({icon: 'solar_panel', value: f.value(s.pv), label: L.sun, unit: f.unit, sub: strings,
                on: flowOn(s.pv ?? 0)}),
            this._tile({icon: 'house', value: f.value(s.house), label: L.house, unit: f.unit, on: true})));
        grid.add_child(this._row(
            this._tile({value: percent(s.soc), label: batteryLabel(s.battery),
                // + discharging, − charging
                sub: `${f.signed(s.battery === null ? null : -s.battery)} ${f.unit}`,
                on: flowOn(s.battery ?? 0), level: s.soc}),
            this._tile({icon: 'grid_pylon', value: f.value(s.grid), label: gridLabel(s.grid), unit: f.unit,
                on: flowOn(s.grid ?? 0)})));
        if (s.genSource !== 'none' || s.hasCar) {
            grid.add_child(this._row(
                s.genSource !== 'none'
                    ? this._tile({icon: genIcon(s.genSource), value: f.value(s.gen), label: genLabel(s.genSource),
                        unit: f.unit, on: flowOn(s.gen ?? 0)})
                    : new St.Widget({x_expand: true}),
                s.hasCar
                    ? this._tile({icon: 'car', value: f.value(s.car), label: L.ev, unit: f.unit,
                        on: flowOn(s.car ?? 0)})
                    : new St.Widget({x_expand: true})));
        }

        const inverter = hbox(8);
        const icon = this._icon('inverter', p.ink2, 18);
        if (icon)
            inverter.add_child(icon);
        const label = this._text(`${L.inverter} · ${f.value(inverterThroughput(s))} ${f.unit}`, 11, p.ink2);
        label.x_expand = true;
        label.y_align = Clutter.ActorAlign.CENTER;
        inverter.add_child(label);
        if (s.inverterTemp !== null)
            inverter.add_child(this._text(degrees(s.inverterTemp), 11, p.ink2));
        grid.add_child(inverter);

        card.add_child(grid);
        return card;
    }

    _row(a, b) {
        const row = hbox(10, {x_expand: true});
        row.layout_manager.homogeneous = true;
        row.add_child(a);
        row.add_child(b);
        return row;
    }

    _tile({icon = null, value, label, unit = null, sub = null, on, level = null}) {
        const p = this._p;
        const ink = on ? p.ink : p.ink3;
        const tile = vbox({
            x_expand: true,
            style: `spacing: 4px; padding: 10px; border-radius: 12px; border: 1px solid ${p.ink4};` +
                ` background-color: ${p.tone(0.025, 0.6)};`,
        });

        const glyph = level !== null ? this._batteryGlyph(level / 100, ink) : this._icon(icon, ink, 24);
        if (glyph)
            tile.add_child(glyph);

        // Unit right after the digits, smaller, on the same baseline.
        const glow = on ? ` text-shadow: 0 0 5px ${p.glow(0.4)};` : '';
        const valueRow = hbox(4);
        valueRow.add_child(this._text(value, 22, on ? p.ink : p.ink2, 'bold', glow));
        if (unit && value !== '—') {
            const u = this._text(unit, 12, p.ink2, '500');
            u.y_align = Clutter.ActorAlign.END;
            u.style += ' padding-bottom: 3px;';
            valueRow.add_child(u);
        }
        tile.add_child(valueRow);
        tile.add_child(this._text(label, 10, p.ink2));
        if (sub)
            tile.add_child(this._text(sub, 10, p.ink2));
        return tile;
    }

    /** Battery outline with its fill at the state of charge. */
    _batteryGlyph(level, color) {
        const box = vbox({style: 'spacing: 1px;', height: 24, x_align: Clutter.ActorAlign.START});
        box.add_child(new St.Widget({
            width: 6, height: 2, x_align: Clutter.ActorAlign.CENTER,
            style: `background-color: ${color}; border-radius: 1px;`,
        }));
        const body = new St.Bin({
            width: 13, height: 21,
            style: `border: 2px solid ${color}; border-radius: 3px; padding: 2px;`,
        });
        body.set_child(new St.Widget({
            height: Math.round(Math.max(0, Math.min(1, level)) * 13),
            x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.END,
            style: `background-color: ${color}; border-radius: 1px;`,
        }));
        box.add_child(body);
        return box;
    }

    _totalsCard() {
        const p = this._p;
        const t = this._store.totals;
        const card = this._card();
        const box = vbox({style: 'spacing: 8px;'});
        box.add_child(this._text(L.today, 10, p.ink2, '500', 'letter-spacing: 1px;'));
        const row = hbox(6, {x_expand: true});
        row.layout_manager.homogeneous = true;
        for (const [label, v] of [[L.generation, t?.generation], [L.consumption, t?.consumption],
            [L.imported, t?.imported], [L.exported, t?.exported]]) {
            const col = vbox({x_expand: true, style: 'spacing: 3px;'});
            col.add_child(this._text(label, 10, p.ink2));
            col.add_child(this._text(kwh(v ?? null), 16, p.ink, 'bold'));
            row.add_child(col);
        }
        box.add_child(row);
        box.add_child(this._text(L.kwhNote, 9, p.ink3));
        card.add_child(box);
        return card;
    }

    _message(text, withButton) {
        const p = this._p;
        const card = this._card();
        const box = vbox({style: 'spacing: 10px;'});
        const label = this._text(text, 12, p.ink2);
        label.clutter_text.line_wrap = true;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        box.add_child(label);
        if (withButton) {
            const button = new St.Button({
                label: L.openSettings, can_focus: true, x_align: Clutter.ActorAlign.START,
                style: `font-family: ${FONT}; font-size: 12px; font-weight: bold; color: ${p.bg};` +
                    ` background-color: ${p.ink}; border-radius: 10px; padding: 7px 12px;`,
            });
            button.connect('clicked', () => this._openSettings());
            box.add_child(button);
        }
        card.add_child(box);
        return card;
    }

    // MARK: pieces

    _card() {
        const p = this._p;
        return vbox({
            x_expand: true,
            style: `padding: 12px; border-radius: 16px; background-color: ${p.card};` +
                ` border: 1px solid ${p.tone(0.38, 0.7)};`,
        });
    }

    _text(text, size, color, weight = 'normal', extra = '') {
        return new St.Label({
            text,
            style: `font-family: ${FONT}; font-size: ${size}px; color: ${color}; font-weight: ${weight}; ${extra}`,
        });
    }

    _icon(name, color, size) {
        const gicon = this._icons.get(name, color);
        return gicon ? new St.Icon({gicon, icon_size: size, x_align: Clutter.ActorAlign.START}) : null;
    }

    _iconButton(iconName, action) {
        const p = this._p;
        const button = new St.Button({
            can_focus: true, y_align: Clutter.ActorAlign.START,
            style: `width: 30px; height: 30px; border-radius: 15px; border: 1px solid ${p.ink3};`,
            child: new St.Icon({icon_name: iconName, icon_size: 14, style: `color: ${p.ink};`}),
        });
        button.connect('clicked', action);
        return button;
    }

    _openSettings() {
        this.menu.close();
        this._ext.openPreferences();
    }

    /** Clock time in the user's 12/24-hour format. */
    _formatTime(date) {
        const fmt = this._interface.get_string('clock-format') === '12h' ? '%l:%M %p' : '%H:%M';
        const dt = GLib.DateTime.new_from_unix_local(Math.floor(date.getTime() / 1000));
        return (dt?.format(fmt) ?? '').trim();
    }
});

export default class HAEnergyBarExtension extends Extension {
    enable() {
        setLanguage(GLib.get_language_names()[0]);
        this._settings = this.getSettings();
        const s = this._settings;

        this._store = new EnergyStore({
            connection: async () => makeConnection(
                s.get_string('base-url'),
                await getSecret(s, 'token'),
                s.get_string('cf-client-id'),
                await getSecret(s, 'cfClientSecret')),
            overrides: () => parseJSON(s.get_string('overrides'), {}),
            gridSign: () => s.get_string('grid-sign'),
            batterySign: () => s.get_string('battery-sign'),
        });
        this._indicator = new Indicator(this, s, this._store);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

        this._published = null;
        this._store.onUpdate = () => {
            this._indicator.update();
            this._publishState();
        };

        // Preferences bumps this after Save & Connect. Signs apply on the next update.
        this._settingsIds = [
            s.connect('changed::reconnect-request', () => this._store.restart()),
        ];

        // Reconnect after resume from suspend.
        this._sleepId = Gio.DBus.system.signal_subscribe(
            'org.freedesktop.login1', 'org.freedesktop.login1.Manager', 'PrepareForSleep',
            '/org/freedesktop/login1', null, Gio.DBusSignalFlags.NONE,
            (_c, _sender, _path, _iface, _signal, params) => {
                const [goingToSleep] = params.deepUnpack();
                if (!goingToSleep)
                    this._store.restart();
            });

        // And as soon as the network is back.
        this._network = Gio.NetworkMonitor.get_default();
        this._networkId = this._network.connect('network-changed', (_m, available) => {
            if (available && this._store.status === 'offline')
                this._store.restart();
        });

        this._store.restart();
    }

    disable() {
        Gio.DBus.system.signal_unsubscribe(this._sleepId);
        this._network.disconnect(this._networkId);
        this._settingsIds.forEach(id => this._settings.disconnect(id));
        this._store.destroy();
        this._indicator.destroy();
        this._store = null;
        this._indicator = null;
        this._settings = null;
        this._network = null;
    }

    /** Status, detected sensors and learned signs for Preferences. */
    _publishState() {
        const st = this._store;
        const state = JSON.stringify({status: st.status, error: st.lastError, roles: st.roles, learned: st.learned});
        if (state !== this._published) {
            this._published = state;
            this._settings.set_string('runtime-state', state);
        }
    }
}
