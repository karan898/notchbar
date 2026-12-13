# NotchBar for GNOME

A centered GNOME panel for the clock, calendar, music playback, battery, and focus controls.

NotchBar is a standalone GNOME Shell extension. Media activity and controls use MPRIS over D-Bus; Dynamic Music Pill is not required.

## Current status

- Developed on Ubuntu with GNOME Shell 50.1.
- GNOME Shell 50 is the only declared supported version; other versions have not been tested.
- The popup has preferences for clock format, accent color, width, reduced motion, outside-click dismissal, battery visibility, and focus-session length.
- Release checklist and remaining work are in [FEATURES.md](FEATURES.md).
- [NotchBar 1.0.0 is released on GitHub](https://github.com/karan898/notchbar/releases/tag/v1.0.0), with an install ZIP attached. It is also [submitted to GNOME Extensions](https://extensions.gnome.org/extension/12340/notchbar/) and awaiting review.

## Screenshot

![NotchBar showing media controls, clipboard history, calendar, and focus timer](screenshots/notchbar-overview.jpg)

## Features

- Centered live clock and interactive calendar that follows your locale's first day of the week
- Track title and artist, player cycling, previous/play/pause/next, 10-second seek, and progress display
- Non-pink animated playback bars with reduced-motion option
- Click-outside dismissal and Escape-to-close
- Super+Alt+N shortcut to toggle the panel
- Optional battery status from UPower
- Do Not Disturb toggle and a configurable, pausable focus timer
- Volume slider, GNOME Sound settings shortcut for output selection, calendar event markers, and selected-day details
- A NotchBar-styled notification inbox with live updates, open/activate, per-item dismiss, and clear-all controls
- Holiday events from holiday calendars subscribed in GNOME Calendar
- Album thumbnail in the collapsed notch (middle-click toggles playback; scroll skips tracks)
- Preferences for high-contrast/black-glass themes, compact mode, focus presets, and shortcut choices
- Responsive popup with wheel/touch scrolling and no persistent scrollbar
- Built-in, session-only text clipboard history (up to 30 entries). Open it from the notch card; optional Super+Shift+V or Ctrl+Alt+V shortcuts can be enabled in Preferences. The shortcut is off by default. Click an entry to copy it again; history clears on logout or extension disable. Clipboard recording can be paused in Preferences.
- Screen lock and confirmed suspend controls

## Install from a checkout

The extension requires GNOME Shell 50. Create a user extension directory named after the UUID in `metadata.json`, then copy the project files into it:

```sh
uuid="$(python3 -c 'import json; print(json.load(open("metadata.json"))["uuid"])')"
install_dir="$HOME/.local/share/gnome-shell/extensions/$uuid"
mkdir -p "$install_dir"
cp extension.js prefs.js metadata.json "$install_dir/"
cp -r schemas "$install_dir/"
glib-compile-schemas "$install_dir/schemas"
```

Enable it with Extension Manager or `gnome-extensions enable notchbar@karan898.github.io`.

The public extension ID is `notchbar@karan898.github.io`. The author's personal `macos-notch@karan.local` install is separate.

## Package

Run `./package.sh` to create a clean ZIP named after the extension UUID. It includes only runtime files, the schema XML, and the license.

## Development and maintenance

This code runs inside GNOME Shell. GNOME updates can change internal APIs, so compatibility claims should only include versions tested by the maintainer. Before submitting to extensions.gnome.org, review the current GNOME extension policies, verify compatibility, and be prepared to maintain the code.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
