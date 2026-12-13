# NotchBar feature checklist

Keep this as the project’s feature backlog. Check an item only after its implementation is in the source; track compatibility and interaction review in the release checklist below.

## Feature checklist

- [x] Centered clock and interactive month calendar
- [x] MPRIS now-playing title and artist
- [x] Previous, play/pause, next, player cycling, and 10-second seek controls
- [x] Playback progress and duration display
- [x] Colored animated playback bars, with reduced-motion setting
- [x] Click-outside dismissal, configurable in Preferences
- [x] Escape key closes the open card
- [x] Configurable keyboard shortcut to open or close the panel
- [x] Preferences for 12/24-hour clock, accent palette, popup width, reduced motion, outside-click dismissal, and battery visibility
- [x] Optional battery percentage and charging status through UPower
- [x] Do Not Disturb toggle using GNOME notification banner settings
- [x] Configurable focus presets with pause, resume, reset, and completion notification
- [x] NotchBar-owned notification inbox with live updates, open/activate, dismiss, and clear actions
- [x] In-card volume slider
- [x] Open GNOME Sound settings for output-device selection
- [x] Calendar event markers and selected-day details from GNOME Calendar’s configured calendars, including subscribed holiday calendars
- [x] Album thumbnail in the collapsed notch; middle-click toggles playback and scroll changes tracks
- [x] Black-glass and high-contrast themes
- [x] Compact layout preference
- [x] Built-in clipboard history panel with optional Super+Shift+V / Ctrl+Alt+V shortcut (off by default), click-to-copy, clear, and up to 30 session-only text entries
- [x] Album artwork in the expanded player card
- [x] Clear feedback when the active player does not support a requested control
- [x] Queue details when exposed by the active MPRIS player
- [x] Adaptive popup sizing and scrolling for short or narrow screens
- [x] Disabling the extension clears session clipboard history and stops a running focus timer.
- [x] Clipboard recording can be paused in Preferences; pausing clears the current history.
- [ ] Verify high-contrast readability across Shell and GTK themes
## Release checklist

- [x] Publish GitHub v1.0.0 release with install ZIP
- [ ] Add translations
- [x] Add listing screenshot
- [ ] Check compatibility beyond GNOME 50
- [ ] Review install, disable, cleanup, and error paths on a clean GNOME 50 profile
- [ ] Verify lock/unlock session behavior on a live GNOME 50 desktop
- [x] Submit to extensions.gnome.org for review — submitted as extension #12340; [review status](https://extensions.gnome.org/review/79939) is unreviewed
