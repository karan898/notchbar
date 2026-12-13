# NotchBar for GNOME

A compact, top-center panel for GNOME with a live clock, calendar, playback activity bars, notifications shortcut, screen lock, and a confirmed suspend action.

NotchBar is a standalone GNOME Shell extension. Media activity is read through the standard MPRIS D-Bus interface; Dynamic Music Pill is not required.

## Current status

- Developed and currently used on Ubuntu with GNOME Shell 50.1.
- GNOME Shell 50 is the only version listed as supported. Compatibility with other versions has not been tested.
- The current implementation has no preferences window yet; its visual style and dimensions are fixed. The media panel offers basic MPRIS transport controls and cycles between detected players.
- This repository is being prepared for public development. It is not yet submitted to extensions.gnome.org.

## Features

- Centered notch-style clock and calendar card
- Month navigation and selected date
- Colored playback activity bars while an MPRIS player is playing
- Now-playing track and artist with play/pause, previous, next, and player cycling
- Click-outside dismissal for the calendar card
- Notifications shortcut
- Screen lock shortcut
- Suspend action with a second-click confirmation

## Install from a checkout

The extension needs GNOME Shell 50. To install it for the current user, copy this directory into GNOME's extension directory, using the UUID from `metadata.json` as the folder name, then enable it with Extension Manager or `gnome-extensions`.

The public extension ID is `notchbar@karan898.github.io`. Do not install this development package over the existing personal `macos-notch@karan.local` extension; the public and personal extensions are separate installs.

## Roadmap

The goal is a useful, configurable “Now” surface rather than a collection of unrelated toggles. Priorities for development:

1. **Richer media panel:** album artwork, playback progress and seeking, queue details, and clear feedback when a player lacks a requested control.
2. **Preferences:** accent palette, 12/24-hour clock, animation toggle, card width, auto-dismiss behavior, and optional widgets.
3. **Useful glanceable widgets:** battery and charging status, active audio output and volume, and upcoming calendar events where GNOME exposes them reliably.
4. **Focus tools:** a GNOME-compatible Do Not Disturb toggle and a configurable focus timer.
5. **Accessibility and polish:** keyboard open/close shortcut, Escape dismissal, high-contrast mode, reduced-motion option, and responsive sizing for smaller displays.
6. **Release engineering:** test GNOME Shell versions individually, add screenshots and translations, review cleanup/error paths, and submit a packaged ZIP for GNOME Extensions review.

## Development and maintenance

This is GNOME Shell code and runs inside the desktop shell process. GNOME Shell updates can change internal APIs; support should only be declared for versions that have been tested. Before submitting to extensions.gnome.org, the maintainer must understand the code, be prepared to debug it, verify compatibility claims, and comply with the current review and licensing requirements.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
