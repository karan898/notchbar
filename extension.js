// SPDX-License-Identifier: GPL-3.0-or-later
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { getMixerControl } from 'resource:///org/gnome/shell/ui/status/volume.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';
import { DBusEventSource } from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const NOTCH_WIDTH = 196;
const NOTCH_HEIGHT = 28;
const CARD_HEIGHT = 510;
const SCROLL_THRESHOLD = 1.5;      // touchpad scroll needed for one track skip
const SCROLL_COOLDOWN_US = 400000; // minimum gap between skips

export default class NotchBarExtension extends Extension {
    enable() {
        this._enabled = true;
        this._lastNotchArtUrl = null;
        this._manualPlayerSelection = false;
        this._scrollAccum = 0;
        this._lastScrollSkip = 0;
        this._preferredPlayer = null;
        this._playerNames = [];
        this._settings = this.getSettings();
        this._clipboard = St.Clipboard.get_default();
        this._clipboardItems = [];
        this._clipboardLastText = null;
        this._clipboardReadPending = false;
        this._notificationSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.notifications' });
        this._notificationChangedId = this._notificationSettings.connect('changed::show-banners',
            () => this._refreshDoNotDisturbButton());
        this._monitorNotificationCount();
        this._cardWidth = this._settings.get_int('card-width');
        this._settingsChangedId = this._settings.connect('changed', (_settings, key) => {
            this._settingsChanged(key);
        });
        this._installToggleKeybinding();
        this._installClipboardKeybinding();
        this._selection = global.display.get_selection();
        this._selectionChangedId = this._selection.connect('owner-changed', (_sel, selectionType) => {
            if (selectionType === Meta.SelectionType.SELECTION_CLIPBOARD)
                this._pollClipboard();
        });
        this._pollClipboard();
        this._mixerControl = getMixerControl();
        this._mixerDefaultSinkId = this._mixerControl.connect('default-sink-changed', () => this._syncVolumeSlider());
        this._volumeSinkSignals = [];
        this._notch = new St.Button({
            name: 'notchbar-indicator',
            reactive: true,
            can_focus: true,
            style: 'background-color: rgba(0,0,0,0.82); background-gradient-direction: vertical; background-gradient-start: rgba(0,0,0,0.96); background-gradient-end: rgba(24,26,32,0.78); border-bottom: 1px solid rgba(255,255,255,0.18); border-radius: 0 0 15px 15px; box-shadow: 0 4px 18px rgba(0,0,0,0.48);'
        });
        this._notch.set_size(NOTCH_WIDTH, NOTCH_HEIGHT);

        this._timeLabel = new St.Label({
            text: this._formatTime(),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'color: #d9dbe2; font-size: 11px; font-weight: 600;'
        });
        const notchContent = new St.BoxLayout({
            vertical: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 9px;'
        });
        notchContent.add_child(this._timeLabel);
        this._notchArtwork = new St.Bin({ visible: false, width: 18, height: 18,
            style: 'border-radius: 4px; margin-left: 4px;' });
        notchContent.add_child(this._notchArtwork);
        this._waveform = new St.BoxLayout({
            vertical: false,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 3px; margin-left: 16px; margin-right: 6px; height: 18px; min-height: 18px; max-height: 18px;'
        });
        this._waveBars = [];
        const waveColors = ['#34d399', '#2dd4bf', '#22d3ee', '#38bdf8', '#818cf8'];
        for (let i = 0; i < 5; i++) {
            const bar = new St.Widget({
                reactive: false,
                y_align: Clutter.ActorAlign.CENTER,
                style: `background-color: ${waveColors[i]}; border-radius: 2px;`
            });
            bar.set_size(3, 5);
            this._waveBars.push(bar);
            this._waveform.add_child(bar);
        }
        notchContent.add_child(this._waveform);
        this._notch.set_child(notchContent);
        this._notch.connect('clicked', () => {
            this._toggleCard();
        });
        this._notch.connect('button-press-event', (_actor, event) => {
            const button = event.get_button();
            if (button === Clutter.BUTTON_MIDDLE) {
                this._callPlayer('PlayPause');
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._notch.connect('scroll-event', (_actor, event) => this._onNotchScroll(event));

        this._centerBox = Main.panel._centerBox;
        this._centerBox.insert_child_at_index(this._notch, 0);

        // Move GNOME's clock button out of the center slot so it cannot sit
        // underneath the notch and steal its clicks.
        this._dateMenuContainer = Main.panel.statusArea.dateMenu.container;
        this._dateMenuParent = this._dateMenuContainer.get_parent();
        this._dateMenuIndex = this._dateMenuParent
            ? this._dateMenuParent.get_children().indexOf(this._dateMenuContainer)
            : 0;
        if (this._dateMenuParent)
            this._dateMenuParent.remove_child(this._dateMenuContainer);
        this._dateMenuContainer.hide();

        this._monitorChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._positionNotch()
        );
        this._positionNotch();
        this._refreshClock();
        const secondsToNextMinute = 60 - new Date().getSeconds();
        this._clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secondsToNextMinute, () => {
            this._refreshClock();
            this._clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
                this._refreshClock();
                return GLib.SOURCE_CONTINUE;
            });
            return GLib.SOURCE_REMOVE;
        });
        this._subscribeMediaSignals();

        this._checkMediaPlayback();
        this._refreshBattery();
        this._batteryTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 120, () => {
            this._refreshBattery();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _onNotchScroll(event) {
        const direction = event.get_scroll_direction();
        let step = 0;
        if (direction === Clutter.ScrollDirection.UP) {
            step = 1;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            step = -1;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            this._scrollAccum -= dy;
            if (Math.abs(this._scrollAccum) < SCROLL_THRESHOLD)
                return Clutter.EVENT_STOP;
            step = Math.sign(this._scrollAccum);
            this._scrollAccum = 0;
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        const now = GLib.get_monotonic_time();
        if (now - this._lastScrollSkip < SCROLL_COOLDOWN_US)
            return Clutter.EVENT_STOP;
        this._lastScrollSkip = now;
        this._callPlayer(step > 0 ? 'Next' : 'Previous');
        return Clutter.EVENT_STOP;
    }

    _subscribeMediaSignals() {
        const bus = Gio.DBus.session;
        this._mediaSignalIds = [
            bus.signal_subscribe(null, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
                '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player',
                Gio.DBusSignalFlags.NONE, () => this._scheduleMediaCheck()),
            bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
                '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    const [name] = params.deep_unpack();
                    if (name.startsWith('org.mpris.MediaPlayer2.'))
                        this._scheduleMediaCheck();
                }),
        ];
    }

