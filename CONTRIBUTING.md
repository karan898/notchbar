# Contributing

Contributions are welcome. Keep changes focused, readable, and limited to documented GNOME Shell APIs where possible.

Before opening a pull request:

- Explain the user-visible behavior and how it was checked.
- Test on each GNOME Shell version listed in `metadata.json`.
- Confirm that disabling the extension removes actors, signals, timers, and D-Bus work.
- Do not add telemetry, bundled executables, or dependencies on other extensions.

Compatibility claims should reflect versions actually tested. The current release target is GNOME Shell 50 only.
