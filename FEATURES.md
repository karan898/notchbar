# Feature tracker

Statuses reflect the public `main` branch. “Implemented” means the feature exists in the extension source; compatibility and interaction testing is tracked separately.

## Implemented

- [x] Centered clock and interactive month calendar
- [x] MPRIS now-playing title and artist
- [x] Previous, play/pause, next, player cycling, and 10-second seek controls
- [x] Playback progress and duration display
- [x] Colored animated playback bars, with reduced-motion setting
- [x] Click-outside dismissal using stage-level event handling, configurable in Preferences
- [x] Escape key closes the open card
- [x] Super+Alt+N keyboard shortcut to open or close the panel
- [x] Preferences for 12/24-hour clock, accent palette, popup width, reduced motion, outside-click dismissal, battery visibility, and focus-session length
- [x] Optional battery percentage and charging status through UPower
- [x] Do Not Disturb toggle using GNOME notification banner settings
- [x] Configurable 15/25/45/60-minute focus timer with pause, resume, reset, and completion notification
- [x] Notifications, screen lock, and confirmed suspend actions
- [x] In-card volume slider and shortcut to GNOME sound settings for output-device selection
- [x] Upcoming calendar events sourced from GNOME Calendar's system event service
- [x] Collapsed-notch album thumbnail; middle-click toggles playback and scroll changes tracks
- [x] Configurable focus presets and selectable panel keyboard shortcuts in Preferences
- [x] Black-glass/high-contrast themes and compact layout preference

## Remaining

- [ ] Album artwork in the player card
- [ ] Show clearer unsupported-control feedback and player queue details
- [ ] In-card audio output device picker (current Output button opens GNOME Sound settings)
- [ ] Responsive layout refinements and verify theme contrast across GTK/Shell themes
- [ ] Translations and screenshots
- [ ] Test support on additional GNOME Shell versions; GNOME 50 is the only declared version
- [ ] Review install/disable cleanup and error paths on a clean GNOME 50 profile
- [ ] Package and submit to extensions.gnome.org for review