    _scheduleMediaCheck() {
        if (this._mediaCheckTimer || !this._enabled)
            return;
        this._mediaCheckTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            this._mediaCheckTimer = null;
            this._checkMediaPlayback();
            return GLib.SOURCE_REMOVE;
        });
    }

    // The playback position doesn't emit signals, so poll only while the card is open.
    _startMediaProgressPoll() {
        if (this._mediaPollTimer)
            return;
        this._mediaPollTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._checkMediaPlayback();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopMediaProgressPoll() {
        if (this._mediaPollTimer) {
            GLib.Source.remove(this._mediaPollTimer);
            this._mediaPollTimer = null;
        }
    }

    _monitorGeometry() {
        const m = Main.layoutManager.primaryMonitor;
        return m ?? { x: 0, y: 0, width: global.stage.get_width(), height: global.stage.get_height() };
    }

    _launchApp(desktopId, label) {
        const app = Shell.AppSystem.get_default().lookup_app(desktopId);
        if (!app) {
            Main.notifyError(`${label} is not installed`, `Could not find ${desktopId}.`);
            return;
        }
        this._removeCard();
        app.activate();
    }

    _checkMediaPlayback() {
        Gio.DBus.session.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'ListNames',
            null,
            new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (connection, result) => {
                try {
                    const names = connection.call_finish(result).deep_unpack()[0];
                    if (!this._enabled)
                        return;
                    const players = names.filter(name => name.startsWith('org.mpris.MediaPlayer2.') &&
                        !name.endsWith('.playerctld'));
                    this._playerNames = players;
                    if (players.length === 0) {
                        this._preferredPlayer = null;
                        this._manualPlayerSelection = false;
                        this._setNowPlaying(null, 'Stopped', {});
                        return;
                    }
                    let remaining = players.length;
                    const states = [];
                    for (const player of players) {
                        connection.call(
                            player,
                            '/org/mpris/MediaPlayer2',
                            'org.freedesktop.DBus.Properties',
                            'GetAll',
                            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']),
                            new GLib.VariantType('(a{sv})'),
                            Gio.DBusCallFlags.NONE,
                            -1,
                            null,
                            (playerConnection, playerResult) => {
                                try {
                                    const properties = playerConnection.call_finish(playerResult).deep_unpack()[0];
                                    const status = this._unpack(properties.PlaybackStatus) ?? 'Stopped';
                                    const metadata = this._unpack(properties.Metadata) ?? {};
                                    const position = this._unpack(properties.Position) ?? 0;
                                    const capabilities = {};
                                    for (const key of ['CanControl', 'CanPlay', 'CanPause', 'CanGoNext', 'CanGoPrevious', 'CanSeek'])
                                        capabilities[key] = this._unpack(properties[key]) ?? false;
                                    states.push({ player, status, metadata, position, capabilities });
                                } catch (_error) {
                                    // A player may disappear while the poll is in flight.
                                }
                                remaining--;
                                if (remaining === 0 && this._enabled) {
                                    const preferred = states.find(item => item.player === this._preferredPlayer);
                                    if (this._manualPlayerSelection && !preferred)
                                        this._manualPlayerSelection = false;
                                    const current = (this._manualPlayerSelection ? preferred : null) ??
                                        states.find(item => item.status === 'Playing') ?? preferred ?? states[0];
                                    if (current)
                                        this._preferredPlayer = current.player;
                                    this._setNowPlaying(current?.player ?? null,
                                        current?.status ?? 'Stopped', current?.metadata ?? {},
                                        current?.position ?? 0, current?.capabilities ?? {});
                                }
                            }
                        );
                    }
                } catch (_error) {
                    if (this._enabled)
                        this._setNowPlaying(null, 'Stopped', {}, 0);
                }
            }
        );
    }

    _unpack(value) {
        while (value instanceof GLib.Variant)
            value = value.deep_unpack();
        return value;
    }

    _setNowPlaying(player, status, metadata, position = 0, capabilities = {}) {
        this._setMediaPlaying(status === 'Playing');
        this._currentTrack = {
            player,
            status,
            title: this._unpack(metadata['xesam:title']) || '',
            artist: this._unpack(metadata['xesam:artist']) || [],
            duration: Number(this._unpack(metadata['mpris:length']) || 0),
            position: Number(position || 0),
            artUrl: this._unpack(metadata['mpris:artUrl']) || '',
            capabilities,
        };
        this._notchArtwork.visible = status === 'Playing';
        if (status === 'Playing' && this._currentTrack.artUrl && this._lastNotchArtUrl !== this._currentTrack.artUrl) {
            this._lastNotchArtUrl = this._currentTrack.artUrl;
            this._setArtwork(this._notchArtwork, this._currentTrack.artUrl, 16);
        } else if (!this._currentTrack.artUrl && this._lastNotchArtUrl !== '') {
            this._lastNotchArtUrl = '';
            this._notchArtwork.set_child(new St.Icon({ icon_name: 'audio-x-generic-symbolic', icon_size: 16 }));
        }
        if (this._trackTitle) {
            this._trackTitle.set_text(this._currentTrack.title ||
                (status === 'Playing' ? 'Playing media' : 'Nothing playing'));
            const artists = Array.isArray(this._currentTrack.artist)
                ? this._currentTrack.artist.join(', ')
                : this._currentTrack.artist;
            this._trackArtist.set_text(artists || (player ? this._playerLabel(player) : 'Start playback in any app'));
            this._loadAlbumArt(this._currentTrack.artUrl);
            this._playPauseButton?.get_child()?.set_text(status === 'Playing' ? 'Ⅱ' : '▶');
            if (this._playerSelectButton) {
                this._playerSelectButton.visible = this._playerNames.length > 1;
                this._playerSelectButton.get_child().set_text('Switch player');
            }
            this._refreshMediaProgress();
        }
    }

    _loadAlbumArt(uri) {
        if (!this._albumArt)
            return;
        if (this._lastAlbumArtUrl === uri)
            return;
        this._lastAlbumArtUrl = uri;
        if (!uri) {
            this._albumArt.set_child(new St.Icon({ icon_name: 'audio-x-generic-symbolic', icon_size: 26,
                style: 'color: #aab3c2;' }));
            return;
        }
        this._setArtwork(this._albumArt, uri, 26);
    }

    _setArtwork(container, uri, iconSize) {
        if (!container || !uri)
            return;
        try {
            const file = Gio.File.new_for_uri(uri);
            if (file.is_native()) {
                container.set_child(new St.Icon({ gicon: Gio.FileIcon.new(file), icon_size: iconSize,
                    style: 'border-radius: 8px;' }));
            } else {
                container.set_child(new St.Icon({ icon_name: 'audio-x-generic-symbolic', icon_size: iconSize,
                    style: 'color: #aab3c2;' }));
            }
        } catch (_error) {
            container.set_child(new St.Icon({ icon_name: 'audio-x-generic-symbolic', icon_size: iconSize }));
        }
    }

    _refreshMediaProgress() {
        if (!this._currentTrack || !this._trackProgressFill)
            return;
        const duration = this._currentTrack.duration;
        const position = Math.max(0, this._currentTrack.position);
        const ratio = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
        const width = this._trackProgress.get_width() || 180;
        this._trackProgressFill.set_width(Math.round(width * ratio));
        this._trackPosition.set_text(this._formatDuration(position));
        this._trackDuration.set_text(this._formatDuration(duration));
    }

    _formatDuration(microseconds) {
        const seconds = Math.floor(microseconds / 1000000);
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }

    _playerLabel(busName) {
        if (!busName)
            return 'Player';
        return busName.replace('org.mpris.MediaPlayer2.', '').split('.')[0]
            .replace(/[-_]/g, ' ');
    }

    _callPlayer(method, parameters = null) {
        const player = this._preferredPlayer;
        if (!player)
            return;
        const capability = {
            Previous: 'CanGoPrevious', Next: 'CanGoNext', Seek: 'CanSeek',
            Play: 'CanPlay', Pause: 'CanPause', PlayPause: this._currentTrack?.status === 'Playing' ? 'CanPause' : 'CanPlay',
        }[method];
        if (capability && this._currentTrack?.capabilities?.[capability] === false) {
            Main.notify('Media control unavailable', `${this._playerLabel(player)} does not support ${method}.`);
            return;
        }
        Gio.DBus.session.call(
            player,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player',
            method,
            parameters,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (connection, result) => {
                try {
                    connection.call_finish(result);
                } catch (_error) {
                    // Player may have exited between the UI update and the command.
                }
                this._checkMediaPlayback();
            }
        );
    }

    _seekPlayer(offsetSeconds) {
        if (!this._preferredPlayer)
            return;
        this._callPlayer('Seek', new GLib.Variant('(x)', [offsetSeconds * 1000000]));
    }

    _settingsChanged(key) {
        if (key === 'card-width') {
            this._cardWidth = this._settings.get_int('card-width');
            if (this._card) {
                this._card.set_width(this._cardWidth);
                this._positionCard();
            }
        } else if (key === 'clock-format') {
            this._refreshClock();
        } else if (key === 'accent-color') {
            this._trackProgressFill?.set_style(`background-color: ${this._settings.get_string('accent-color')}; border-radius: 2px;`);
            if (this._calendarColumn)
                this._renderCalendar();
            this._refreshMediaProgress();
        } else if (key === 'show-battery' && this._batteryLabel) {
            this._batteryLabel.visible = this._settings.get_boolean('show-battery');
            if (this._batteryLabel.visible)
                this._refreshBattery();
        } else if (key === 'dismiss-on-outside-click') {
            this._syncOutsideClickHandler();
        } else if (key === 'focus-duration') {
            this._refreshFocusButton();
        } else if (key === 'reduce-motion' && this._mediaPlaying && !this._waveTimer) {
            this._waveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 110,
                () => this._animateWaveform());
        } else if (key === 'appearance' || key === 'compact-mode') {
            this._applyAppearance();
        } else if (key === 'toggle-panel') {
            Main.wm.removeKeybinding('toggle-panel');
            this._installToggleKeybinding();
        } else if (key === 'clipboard-history-shortcut') {
            Main.wm.removeKeybinding('clipboard-history-shortcut');
            this._installClipboardKeybinding();
        } else if (key === 'clipboard-recording') {
            if (!this._settings.get_boolean('clipboard-recording')) {
                this._clipboardItems = [];
                this._clipboardLastText = null;
                this._refreshClipboardPanel();
            }
        }
    }

    _installToggleKeybinding() {
        Main.wm.addKeybinding('toggle-panel', this._settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.ALL, () => this._toggleCard());
    }

    _installClipboardKeybinding() {
        Main.wm.addKeybinding('clipboard-history-shortcut', this._settings,
            Meta.KeyBindingFlags.NONE, Shell.ActionMode.ALL, () => this._toggleClipboardHistory());
    }

    _pollClipboard() {
        if (!this._clipboard || this._clipboardReadPending || !this._settings?.get_boolean('clipboard-recording'))
            return;
        this._clipboardReadPending = true;
        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
            this._clipboardReadPending = false;
            if (!this._enabled || !this._settings?.get_boolean('clipboard-recording') ||
                typeof text !== 'string' || !text.trim() || text === this._clipboardLastText)
                return;
            this._clipboardLastText = text;
            if (text.length > 100_000)
                return;
            this._clipboardItems = [text, ...this._clipboardItems.filter(item => item !== text)].slice(0, 30);
            this._refreshClipboardPanel();
        });
    }

    _toggleClipboardHistory() {
        if (this._clipboardPanel) {
            this._closeClipboardHistory();
            return;
        }
        if (this._card)
            this._removeCard();
        this._closeNotifications();
        this._pollClipboard();

        this._clipboardBackdrop = new St.Widget({
            name: 'notchbar-clipboard-backdrop', reactive: true,
            style: 'background-color: rgba(0,0,0,0.001);'
        });
        this._clipboardBackdrop.set_size(global.stage.get_width(), global.stage.get_height());
        this._clipboardBackdrop.connect('button-release-event', () => {
            this._closeClipboardHistory();
            return Clutter.EVENT_STOP;
        });
        Main.layoutManager.addTopChrome(this._clipboardBackdrop, { affectsStruts: false });

        this._clipboardPanel = new St.BoxLayout({
            vertical: true, reactive: true, can_focus: true,
            style: 'background-color: rgba(5,7,11,0.94); border: 1px solid rgba(255,255,255,0.16); border-radius: 18px; padding: 14px; box-shadow: 0 12px 36px rgba(0,0,0,0.48);'
        });
        const mon = this._monitorGeometry();
        const panelWidth = Math.min(380, mon.width - 24);
        this._clipboardPanel.set_size(panelWidth, Math.min(430, mon.height - 48));
        const header = new St.BoxLayout({ vertical: false, style: 'spacing: 8px; margin-bottom: 8px;' });
        const title = new St.Label({ text: 'Clipboard history', x_expand: true,
            style: 'font-size: 15px; font-weight: 700; color: #f2f4f8;' });
        header.add_child(title);
        const clearButton = this._makeButton('Clear', 58, () => {
            this._clipboardItems = [];
            this._refreshClipboardPanel();
        }, 'background-color: rgba(255,255,255,0.08); border-radius: 9px; color: #c5cad4;');
        header.add_child(clearButton);
        const closeButton = this._makeButton('×', 34, () => this._closeClipboardHistory(),
            'background-color: rgba(255,255,255,0.08); border-radius: 9px; color: #c5cad4;');
        header.add_child(closeButton);
        this._clipboardPanel.add_child(header);
        this._clipboardHint = new St.Label({ text: 'Up to 30 text entries · stored for this session',
            style: 'font-size: 10px; color: #929aaa; margin-bottom: 8px;' });
        this._clipboardPanel.add_child(this._clipboardHint);
        this._clipboardList = new St.BoxLayout({ vertical: true, style: 'spacing: 6px;' });
        const scroll = new St.ScrollView({ hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true,
            style: 'min-height: 80px;', child: this._clipboardList });
        this._clipboardPanel.add_child(scroll);
        Main.layoutManager.addTopChrome(this._clipboardPanel, { affectsStruts: false, trackFullscreen: true });
        const x = Math.round(mon.x + (mon.width - panelWidth) / 2);
        this._clipboardPanel.set_position(Math.max(mon.x + 8, x), mon.y + 42);
        this._refreshClipboardPanel();
        this._clipboardPanel.grab_key_focus();
        this._clipboardPanel.connect('key-press-event', (_actor, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeClipboardHistory();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _refreshClipboardPanel() {
        if (!this._clipboardList)
            return;
        for (const child of this._clipboardList.get_children())
            child.destroy();
        if (!this._clipboardItems.length) {
            this._clipboardList.add_child(new St.Label({ text: 'Copy some text to start your history.',
                style: 'color: #929aaa; padding: 14px 6px;' }));
            return;
        }
        for (const value of this._clipboardItems) {
            const preview = value.replace(/\s+/g, ' ').trim();
            const label = preview.length > 100 ? `${preview.slice(0, 97)}…` : preview;
            const row = this._makeButton(label || '(empty text)', Math.max(220, this._clipboardPanel.get_width() - 32), () => {
                this._clipboard.set_text(St.ClipboardType.CLIPBOARD, value);
                this._clipboardLastText = value;
                this._closeClipboardHistory();
            }, 'background-color: rgba(255,255,255,0.07); border-radius: 9px; color: #d9dce4; padding: 0 10px;');
            this._clipboardList.add_child(row);
        }
    }

    _closeClipboardHistory() {
        if (this._clipboardBackdrop) {
            Main.layoutManager.removeChrome(this._clipboardBackdrop);
            this._clipboardBackdrop.destroy();
            this._clipboardBackdrop = null;
        }
        if (this._clipboardPanel) {
            Main.layoutManager.removeChrome(this._clipboardPanel);
            this._clipboardPanel.destroy();
            this._clipboardPanel = null;
            this._clipboardList = null;
            this._clipboardHint = null;
        }
    }

    _toggleNotifications() {
        if (this._notificationPanel) {
            this._closeNotifications();
            return;
        }
        if (this._card)
            this._removeCard();
        this._closeClipboardHistory();

        this._notificationBackdrop = new St.Widget({
            name: 'notchbar-notification-backdrop', reactive: true,
            style: 'background-color: rgba(0,0,0,0.001);'
        });
        this._notificationBackdrop.set_size(global.stage.get_width(), global.stage.get_height());
        this._notificationBackdrop.connect('button-release-event', () => {
            this._closeNotifications();
            return Clutter.EVENT_STOP;
        });
        Main.layoutManager.addTopChrome(this._notificationBackdrop, { affectsStruts: false });

        this._notificationPanel = new St.BoxLayout({
            vertical: true, reactive: true, can_focus: true,
            style: 'background-color: rgba(5,7,11,0.94); border: 1px solid rgba(255,255,255,0.16); border-radius: 18px; padding: 14px; box-shadow: 0 12px 36px rgba(0,0,0,0.48);'
        });
        const mon = this._monitorGeometry();
        const panelWidth = Math.min(400, mon.width - 24);
        this._notificationPanel.set_size(panelWidth, Math.min(480, mon.height - 48));
        const header = new St.BoxLayout({ vertical: false, style: 'spacing: 8px; margin-bottom: 8px;' });
        header.add_child(new St.Label({ text: 'Notifications', x_expand: true,
            style: 'font-size: 15px; font-weight: 700; color: #f2f4f8;' }));
        header.add_child(this._makeButton('Clear', 58, () => this._clearNotifications(),
            'background-color: rgba(255,255,255,0.08); border-radius: 9px; color: #c5cad4;'));
        header.add_child(this._makeButton('×', 34, () => this._closeNotifications(),
            'background-color: rgba(255,255,255,0.08); border-radius: 9px; color: #c5cad4;'));
        this._notificationPanel.add_child(header);
        this._notificationList = new St.BoxLayout({ vertical: true, style: 'spacing: 7px;' });
        const scroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            child: this._notificationList
        });
        this._notificationPanel.add_child(scroll);
        Main.layoutManager.addTopChrome(this._notificationPanel, { affectsStruts: false, trackFullscreen: true });
        this._notificationPanel.set_position(
            Math.max(mon.x + 8, Math.round(mon.x + (mon.width - panelWidth) / 2)), mon.y + 42);

        this._notificationSources = new Map();
        this._notificationSourceAddedId = Main.messageTray.connect('source-added', (_tray, source) => {
            this._connectNotificationSource(source);
            this._renderNotifications();
        });
        this._notificationSourceRemovedId = Main.messageTray.connect('source-removed', (_tray, source) => {
            this._disconnectNotificationSource(source);
            this._renderNotifications();
        });
        for (const source of Main.messageTray.getSources())
            this._connectNotificationSource(source);
        this._renderNotifications();
        this._notificationPanel.grab_key_focus();
        this._notificationPanel.connect('key-press-event', (_actor, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeNotifications();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _connectNotificationSource(source) {
        if (!this._notificationSources || this._notificationSources.has(source))
            return;
        const added = source.connect('notification-added', () => this._renderNotifications());
        const removed = source.connect('notification-removed', () => this._renderNotifications());
        this._notificationSources.set(source, [added, removed]);
    }

    _disconnectNotificationSource(source) {
        const ids = this._notificationSources?.get(source);
        if (!ids)
            return;
        for (const id of ids)
            source.disconnect(id);
        this._notificationSources.delete(source);
    }

    _renderNotifications() {
        if (!this._notificationList)
            return;
        this._notificationList.destroy_all_children();
        const sources = Main.messageTray.getSources();
        const notifications = [];
        for (const source of sources) {
            for (const notification of source.notifications ?? [])
                notifications.push({ source, notification });
        }
        this._notificationsButton?.get_child()?.set_text(this._notificationButtonLabel());
        notifications.sort((a, b) => {
            const aTime = a.notification.datetime?.to_unix?.() ?? 0;
            const bTime = b.notification.datetime?.to_unix?.() ?? 0;
            return bTime - aTime;
        });
        if (!notifications.length) {
            this._notificationList.add_child(new St.Label({ text: 'You’re all caught up.',
                style: 'color: #929aaa; padding: 18px 8px;' }));
            return;
        }
        for (const { source, notification } of notifications.slice(0, 30)) {
            const row = new St.BoxLayout({ vertical: false, style: 'spacing: 6px;' });
            const content = new St.BoxLayout({ vertical: true, style: 'spacing: 4px; padding: 8px 10px;' });
            const appName = source.title || 'Notification';
            const title = notification.title || appName;
            const timestamp = notification.datetime?.format?.('%H:%M') ?? '';
            content.add_child(new St.Label({
                text: `${appName} · ${timestamp}`,
                style: 'color: #8992a2; font-size: 10px; font-weight: 600;'
            }));
            const titleText = title.length > 96 ? `${title.slice(0, 93)}…` : title;
            content.add_child(new St.Label({ text: titleText,
                style: 'color: #f0f2f7; font-size: 12px; font-weight: 700;' }));
            const body = (notification.body || '').replace(/\s+/g, ' ').trim();
            if (body) {
                const bodyText = body.length > 150 ? `${body.slice(0, 147)}…` : body;
                content.add_child(new St.Label({ text: bodyText,
                    style: 'color: #b8bfcc; font-size: 11px;' }));
            }
            const openButton = new St.Button({
                reactive: true, can_focus: true,
                style: 'background-color: rgba(255,255,255,0.06); border-radius: 10px;'
            });
            openButton.set_size(Math.max(220, this._notificationPanel.get_width() - 72), 74);
            openButton.set_child(content);
            openButton.connect('clicked', () => {
                this._closeNotifications();
                notification.activate();
            });
            row.add_child(openButton);
            row.add_child(this._makeButton('×', 30, () => notification.destroy(),
                'background-color: rgba(255,255,255,0.06); border-radius: 9px; color: #aeb3c0;'));
            this._notificationList.add_child(row);
        }
    }

    _clearNotifications() {
        for (const source of Main.messageTray.getSources()) {
            for (const notification of [...(source.notifications ?? [])])
                notification.destroy();
        }
        this._renderNotifications();
    }

    _notificationButtonLabel() {
        const count = Main.messageTray.getSources().reduce(
            (total, source) => total + (source.notifications?.length ?? 0), 0
        );
        return count ? `Notifications · ${count}` : 'Notifications';
    }

    _monitorNotificationCount() {
        this._countSources = new Map();
        this._countSourceAddedId = Main.messageTray.connect('source-added', (_tray, source) => {
            this._trackNotificationCountSource(source);
            this._refreshNotificationButton();
        });
        this._countSourceRemovedId = Main.messageTray.connect('source-removed', (_tray, source) => {
            this._untrackNotificationCountSource(source);
            this._refreshNotificationButton();
        });
        for (const source of Main.messageTray.getSources())
            this._trackNotificationCountSource(source);
    }

    _trackNotificationCountSource(source) {
        if (this._countSources.has(source))
            return;
        const added = source.connect('notification-added', () => this._refreshNotificationButton());
        const removed = source.connect('notification-removed', () => this._refreshNotificationButton());
        this._countSources.set(source, [added, removed]);
    }

    _untrackNotificationCountSource(source) {
        const ids = this._countSources.get(source);
        if (!ids)
            return;
        for (const id of ids)
            source.disconnect(id);
        this._countSources.delete(source);
    }

    _refreshNotificationButton() {
        this._notificationsButton?.get_child()?.set_text(this._notificationButtonLabel());
    }

    _stopMonitoringNotificationCount() {
        if (this._countSourceAddedId)
            Main.messageTray.disconnect(this._countSourceAddedId);
        if (this._countSourceRemovedId)
            Main.messageTray.disconnect(this._countSourceRemovedId);
        for (const source of this._countSources?.keys() ?? [])
            this._untrackNotificationCountSource(source);
        this._countSourceAddedId = null;
        this._countSourceRemovedId = null;
        this._countSources = null;
    }

    _closeNotifications() {
        if (this._notificationSourceAddedId) {
            Main.messageTray.disconnect(this._notificationSourceAddedId);
            this._notificationSourceAddedId = null;
        }
        if (this._notificationSourceRemovedId) {
            Main.messageTray.disconnect(this._notificationSourceRemovedId);
            this._notificationSourceRemovedId = null;
        }
        if (this._notificationSources) {
            for (const source of [...this._notificationSources.keys()])
                this._disconnectNotificationSource(source);
            this._notificationSources = null;
        }
        if (this._notificationBackdrop) {
            Main.layoutManager.removeChrome(this._notificationBackdrop);
            this._notificationBackdrop.destroy();
            this._notificationBackdrop = null;
        }
        if (this._notificationPanel) {
            Main.layoutManager.removeChrome(this._notificationPanel);
            this._notificationPanel.destroy();
            this._notificationPanel = null;
            this._notificationList = null;
        }
    }

    _syncVolumeSlider() {
        if (!this._volumeSlider || !this._mixerControl)
            return;
        for (const [sink, id] of this._volumeSinkSignals ?? [])
            sink.disconnect(id);
        this._volumeSinkSignals = [];
        const sink = this._mixerControl.get_default_sink();
        this._volumeSink = sink;
        if (sink) {
            for (const signal of ['notify::volume', 'notify::is-muted']) {
                const id = sink.connect(signal, () => this._syncVolumeSliderValue());
                this._volumeSinkSignals.push([sink, id]);
            }
            this._syncVolumeSliderValue();
        }
    }

    _syncVolumeSliderValue() {
        const sink = this._volumeSink;
        if (sink && this._volumeSlider) {
            this._updatingVolumeSlider = true;
            this._volumeSlider.value = sink.is_muted ? 0 : sink.volume / this._mixerControl.get_vol_max_norm();
            this._updatingVolumeSlider = false;
        }
    }

    _toggleQueue() {
        if (!this._queueList)
            return;
        this._queueList.visible = !this._queueList.visible;
        if (!this._queueList.visible || !this._preferredPlayer)
            return;
        this._queueList.destroy_all_children();
        this._queueList.add_child(new St.Label({ text: 'QUEUE', style: 'color: #8992a2; font-size: 9px; font-weight: 700;' }));
        Gio.DBus.session.call(this._preferredPlayer, '/org/mpris/MediaPlayer2',
            'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.TrackList']),
            new GLib.VariantType('(a{sv})'), Gio.DBusCallFlags.NONE, 2000, null,
            (connection, result) => {
                try {
                    const properties = connection.call_finish(result).deep_unpack()[0];
                    const trackIds = this._unpack(properties.Tracks) || [];
                    if (!trackIds.length) {
                        this._queueList?.add_child(new St.Label({ text: 'This player does not expose a queue.', style: 'color: #9aa2b1; font-size: 10px;' }));
                        return;
                    }
                    connection.call(this._preferredPlayer, '/org/mpris/MediaPlayer2',
                        'org.mpris.MediaPlayer2.TrackList', 'GetTracksMetadata',
                        new GLib.Variant('(ao)', [trackIds.slice(0, 5)]),
                        new GLib.VariantType('(aa{sv})'), Gio.DBusCallFlags.NONE, 2000, null,
                        (metadataConnection, metadataResult) => {
                            try {
                                const items = metadataConnection.call_finish(metadataResult).deep_unpack()[0];
                                for (const item of items.slice(0, 5)) {
                                    const title = this._unpack(this._unpack(item)['xesam:title']) || 'Untitled';
                                    this._queueList?.add_child(new St.Label({ text: title, style: 'color: #c5cad4; font-size: 10px; margin-top: 3px;' }));
                                }
                            } catch (_error) {
                                this._queueList?.add_child(new St.Label({ text: 'Queue details unavailable.', style: 'color: #9aa2b1; font-size: 10px;' }));
                            }
                        });
                } catch (_error) {
                    this._queueList?.add_child(new St.Label({ text: 'This player does not expose a queue.', style: 'color: #9aa2b1; font-size: 10px;' }));
                }
            });
    }

    _updateUpcomingEvents() {
        if (!this._eventsList)
            return;
        this._eventsList.destroy_all_children();
        const selected = new Date(this._calendarYear, this._calendarMonth - 1, this._selectedDay);
        const dayEnd = new Date(selected.getTime() + 86400000);
        const events = (this._calendarEvents ?? []).filter(event =>
            event.date < dayEnd && event.end >= selected
        );
        const selectedDate = selected.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        this._eventsList.add_child(new St.Label({ text: `EVENTS · ${selectedDate.toUpperCase()}`, style: 'color: #8992a2; font-size: 10px; font-weight: 700; margin-top: 10px;' }));
        if (!events.length) {
            const hasCalendars = this._eventSource?.hasCalendars;
            const emptyText = hasCalendars
                ? 'No events on this day'
                : 'Add calendars or holidays in GNOME Calendar to see them here';
            this._eventsList.add_child(new St.Label({ text: emptyText, style: 'color: #aeb3c0; font-size: 11px; margin-top: 5px;' }));
            if (!hasCalendars) {
                this._eventsList.add_child(this._makeButton('Open GNOME Calendar', 150,
                    () => this._launchApp('org.gnome.Calendar.desktop', 'GNOME Calendar'),
                    'background-color: rgba(255,255,255,0.07); border-radius: 9px; color: #c5cad4; margin-top: 7px;'));
            }
            return;
        }
        for (const event of events.slice(0, 5)) {
            const allDay = event.date.getHours() === 0 && event.date.getMinutes() === 0 &&
                event.end.getHours() === 0 && event.end.getMinutes() === 0;
            const time = allDay ? 'All day' : event.date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
            this._eventsList.add_child(new St.Label({ text: `${time} · ${event.summary}`, style: 'color: #cbd0da; font-size: 11px; margin-top: 5px;' }));
        }
    }

    _refreshBattery() {
        if (!this._batteryLabel || !this._settings?.get_boolean('show-battery')) {
            if (this._batteryLabel)
                this._batteryLabel.hide();
            return;
        }
        Gio.DBus.system.call(
            'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice',
            'org.freedesktop.DBus.Properties',
            'GetAll',
            new GLib.Variant('(s)', ['org.freedesktop.UPower.Device']),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (connection, result) => {
                if (!this._batteryLabel || !this._settings?.get_boolean('show-battery'))
                    return;
                try {
                    const properties = connection.call_finish(result).deep_unpack()[0];
                    if (properties.IsPresent && !this._unpack(properties.IsPresent)) {
                        this._batteryLabel.hide();
                        return;
                    }
                    const percentage = Math.round(this._unpack(properties.Percentage));
                    const state = this._unpack(properties.State);
                    const stateText = state === 1 || state === 5 ? 'Charging' : state === 4 ? 'Fully charged' : 'On battery';
                    this._batteryLabel.set_text(`Battery ${percentage}% · ${stateText}`);
                    this._batteryLabel.show();
                } catch (_error) {
                    this._batteryLabel.set_text('Battery unavailable');
                }
            }
        );
    }

    _toggleDoNotDisturb() {
        this._notificationSettings.set_boolean(
            'show-banners', !this._notificationSettings.get_boolean('show-banners')
        );
        this._refreshDoNotDisturbButton();
    }

    _refreshDoNotDisturbButton() {
        if (!this._doNotDisturbButton)
            return;
        const enabled = !this._notificationSettings.get_boolean('show-banners');
        this._doNotDisturbButton.get_child().set_text(`Do Not Disturb: ${enabled ? 'On' : 'Off'}`);
    }

    _toggleFocusTimer() {
        if (this._focusTimerId) {
            GLib.Source.remove(this._focusTimerId);
            this._focusTimerId = null;
            this._focusRemaining = Math.max(0, this._focusEndTime - Math.floor(GLib.get_monotonic_time() / 1000000));
            this._focusEndTime = null;
            this._focusPaused = true;
            this._refreshFocusButton(this._focusRemaining);
            return;
        }
        const configuredMinutes = Number(this._settings.get_int('focus-duration'));
        const savedRemaining = Number(this._focusRemaining);
        const duration = Number.isFinite(savedRemaining) && savedRemaining > 0 ? savedRemaining :
            (Number.isFinite(configuredMinutes) && configuredMinutes > 0 ? configuredMinutes : 25) * 60;
        this._focusRemaining = duration;
        if (!Number.isFinite(this._focusSessionDuration) || this._focusSessionDuration <= 0)
            this._focusSessionDuration = Math.ceil(duration / 60);
        this._focusPaused = false;
        this._focusEndTime = Math.floor(GLib.get_monotonic_time() / 1000000) + duration;
        this._focusTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            const remaining = Number(this._focusEndTime) - Math.floor(GLib.get_monotonic_time() / 1000000);
            if (!Number.isFinite(remaining)) {
                this._resetFocusTimer();
                return GLib.SOURCE_REMOVE;
            }
            if (remaining <= 0) {
                this._focusTimerId = null;
                this._focusEndTime = null;
                this._focusRemaining = null;
                this._focusPaused = false;
                if (Main.notify)
                    Main.notify('Focus session complete', `Your ${this._focusSessionDuration}-minute session has ended.`);
                this._focusSessionDuration = null;
                this._refreshFocusButton();
                return GLib.SOURCE_REMOVE;
            }
            this._refreshFocusButton(remaining);
            return GLib.SOURCE_CONTINUE;
        });
        this._refreshFocusButton(duration);
    }

    _resetFocusTimer() {
        if (this._focusTimerId)
            GLib.Source.remove(this._focusTimerId);
        this._focusTimerId = null;
        this._focusEndTime = null;
        this._focusRemaining = null;
        this._focusPaused = false;
        this._focusSessionDuration = null;
        this._refreshFocusButton();
    }

    _refreshFocusButton(remaining = null) {
        if (!this._focusButton)
            return;
        if (remaining === null && this._focusEndTime)
            remaining = Math.max(0, this._focusEndTime - Math.floor(GLib.get_monotonic_time() / 1000000));
        else if (remaining === null && this._focusRemaining !== null)
            remaining = this._focusRemaining;
        if (remaining !== null && !Number.isFinite(Number(remaining))) {
            this._resetFocusTimer();
            return;
        }
        const label = remaining === null
            ? `Start focus · ${this._settings.get_int('focus-duration')}m`
            : `${this._focusPaused ? 'Resume' : 'Pause'} · ${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
        this._focusButton.get_child().set_text(label);
    }

    _cyclePlayer() {
        if (this._playerNames.length < 2)
            return;
        const currentIndex = this._playerNames.indexOf(this._preferredPlayer);
        this._preferredPlayer = this._playerNames[(currentIndex + 1) % this._playerNames.length];
        this._manualPlayerSelection = true;
        this._checkMediaPlayback();
    }

    _setMediaPlaying(playing) {
        if (!this._waveform)
            return;
        this._mediaPlaying = playing;
        this._waveform.visible = playing;
        if (playing && !this._waveTimer) {
            this._waveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 110, () => this._animateWaveform());
        } else if (!playing && this._waveTimer) {
            GLib.Source.remove(this._waveTimer);
            this._waveTimer = null;
        }
    }

    _animateWaveform() {
        if (!this._mediaPlaying || !this._waveBars) {
            this._waveTimer = null;
            return GLib.SOURCE_REMOVE;
        }
        if (this._settings.get_boolean('reduce-motion')) {
            this._waveBars.forEach(bar => bar.set_size(3, 6));
            this._waveTimer = null;   // static bars: no timer needed
            return GLib.SOURCE_REMOVE;
        }
        const t = GLib.get_monotonic_time() / 1000000;
        this._waveBars.forEach((bar, index) => {
            const wave = (Math.sin(t * 6 + index * 1.15) + 1) / 2;
            bar.set_size(3, 4 + Math.round(wave * 12));
        });
        return GLib.SOURCE_CONTINUE;
    }

    _refreshClock() {
        if (this._timeLabel)
            this._timeLabel.set_text(this._formatTime());
        if (this._cardTime)
            this._cardTime.set_text(this._formatTime());
        if (this._cardDate) {
            const selected = GLib.DateTime.new_local(
                this._calendarYear, this._calendarMonth, this._selectedDay, 12, 0, 0
            );
            this._cardDate.set_text(selected.format('%A, %B %-e'));
        }
    }

    _formatTime() {
        const format = this._settings?.get_string('clock-format') === '12h' ? '%I:%M %p' : '%H:%M';
        return GLib.DateTime.new_now_local().format(format);
    }

    _toggleCard() {
        if (this._card) {
            this._removeCard();
            return;
        }
        this._closeNotifications();
        this._closeClipboardHistory();

        const today = GLib.DateTime.new_now_local();
        this._calendarYear = today.get_year();
        this._calendarMonth = today.get_month();
        this._selectedDay = today.get_day_of_month();
        this._card = new St.BoxLayout({
            vertical: false,
            reactive: true,
            can_focus: true,
            style: 'background-color: rgba(8,10,14,0.84); background-gradient-direction: vertical; background-gradient-start: rgba(18,20,26,0.88); background-gradient-end: rgba(5,6,9,0.88); border: 1px solid rgba(255,255,255,0.16); border-radius: 22px; padding: 22px; box-shadow: 0 12px 36px rgba(0,0,0,0.42);'
        });
        this._card.set_size(this._cardWidth, CARD_HEIGHT);
        this._applyAppearance();

        const clockColumn = new St.BoxLayout({
            vertical: true,
            style: 'min-width: 168px; padding-right: 22px; border-right: 1px solid rgba(255,255,255,0.10);'
        });
        const clockCaption = new St.Label({
            text: 'LOCAL TIME',
            style: 'color: #858c9b; font-size: 10px; font-weight: 700; letter-spacing: 1px;'
        });
        this._cardTime = new St.Label({
            text: '',
            style: 'color: #f5f6fa; font-size: 36px; font-weight: 700; margin-top: 10px;'
        });
        this._cardDate = new St.Label({
            text: '',
            style: 'color: #aeb3c0; font-size: 12px; margin-top: 2px;'
        });
        clockColumn.add_child(clockCaption);
        clockColumn.add_child(this._cardTime);
        clockColumn.add_child(this._cardDate);
        this._batteryLabel = new St.Label({
            text: 'Battery…',
            visible: this._settings.get_boolean('show-battery'),
            style: 'color: #929aaa; font-size: 10px; margin-top: 7px;'
        });
        clockColumn.add_child(this._batteryLabel);
        this._refreshBattery();
        clockColumn.add_child(new St.Widget({ y_expand: true }));
        clockColumn.add_child(this._makeButton('Today', 124, () => {
            const current = GLib.DateTime.new_now_local();
            this._calendarYear = current.get_year();
            this._calendarMonth = current.get_month();
            this._selectedDay = current.get_day_of_month();
            this._refreshClock();
            this._renderCalendar();
        }, 'background-color: rgba(255,255,255,0.09); border-radius: 12px; color: #e9ebf2;'));
        this._notificationsButton = this._makeButton(this._notificationButtonLabel(), 124, () => {
            this._toggleNotifications();
        }, 'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;');
        clockColumn.add_child(this._notificationsButton);
        clockColumn.add_child(this._makeButton('Clipboard history', 124,
            () => this._toggleClipboardHistory(),
            'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;'));
        clockColumn.add_child(this._makeButton('Lock', 124, () => {
            if (Main.screenShield && typeof Main.screenShield.lock === 'function')
                Main.screenShield.lock(true);
        }, 'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;'));
        this._sleepButton = this._makeButton('Sleep', 124, () => this._confirmSleep(),
            'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;');
        clockColumn.add_child(this._sleepButton);
        this._doNotDisturbButton = this._makeButton('Do Not Disturb: Off', 124,
            () => this._toggleDoNotDisturb(),
            'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;');
        clockColumn.add_child(this._doNotDisturbButton);
        this._focusButton = this._makeButton('Start focus', 124,
            () => this._toggleFocusTimer(),
            'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;');
        this._focusResetButton = this._makeButton('↺', 34,
            () => this._resetFocusTimer(),
            'background-color: rgba(255,255,255,0.06); border-radius: 10px; color: #c5cad4; margin-left: 5px; margin-top: 8px;');
        const focusRow = new St.BoxLayout({ vertical: false });
        focusRow.add_child(this._focusButton);
        focusRow.add_child(this._focusResetButton);
        clockColumn.add_child(focusRow);
        this._refreshDoNotDisturbButton();
        this._refreshFocusButton();

        this._card.add_child(clockColumn);
        this._calendarColumn = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_expand: true,
            style: 'padding-left: 20px;'
        });
        this._calendarScroll = new St.ScrollView({
            x_expand: true,
            y_expand: true,
            enable_mouse_scrolling: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL,
            child: this._calendarColumn,
        });
        this._card.add_child(this._calendarScroll);
        this._eventSource = new DBusEventSource();
        this._calendarEvents = [];
        this._eventChangedId = this._eventSource.connect('changed', () => {
            const begin = new Date(this._calendarYear, this._calendarMonth - 1, 1);
            const end = new Date(this._calendarYear, this._calendarMonth, 1);
            this._calendarEvents = this._eventSource.getEvents(begin, end);
            this._renderCalendar();
        });
        this._eventsList = new St.BoxLayout({ vertical: true });
        this._mediaPanel = new St.BoxLayout({
            vertical: true,
            style: 'padding: 0 0 10px 0; border-bottom: 1px solid rgba(255,255,255,0.10); margin-bottom: 8px;'
        });
        const mediaHeader = new St.BoxLayout({ vertical: false, x_expand: true });
        const mediaText = new St.BoxLayout({ vertical: true, x_expand: true, style: 'min-width: 120px;' });
        this._trackTitle = new St.Label({
            text: 'Nothing playing',
            style: 'color: #f1f3f8; font-size: 12px; font-weight: 700; max-width: 190px;'
        });
        this._trackArtist = new St.Label({
            text: 'Start playback in any app',
            style: 'color: #9aa2b1; font-size: 10px; margin-top: 3px; max-width: 190px;'
        });
        mediaText.add_child(this._trackTitle);
        mediaText.add_child(this._trackArtist);
        this._albumArt = new St.Bin({
            width: 56,
            height: 56,
            style: 'background-color: rgba(255,255,255,0.08); border-radius: 10px; margin-right: 9px;'
        });
        this._albumArt.set_child(new St.Icon({ icon_name: 'audio-x-generic-symbolic', icon_size: 26,
            style: 'color: #aab3c2;' }));
        mediaHeader.add_child(this._albumArt);
        mediaHeader.add_child(mediaText);
        this._playerSelectButton = this._makeButton('Switch player', 92, () => this._cyclePlayer(),
            'background-color: rgba(255,255,255,0.06); border-radius: 10px; color: #9aa2b1; margin-left: 6px;');
        this._playerSelectButton.visible = this._playerNames.length > 1;
        this._playerSelectButton.set_size(92, 34);
        mediaHeader.add_child(this._playerSelectButton);
        this._mediaPanel.add_child(mediaHeader);
        const mediaControls = new St.BoxLayout({ vertical: false, x_align: Clutter.ActorAlign.CENTER, style: 'margin-top: 6px;' });
        mediaControls.add_child(this._makeButton('‹', 30, () => this._callPlayer('Previous'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;'));
        mediaControls.add_child(this._makeButton('−10', 36, () => this._seekPlayer(-10),
            'background-color: rgba(255,255,255,0.06); border-radius: 10px; color: #c5cad4; margin-left: 4px;'));
        this._playPauseButton = this._makeButton('▶', 34, () => this._callPlayer('PlayPause'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;');
        mediaControls.add_child(this._playPauseButton);
        mediaControls.add_child(this._makeButton('+10', 36, () => this._seekPlayer(10),
            'background-color: rgba(255,255,255,0.06); border-radius: 10px; color: #c5cad4; margin-left: 4px;'));
        mediaControls.add_child(this._makeButton('›', 30, () => this._callPlayer('Next'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;'));
        this._mediaPanel.add_child(mediaControls);
        const progressRow = new St.BoxLayout({ vertical: false, y_align: Clutter.ActorAlign.CENTER, style: 'margin-top: 6px; spacing: 6px;' });
        this._trackPosition = new St.Label({ text: '0:00', style: 'color: #818898; font-size: 9px;' });
        this._trackDuration = new St.Label({ text: '0:00', style: 'color: #818898; font-size: 9px;' });
        this._trackProgress = new St.Widget({ x_expand: true, y_expand: false, y_align: Clutter.ActorAlign.CENTER, style: 'height: 2px; min-height: 2px; max-height: 2px; background-color: rgba(255,255,255,0.20); border-radius: 1px; padding: 0; margin: 0; border-width: 0;' });
        this._trackProgress.set_size(180, 2);
        this._trackProgressFill = new St.Widget({ y_expand: false, style: `height: 2px; min-height: 2px; max-height: 2px; background-color: ${this._settings.get_string('accent-color')}; border-radius: 1px; padding: 0; margin: 0; border-width: 0;` });
        this._trackProgressFill.set_size(0, 2);
        this._trackProgress.add_child(this._trackProgressFill);
        progressRow.add_child(this._trackPosition);
        progressRow.add_child(this._trackProgress);
        progressRow.add_child(this._trackDuration);
        this._mediaPanel.add_child(progressRow);
        const audioRow = new St.BoxLayout({ vertical: false, y_align: Clutter.ActorAlign.CENTER, style: 'margin-top: 8px; spacing: 8px;' });
        audioRow.add_child(new St.Icon({ icon_name: 'audio-volume-high-symbolic', icon_size: 14, style: 'color: #aeb6c4;' }));
        this._volumeSlider = new Slider(0);
        this._volumeSlider.connect('notify::value', () => {
            if (!this._volumeSink || this._updatingVolumeSlider)
                return;
            const volume = this._volumeSlider.value * this._mixerControl.get_vol_max_norm();
            this._volumeSink.volume = volume;
            if (volume > 0 && this._volumeSink.is_muted)
                this._volumeSink.change_is_muted(false);
            this._volumeSink.push_volume();
        });
        audioRow.add_child(this._volumeSlider);
        audioRow.add_child(this._makeButton('Output', 58,
            () => this._launchApp('gnome-sound-panel.desktop', 'GNOME Sound settings'),
         'background-color: rgba(255,255,255,0.07); border-radius: 9px; color: #c5cad4;'));
        this._mediaPanel.add_child(audioRow);
        const queueButton = this._makeButton('Queue', 62, () => this._toggleQueue(),
            'background-color: rgba(255,255,255,0.07); border-radius: 9px; color: #c5cad4; margin-top: 6px;');
        this._mediaPanel.add_child(queueButton);
        this._queueList = new St.BoxLayout({ vertical: true, visible: false, style: 'margin-top: 5px;' });
        this._mediaPanel.add_child(this._queueList);
        this._syncVolumeSlider();
        this._calendarColumn.insert_child_at_index(this._mediaPanel, 0);
        this._refreshClock();
        this._renderCalendar();
        this._checkMediaPlayback();
        this._startMediaProgressPoll();

        if (this._settings.get_boolean('dismiss-on-outside-click')) {
            this._backdrop = new St.Widget({
                name: 'notchbar-dismiss-backdrop',
                reactive: true,
                can_focus: false,
                style: 'background-color: rgba(0,0,0,0.001);'
            });
            this._backdrop.set_size(global.stage.get_width(), global.stage.get_height());
            this._backdrop.connect('button-release-event', () => {
                this._removeCard();
                return Clutter.EVENT_STOP;
            });
            Main.layoutManager.addTopChrome(this._backdrop, { affectsStruts: false });
        }
        Main.layoutManager.addTopChrome(this._card, {
            affectsStruts: false,
            trackFullscreen: true
        });
        this._card.connect('key-press-event', (_actor, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._removeCard();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._card.grab_key_focus();
        this._positionCard();
    }

    _applyAppearance() {
        if (!this._card)
            return;
        const highContrast = this._settings.get_string('appearance') === 'high-contrast';
        const compact = this._settings.get_boolean('compact-mode');
        const background = highContrast ? 'rgba(0,0,0,0.98)' : 'rgba(8,10,14,0.84)';
        const border = highContrast ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.16)';
        const padding = compact ? 14 : 22;
        const height = compact ? 460 : CARD_HEIGHT;
        const monitor = Main.layoutManager.primaryMonitor;
        const monitorWidth = monitor?.width ?? global.stage.get_width();
        const monitorHeight = monitor?.height ?? global.stage.get_height();
        const width = Math.max(320, Math.min(this._cardWidth, monitorWidth - 24));
        const availableHeight = Math.max(300, monitorHeight - 48);
        this._card.set_size(width, Math.min(height, availableHeight));
        const glass = this._settings.get_string('appearance') === 'high-contrast'
            ? `background-color: ${background};` : 'background-color: rgba(8,10,14,0.58); background-gradient-direction: vertical; background-gradient-start: rgba(0,0,0,0.88); background-gradient-end: rgba(8,10,14,0.62);';
        this._card.set_style(`${glass} border: 1px solid ${border}; border-radius: 22px; padding: ${padding}px; box-shadow: 0 12px 36px rgba(0,0,0,0.42);`);
        this._positionCard();
    }

    _syncOutsideClickHandler() {
        if (!this._card)
            return;
        this._removeCard();
        this._toggleCard();
    }

    _makeButton(labelText, width, callback, style) {
        const button = new St.Button({ reactive: true, can_focus: true, style });
        button.set_size(width, 34);
        button.set_child(new St.Label({
            text: labelText,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'font-size: 12px; font-weight: 600;'
        }));
        button.connect('clicked', callback);
        return button;
    }

    _renderCalendar() {
        if (!this._calendarColumn)
            return;
        if (this._calendarArea) {
            this._calendarColumn.remove_child(this._calendarArea);
            this._calendarArea.destroy();
        }

        this._calendarArea = new St.BoxLayout({ vertical: true, style: 'margin-top: 14px;' });
        this._calendarColumn.add_child(this._calendarArea);

        const monthStart = GLib.DateTime.new_local(
            this._calendarYear, this._calendarMonth, 1, 12, 0, 0
        );
        const monthEnd = monthStart.add_months(1).add_days(-1);
        const rangeBegin = new Date(this._calendarYear, this._calendarMonth - 1, 1);
        const rangeEnd = new Date(this._calendarYear, this._calendarMonth, 1);
        this._eventSource?.requestRange(rangeBegin, rangeEnd);
        this._calendarEvents = this._eventSource?.getEvents(rangeBegin, rangeEnd) ?? [];
        const eventDays = this._getCalendarEventDays();
        const daysInMonth = monthEnd.get_day_of_month();
        // Shell.util_get_week_start(): 0 = Sunday ... 6 = Saturday, from the user's locale.
        const weekStart = Shell.util_get_week_start();
        const offset = ((monthStart.get_day_of_week() % 7) - weekStart + 7) % 7;

        const header = new St.BoxLayout({ vertical: false, y_align: Clutter.ActorAlign.CENTER });
        header.add_child(this._makeButton('‹', 34, () => this._shiftMonth(-1),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2;'));
        const monthLabel = new St.Label({
            text: monthStart.format('%B %Y'),
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'color: #f1f3f8; font-size: 15px; font-weight: 700;'
        });
        header.add_child(monthLabel);
        header.add_child(this._makeButton('›', 34, () => this._shiftMonth(1),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2;'));
        this._calendarArea.add_child(header);

        const compact = this._settings.get_boolean('compact-mode');
        const cellWidth = Math.max(32, Math.floor((this._card.get_width() - (compact ? 28 : 44) - 168 - 22 - 20 - 16) / 7));
        const weekdays = new St.BoxLayout({ vertical: false, style: 'margin-top: 8px; margin-bottom: 3px;' });
        for (let i = 0; i < 7; i++) {
            // 2024-01-07 was a Sunday, so day 7 + n is weekday n with 0 = Sunday.
            const dayName = GLib.DateTime.new_local(2024, 1, 7 + ((weekStart + i) % 7), 12, 0, 0).format('%a');
            weekdays.add_child(new St.Label({
                text: dayName,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: `color: #818898; font-size: 10px; font-weight: 600; width: ${cellWidth}px;`
            }));
        }
        this._calendarArea.add_child(weekdays);

        let dayNumber = 1;
        const weekCount = Math.ceil((offset + daysInMonth) / 7);
        for (let week = 0; week < weekCount; week++) {
            const row = new St.BoxLayout({ vertical: false });
            for (let weekday = 0; weekday < 7; weekday++) {
                const cell = week * 7 + weekday;
                const day = cell - offset + 1;
                if (day < 1 || day > daysInMonth) {
                    const blank = new St.Widget();
                    blank.set_size(cellWidth, 30);
                    row.add_child(blank);
                    continue;
                }

                dayNumber = day;
                const today = GLib.DateTime.new_now_local();
                const selected = day === this._selectedDay;
                const isToday = day === today.get_day_of_month() &&
                    this._calendarMonth === today.get_month() &&
                    this._calendarYear === today.get_year();
                let style = 'background-color: transparent; border-radius: 12px; color: #d7dbe4;';
                if (selected)
                    style = `background-color: ${this._settings.get_string('accent-color')}; border-radius: 12px; color: #ffffff;`;
                else if (isToday)
                    style = 'background-color: rgba(52,120,246,0.22); border-radius: 12px; color: #8db4ff;';

                const dayButton = this._makeButton(String(dayNumber), cellWidth, () => {
                    this._selectedDay = day;
                    this._refreshClock();
                    this._renderCalendar();
                }, style);
                dayButton.set_size(cellWidth, 30);
                if (eventDays.has(`${this._calendarYear}-${this._calendarMonth}-${day}`)) {
                    const cellContent = new St.BoxLayout({ vertical: true, x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 1px;' });
                    cellContent.add_child(new St.Label({ text: String(day),
                        x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
                        style: 'font-size: 12px; font-weight: 600;' }));
                    cellContent.add_child(new St.Widget({ x_align: Clutter.ActorAlign.CENTER,
                        style: `background-color: ${selected ? '#ffffff' : this._settings.get_string('accent-color')}; border-radius: 3px;`, width: 4, height: 4 }));
                    dayButton.set_child(cellContent);
                }
                row.add_child(dayButton);
            }
            this._calendarArea.add_child(row);
        }
        if (this._eventsList) {
            const parent = this._eventsList.get_parent();
            if (parent)
                parent.remove_child(this._eventsList);
            this._calendarColumn.add_child(this._eventsList);
        }
        this._updateUpcomingEvents();
    }

    _getCalendarEventDays() {
        const days = new Set();
        for (const event of this._calendarEvents ?? []) {
            const cursor = new Date(event.date);
            cursor.setHours(0, 0, 0, 0);
            const last = new Date(event.end);
            if (last.getHours() === 0 && last.getMinutes() === 0 && last.getSeconds() === 0)
                last.setDate(last.getDate() - 1);
            last.setHours(0, 0, 0, 0);
            for (let count = 0; cursor <= last && count < 32; count++) {
                days.add(`${cursor.getFullYear()}-${cursor.getMonth() + 1}-${cursor.getDate()}`);
                cursor.setDate(cursor.getDate() + 1);
            }
        }
        return days;
    }

    _shiftMonth(amount) {
        const current = GLib.DateTime.new_local(
            this._calendarYear, this._calendarMonth, 1, 12, 0, 0
        ).add_months(amount);
        this._calendarYear = current.get_year();
        this._calendarMonth = current.get_month();
        const daysInMonth = current.add_months(1).add_days(-1).get_day_of_month();
        this._selectedDay = Math.min(this._selectedDay, daysInMonth);
        this._refreshClock();
        this._renderCalendar();
    }

    _confirmSleep() {
        if (this._sleepButtonArmed) {
            if (this._sleepConfirmTimer) {
                GLib.Source.remove(this._sleepConfirmTimer);
                this._sleepConfirmTimer = null;
            }
            this._sleepButtonArmed = false;
            this._sleepButton?.get_child()?.set_text('Sleep');
            Gio.DBus.system.call(
                'org.freedesktop.login1',
                '/org/freedesktop/login1',
                'org.freedesktop.login1.Manager',
                'Suspend',
                new GLib.Variant('(b)', [false]),
                new GLib.VariantType('()'),
                Gio.DBusCallFlags.NONE,
                -1,
                null,
                (_connection, result) => {
                    try {
                        Gio.DBus.system.call_finish(result);
                    } catch (error) {
                        logError(error, 'NotchBar could not suspend the system');
                    }
                }
            );
            return;
        }

        this._sleepButtonArmed = true;
        this._sleepButton?.get_child()?.set_text('Tap again to sleep');
        this._sleepConfirmTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this._sleepConfirmTimer = null;
            this._sleepButtonArmed = false;
            this._sleepButton?.get_child()?.set_text('Sleep');
            return GLib.SOURCE_REMOVE;
        });
    }

    _positionNotch() {
        if (!this._notch)
            return;
        this._closeClipboardHistory();
        this._closeNotifications();
        this._backdrop?.set_size(global.stage.get_width(), global.stage.get_height());
        this._positionCard();
    }

    _positionCard() {
        if (!this._card || !this._notch)
            return;

        const [notchX, notchY] = this._notch.get_transformed_position();
        const notchWidth = this._notch.get_width();
        const monitor = Main.layoutManager.primaryMonitor;
        const monitorX = monitor?.x ?? 0;
        const monitorY = monitor?.y ?? 0;
        const stageWidth = monitor?.width ?? global.stage.get_width();
        const cardWidth = this._card.get_width() || this._cardWidth;
        const desiredX = notchX + (notchWidth - cardWidth) / 2;
        const x = Math.max(monitorX + 8, Math.min(monitorX + stageWidth - cardWidth - 8, desiredX));
        const desiredY = notchY + this._notch.get_height() + 8;
        const stageHeight = monitor?.height ?? global.stage.get_height();
        const y = Math.min(desiredY, Math.max(monitorY + 8, monitorY + stageHeight - this._card.get_height() - 8));
        this._card.set_position(Math.round(x), Math.round(y));
    }

    _removeCard() {
        if (!this._card)
            return;

        if (this._sleepConfirmTimer) {
            GLib.Source.remove(this._sleepConfirmTimer);
            this._sleepConfirmTimer = null;
        }
        this._sleepButtonArmed = false;
        this._stopMediaProgressPoll();
        if (this._backdrop) {
            Main.layoutManager.removeChrome(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }
        Main.layoutManager.removeChrome(this._card);
        this._card.destroy();
        this._card = null;
        this._calendarColumn = null;
        this._calendarArea = null;
        this._albumArt = null;
        this._lastAlbumArtUrl = null;
        this._cardTime = null;
        this._cardDate = null;
        this._trackTitle = null;
        this._trackArtist = null;
        this._trackPosition = null;
        this._trackDuration = null;
        this._trackProgress = null;
        this._trackProgressFill = null;
        this._playPauseButton = null;
        this._playerSelectButton = null;
        this._mediaPanel = null;
        this._calendarScroll = null;
        this._queueList = null;
        this._volumeSlider = null;
        this._volumeSink = null;
        for (const [sink, id] of this._volumeSinkSignals ?? [])
            sink.disconnect(id);
        this._volumeSinkSignals = [];
        if (this._eventSource) {
            if (this._eventChangedId)
                this._eventSource.disconnect(this._eventChangedId);
            this._eventSource.destroy();
            this._eventSource = null;
            this._eventChangedId = null;
        }
        this._eventsList = null;
        this._batteryLabel = null;
        this._notificationsButton = null;
        this._doNotDisturbButton = null;
        this._focusButton = null;
        this._focusResetButton = null;
        this._sleepButton = null;
    }

    disable() {
        this._enabled = false;
        for (const timer of [this._clockTimer, this._mediaPollTimer, this._mediaCheckTimer, this._waveTimer, this._sleepConfirmTimer, this._batteryTimer, this._focusTimerId]) {
            if (timer)
                GLib.Source.remove(timer);
        }
        this._clockTimer = null;
        this._mediaPollTimer = null;
        this._mediaCheckTimer = null;
        this._waveTimer = null;
        this._sleepConfirmTimer = null;
        this._batteryTimer = null;
        this._focusTimerId = null;
        this._focusEndTime = null;
        this._focusRemaining = null;
        this._focusPaused = false;
        this._focusSessionDuration = null;
        this._clipboardItems = [];
        for (const id of this._mediaSignalIds ?? [])
            Gio.DBus.session.signal_unsubscribe(id);
        this._mediaSignalIds = [];
        if (this._selection && this._selectionChangedId)
            this._selection.disconnect(this._selectionChangedId);
        this._selectionChangedId = null;
        this._selection = null;
        this._lastNotchArtUrl = null;
        this._manualPlayerSelection = false;
        this._scrollAccum = 0;
        this._lastScrollSkip = 0;
        this._clipboardLastText = null;
        Main.wm.removeKeybinding('toggle-panel');
        Main.wm.removeKeybinding('clipboard-history-shortcut');
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        if (this._mixerDefaultSinkId && this._mixerControl) {
            this._mixerControl.disconnect(this._mixerDefaultSinkId);
            this._mixerDefaultSinkId = null;
        }
        for (const [sink, id] of this._volumeSinkSignals ?? [])
            sink.disconnect(id);
        this._volumeSinkSignals = [];
        if (this._notificationChangedId) {
            this._notificationSettings.disconnect(this._notificationChangedId);
            this._notificationChangedId = null;
        }
        this._stopMonitoringNotificationCount();
        if (this._monitorChangedId) {
            Main.layoutManager.disconnect(this._monitorChangedId);
            this._monitorChangedId = null;
        }

        this._removeCard();
        this._closeClipboardHistory();
        this._closeNotifications();
        if (this._notch) {
            if (this._notch.get_parent())
                this._notch.get_parent().remove_child(this._notch);
            this._notch.destroy();
            this._notch = null;
        }

        if (this._dateMenuContainer && this._dateMenuParent) {
            const currentParent = this._dateMenuContainer.get_parent();
            if (currentParent)
                currentParent.remove_child(this._dateMenuContainer);
            this._dateMenuParent.insert_child_at_index(
                this._dateMenuContainer,
                Math.min(this._dateMenuIndex, this._dateMenuParent.get_children().length)
            );
            this._dateMenuContainer.show();
        }
        this._timeLabel = null;
        this._waveBars = null;
        this._waveform = null;
        this._sleepButton = null;
        this._dateMenuContainer = null;
        this._dateMenuParent = null;
        this._centerBox = null;
        this._settings = null;
        this._notificationSettings = null;
        this._mediaPollTimer = null;
    }
}
