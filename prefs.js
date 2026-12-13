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

        this._addChoice(appearance, {
            title: 'Accent color',
            labels: ACCENTS.map(([name]) => name),
            values: ACCENTS.map(([, color]) => color),
            get: () => settings.get_string('accent-color'),
            set: value => settings.set_string('accent-color', value),
        });
        this._addChoice(appearance, {
            title: 'Popup width',
            labels: ['540 px', '580 px', '620 px'],
            values: [540, 580, 620],
            get: () => settings.get_int('card-width'),
            set: value => settings.set_int('card-width', value),
            describe: v => `${v} px`,
        });

        const themeRow = new Adw.ComboRow({
            title: 'Theme',
            model: Gtk.StringList.new(['Black glass', 'High contrast']),
        });
        themeRow.selected = settings.get_string('appearance') === 'high-contrast' ? 1 : 0;
        themeRow.connect('notify::selected', () => {
            settings.set_string('appearance', themeRow.selected === 1 ? 'high-contrast' : 'glass');
        });
        appearance.add(themeRow);
        this._addSwitch(appearance, settings, 'compact-mode', 'Compact layout',
            'Reduce popup spacing and height.');

        this._addSwitch(behavior, settings, 'reduce-motion', 'Reduce motion',
            'Show static playback bars instead of animating them.');
        this._addSwitch(behavior, settings, 'dismiss-on-outside-click', 'Dismiss on outside click',
            'Close the popup when clicking outside it.');
        this._addSwitch(behavior, settings, 'show-battery', 'Show battery status',
            'Show battery level and charging state when available.');

        const sameList = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);
        this._addChoice(behavior, {
            title: 'Focus session length',
            labels: ['15 minutes', '25 minutes', '45 minutes', '60 minutes'],
            values: [15, 25, 45, 60],
            get: () => settings.get_int('focus-duration'),
            set: value => settings.set_int('focus-duration', value),
            describe: v => `${v} minutes`,
        });
        this._addChoice(behavior, {
            title: 'Toggle panel shortcut',
            labels: ['Disabled', 'Super + Alt + N', 'Super + Shift + N', 'Ctrl + Alt + Space'],
            values: [[], ['<Super><Alt>n'], ['<Super><Shift>n'], ['<Control><Alt>space']],
            get: () => settings.get_strv('toggle-panel'),
            set: value => settings.set_strv('toggle-panel', value),
            same: sameList,
            describe: v => v.join(', ') || 'Disabled',
        });
        this._addSwitch(behavior, settings, 'clipboard-recording', 'Record clipboard history',
            'Turn off to pause recording, for example while using a password manager. Pausing clears the current history.');
        this._addChoice(behavior, {
            title: 'Clipboard history shortcut',
            labels: ['Disabled', 'Super + Shift + V', 'Ctrl + Alt + V'],
            values: [[], ['<Super><Shift>v'], ['<Control><Alt>v']],
            get: () => settings.get_strv('clipboard-history-shortcut'),
            set: value => settings.set_strv('clipboard-history-shortcut', value),
            same: sameList,
            describe: v => v.join(', ') || 'Disabled',
        });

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

    _addChoice(group, { title, labels, values, get, set, same = (a, b) => a === b, describe = v => String(v) }) {
        const current = get();
        const items = [...labels];
        const choices = [...values];
        let index = choices.findIndex(v => same(v, current));
        if (index < 0) {
            items.push(`Current: ${describe(current)}`);
            choices.push(current);
            index = choices.length - 1;
        }
        const row = new Adw.ComboRow({ title, model: Gtk.StringList.new(items) });
        row.selected = index;
        row.connect('notify::selected', () => set(choices[row.selected]));
        group.add(row);
    }
}
