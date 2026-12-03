# HA Energy Bar for GNOME

GNOME Shell extension for Home Assistant: live solar, microinverter, battery,
grid and home load in the top bar, with today's energy totals in its menu.

This is the GNOME version of the macOS app
[HA Energy Bar](https://github.com/zoonim116/HA-Energy-Bar). It uses the same sensor
detection, data rules and phosphor look.

## Features

- **Top bar**: choose any of solar, solar + microinverter, home load, battery %
  (↓ charging / ↑ discharging), battery power, grid (positive = import, `−` = export),
  microinverter / GEN port, EV charger and inverter temperature. The values are dimmed
  while disconnected.
- **Menu**: all live values with PV1 / PV2 strings, battery state and power, grid
  direction, GEN-port device (microinverter, generator or SmartLoad), inverter throughput
  and temperature, time to sunset or sunrise, the solar forecast for the rest of the day,
  and today's totals (generation, consumption, import, export, in kWh).
- **Live updates** over the Home Assistant WebSocket API (`subscribe_entities`). It
  reconnects on its own, after suspend and when the network comes back.
- **Sensor auto-detection** for Deye / Solarman / Modbus-style names. Any sensor can be
  set by hand. Battery and grid sign conventions are learned from the energy balance or
  set by hand.
- **Today's totals** come from recorder statistics. Meters set up in HA's Energy
  dashboard take priority.
- Phosphor colours (green / amber / ice), kW or W, interface in English, Ukrainian and
  Russian (follows the system language).
- Cloudflare Access service-token support.
- The token and the Cloudflare secret are stored in the login keyring (libsecret).

## Install

Requires **GNOME Shell 45 or later**.

1. Download `ha-energy-bar@zoonim116.github.io.shell-extension.zip` from
   [Releases](../../releases/latest) and install it:

   ```sh
   gnome-extensions install --force ha-energy-bar@zoonim116.github.io.shell-extension.zip
   ```

2. Log out and back in (on Wayland, GNOME Shell only loads new extensions at login).
3. Enable it: `gnome-extensions enable ha-energy-bar@zoonim116.github.io` (or use the
   Extensions app).
4. Open its settings (gear button in the menu) and enter your Home Assistant URL
   (e.g. `http://homeassistant.local:8123`) and a
   [long-lived access token](https://developers.home-assistant.io/docs/auth_api/#long-lived-access-token),
   then press **Save & Connect**.

Optional:

- The menu uses **JetBrains Mono** when it is installed (`fonts-jetbrains-mono` on
  Debian/Ubuntu, `jetbrains-mono-fonts` on Fedora) and falls back to the system monospace
  font when it is not.
- The keyring needs the libsecret typelib (`gir1.2-secret-1` on Debian/Ubuntu, `libsecret`
  on Fedora; usually already installed). Without it the token is stored in GSettings
  (dconf) in plain text.

## Development

```
ha-energy-bar@zoonim116.github.io/
  extension.js      top bar indicator and menu (St)
  prefs.js          settings window (GTK 4 + libadwaita)
  lib/core.js       sensor detection, snapshot, day totals (pure JS, port of HomeEnergyCore)
  lib/format.js     number formats, top-bar items, palette (pure JS)
  lib/l10n.js       en / uk / ru strings
  lib/client.js     Home Assistant REST + WebSocket (libsoup 3)
  lib/store.js      connection loop, live snapshot, totals
  lib/secrets.js    libsecret with a GSettings fallback
  schemas/          GSettings schema
  icons/            line icons (SVG, recoloured at runtime)
tests/run.js        tests for lib/core.js and lib/format.js
scripts/pack.sh     builds dist/*.shell-extension.zip
```

Tests run under Node (18 or later). They cover the pure logic only:

```sh
node tests/run.js
```

To try it on a GNOME machine or VM:

```sh
scripts/pack.sh install
gnome-extensions enable ha-energy-bar@zoonim116.github.io

# Without logging out: a nested GNOME Shell in a window
dbus-run-session -- gnome-shell --devkit --wayland    # GNOME 49+
dbus-run-session -- gnome-shell --nested --wayland    # GNOME 45–48

# Logs
journalctl -f -o cat /usr/bin/gnome-shell             # extension
journalctl -f -o cat /usr/bin/gjs                     # preferences
```

## Release

Push a `v*` tag. GitHub Actions runs the tests, packs the zip with that version and
publishes a GitHub Release:

```sh
git tag v0.1.0
git push origin v0.1.0
```

To publish on [extensions.gnome.org](https://extensions.gnome.org), upload the same zip.
Every version is reviewed by hand there.
