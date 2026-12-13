// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const ACCENTS = [
    ['Blue', '#4f8cff'],
    ['Teal', '#2dd4bf'],
    ['Violet', '#8b7cff'],
    ['Amber', '#f2b84b'],
    ['Green', '#34d399'],
];

export default class NotchBarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        const appearance = new Adw.PreferencesGroup({ title: 'Appearance' });
        const behavior = new Adw.PreferencesGroup({ title: 'Behavior' });

        const clockRow = new Adw.ComboRow({
            title: 'Clock format',
            model: Gtk.StringList.new(['24-hour', '12-hour']),
        });
        clockRow.selected = settings.get_string('clock-format') === '12h' ? 1 : 0;
        clockRow.connect('notify::selected', () => {
            settings.set_string('clock-format', clockRow.selected === 1 ? '12h' : '24h');
        });
        appearance.add(clockRow);

        const accentRow = new Adw.ComboRow({
            title: 'Accent color',
            model: Gtk.StringList.new(ACCENTS.map(([name]) => name)),
        });
        const savedAccent = settings.get_string('accent-color');
        accentRow.selected = Math.max(0, ACCENTS.findIndex(([, color]) => color === savedAccent));
        accentRow.connect('notify::selected', () => {
            settings.set_string('accent-color', ACCENTS[accentRow.selected][1]);
        });
        appearance.add(accentRow);

        const widthRow = new Adw.ComboRow({
            title: 'Popup width',
            model: Gtk.StringList.new(['540 px', '580 px', '620 px']),
        });
        widthRow.selected = Math.max(0, [540, 580, 620].indexOf(settings.get_int('card-width')));
        widthRow.connect('notify::selected', () => {
            settings.set_int('card-width', [540, 580, 620][widthRow.selected]);
        });
        appearance.add(widthRow);

        this._addSwitch(behavior, settings, 'reduce-motion', 'Reduce motion',
            'Show static playback bars instead of animating them.');
        this._addSwitch(behavior, settings, 'dismiss-on-outside-click', 'Dismiss on outside click',
            'Close the popup when clicking outside it.');
        this._addSwitch(behavior, settings, 'show-battery', 'Show battery status',
            'Show battery level and charging state when available.');

        const focusValues = [15, 25, 45, 60];
        const focusRow = new Adw.ComboRow({
            title: 'Focus session length',
            model: Gtk.StringList.new(focusValues.map(minutes => `${minutes} minutes`)),
        });
        focusRow.selected = Math.max(0, focusValues.indexOf(settings.get_int('focus-duration')));
        focusRow.connect('notify::selected', () => {
            settings.set_int('focus-duration', focusValues[focusRow.selected]);
        });
        behavior.add(focusRow);

        behavior.add(new Adw.ActionRow({
            title: 'Toggle panel shortcut',
            subtitle: 'Super + Alt + N',
        }));

        page.add(appearance);
        page.add(behavior);
        window.add(page);
    }

    _addSwitch(group, settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({ title, subtitle });
        row.active = settings.get_boolean(key);
        row.connect('notify::active', () => settings.set_boolean(key, row.active));
        group.add(row);
    }
}
