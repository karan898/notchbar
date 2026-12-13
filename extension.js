// SPDX-License-Identifier: GPL-3.0-or-later
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const NOTCH_WIDTH = 196;
const NOTCH_HEIGHT = 28;
const CARD_WIDTH = 540;
const CARD_HEIGHT = 430;

export default class NotchBarExtension extends Extension {
    enable() {
        this._enabled = true;
        this._preferredPlayer = null;
        this._playerNames = [];
        this._notch = new St.Button({
            name: 'notchbar-indicator',
            reactive: true,
            can_focus: true,
            style: 'background-color: #050608; border-radius: 0 0 15px 15px;'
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
        this._waveform = new St.BoxLayout({
            vertical: false,
            visible: false,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 3px; margin-right: 12px;'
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
        this._clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            this._refreshClock();
            return GLib.SOURCE_CONTINUE;
        });
        this._mediaPollTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            this._checkMediaPlayback();
            return GLib.SOURCE_CONTINUE;
        });
        this._waveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 110, () => {
            this._animateWaveform();
            return GLib.SOURCE_CONTINUE;
        });
        this._checkMediaPlayback();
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
                    const players = names.filter(name => name.startsWith('org.mpris.MediaPlayer2.'));
                    this._playerNames = players;
                    if (players.length === 0) {
                        this._preferredPlayer = null;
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
                                    states.push({ player, status, metadata });
                                } catch (_error) {
                                    // A player may disappear while the poll is in flight.
                                }
                                remaining--;
                                if (remaining === 0 && this._enabled) {
                                    const preferred = states.find(item => item.player === this._preferredPlayer);
                                    const current = preferred ??
                                        states.find(item => item.status === 'Playing') ?? states[0];
                                    if (current)
                                        this._preferredPlayer = current.player;
                                    this._setNowPlaying(current?.player ?? null,
                                        current?.status ?? 'Stopped', current?.metadata ?? {});
                                }
                            }
                        );
                    }
                } catch (_error) {
                    if (this._enabled)
                        this._setNowPlaying(null, 'Stopped', {});
                }
            }
        );
    }

    _unpack(value) {
        while (value instanceof GLib.Variant)
            value = value.deep_unpack();
        return value;
    }

    _setNowPlaying(player, status, metadata) {
        this._setMediaPlaying(status === 'Playing');
        this._currentTrack = {
            player,
            status,
            title: this._unpack(metadata['xesam:title']) || '',
            artist: this._unpack(metadata['xesam:artist']) || [],
        };
        if (this._trackTitle) {
            this._trackTitle.set_text(this._currentTrack.title ||
                (status === 'Playing' ? 'Playing media' : 'Nothing playing'));
            const artists = Array.isArray(this._currentTrack.artist)
                ? this._currentTrack.artist.join(', ')
                : this._currentTrack.artist;
            this._trackArtist.set_text(artists || (player ? this._playerLabel(player) : 'Start playback in any app'));
            this._playPauseButton?.get_child()?.set_text(status === 'Playing' ? 'Ⅱ' : '▶');
            this._playerSelectButton?.get_child()?.set_text(
                player ? `${this._playerLabel(player)}  ›` : 'Select player'
            );
        }
    }

    _playerLabel(busName) {
        if (!busName)
            return 'Player';
        return busName.replace('org.mpris.MediaPlayer2.', '').split('.')[0]
            .replace(/[-_]/g, ' ');
    }

    _callPlayer(method) {
        const player = this._preferredPlayer;
        if (!player)
            return;
        Gio.DBus.session.call(
            player,
            '/org/mpris/MediaPlayer2',
            'org.mpris.MediaPlayer2.Player',
            method,
            null,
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

    _cyclePlayer() {
        if (this._playerNames.length < 2)
            return;
        const currentIndex = this._playerNames.indexOf(this._preferredPlayer);
        this._preferredPlayer = this._playerNames[(currentIndex + 1) % this._playerNames.length];
        this._checkMediaPlayback();
    }

    _setMediaPlaying(playing) {
        if (!this._waveform)
            return;
        this._mediaPlaying = playing;
        this._waveform.visible = playing;
    }

    _animateWaveform() {
        if (!this._mediaPlaying || !this._waveBars)
            return GLib.SOURCE_CONTINUE;
        const t = GLib.get_monotonic_time() / 1000000;
        this._waveBars.forEach((bar, index) => {
            const wave = (Math.sin(t * 6 + index * 1.15) + 1) / 2;
            bar.set_size(3, 4 + Math.round(wave * 12));
        });
        return GLib.SOURCE_CONTINUE;
    }

    _refreshClock() {
        const now = GLib.DateTime.new_now_local();
        if (this._timeLabel)
            this._timeLabel.set_text(now.format('%H:%M'));
        if (this._cardTime)
            this._cardTime.set_text(now.format('%H:%M'));
        if (this._cardDate) {
            const selected = GLib.DateTime.new_local(
                this._calendarYear, this._calendarMonth, this._selectedDay, 12, 0, 0
            );
            this._cardDate.set_text(selected.format('%A, %B %e'));
        }
    }

    _formatTime() {
        return GLib.DateTime.new_now_local().format('%H:%M');
    }

    _toggleCard() {
        if (this._card) {
            this._removeCard();
            return;
        }

        const today = GLib.DateTime.new_now_local();
        this._calendarYear = today.get_year();
        this._calendarMonth = today.get_month();
        this._selectedDay = today.get_day_of_month();
        this._card = new St.BoxLayout({
            vertical: false,
            reactive: true,
            style: 'background-color: rgba(20, 22, 28, 0.97); border: 1px solid rgba(255,255,255,0.13); border-radius: 22px; padding: 22px;'
        });
        this._card.set_size(CARD_WIDTH, CARD_HEIGHT);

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
        clockColumn.add_child(new St.Widget({ y_expand: true }));
        clockColumn.add_child(this._makeButton('Today', 124, () => {
            const current = GLib.DateTime.new_now_local();
            this._calendarYear = current.get_year();
            this._calendarMonth = current.get_month();
            this._selectedDay = current.get_day_of_month();
            this._refreshClock();
            this._renderCalendar();
        }, 'background-color: rgba(255,255,255,0.09); border-radius: 12px; color: #e9ebf2;'));
        clockColumn.add_child(this._makeButton('Notifications', 124, () => {
            if (Main.messageTray && typeof Main.messageTray.toggle === 'function')
                Main.messageTray.toggle();
        }, 'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;'));
        clockColumn.add_child(this._makeButton('Lock', 124, () => {
            if (Main.screenShield && typeof Main.screenShield.lock === 'function')
                Main.screenShield.lock(true);
        }, 'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;'));
        this._sleepButton = this._makeButton('Sleep', 124, () => this._confirmSleep(),
            'background-color: rgba(255,255,255,0.06); border-radius: 12px; color: #c5cad4; margin-top: 8px;');
        clockColumn.add_child(this._sleepButton);

        this._card.add_child(clockColumn);
        this._calendarColumn = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style: 'padding-left: 20px;'
        });
        this._card.add_child(this._calendarColumn);
        this._mediaPanel = new St.BoxLayout({
            vertical: false,
            style: 'padding: 0 0 12px 0; border-bottom: 1px solid rgba(255,255,255,0.10); margin-bottom: 10px;'
        });
        const mediaText = new St.BoxLayout({ vertical: true, x_expand: true, style: 'min-width: 88px;' });
        this._trackTitle = new St.Label({
            text: 'Nothing playing',
            style: 'color: #f1f3f8; font-size: 12px; font-weight: 700; max-width: 104px;'
        });
        this._trackArtist = new St.Label({
            text: 'Start playback in any app',
            style: 'color: #9aa2b1; font-size: 10px; margin-top: 3px; max-width: 104px;'
        });
        mediaText.add_child(this._trackTitle);
        mediaText.add_child(this._trackArtist);
        this._mediaPanel.add_child(mediaText);
        this._mediaPanel.add_child(this._makeButton('‹', 30, () => this._callPlayer('Previous'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;'));
        this._playPauseButton = this._makeButton('▶', 30, () => this._callPlayer('PlayPause'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;');
        this._mediaPanel.add_child(this._playPauseButton);
        this._mediaPanel.add_child(this._makeButton('›', 30, () => this._callPlayer('Next'),
            'background-color: rgba(255,255,255,0.08); border-radius: 10px; color: #e9ebf2; margin-left: 4px;'));
        this._playerSelectButton = this._makeButton('Player  ›', 70, () => this._cyclePlayer(),
            'background-color: rgba(255,255,255,0.06); border-radius: 10px; color: #9aa2b1; margin-left: 6px;');
        this._playerSelectButton.set_size(70, 34);
        this._mediaPanel.add_child(this._playerSelectButton);
        this._calendarColumn.insert_child_at_index(this._mediaPanel, 0);
        this._refreshClock();
        this._renderCalendar();
        this._checkMediaPlayback();

        this._backdrop = new St.Widget({
            name: 'notchbar-backdrop',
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
        Main.layoutManager.addTopChrome(this._card, {
            affectsStruts: false,
            trackFullscreen: true
        });
        this._positionCard();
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

        this._calendarArea = new St.BoxLayout({ vertical: true });
        this._calendarColumn.add_child(this._calendarArea);

        const monthStart = GLib.DateTime.new_local(
            this._calendarYear, this._calendarMonth, 1, 12, 0, 0
        );
        const monthEnd = monthStart.add_months(1).add_days(-1);
        const daysInMonth = monthEnd.get_day_of_month();
        const offset = monthStart.get_day_of_week() - 1;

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

        const weekdays = new St.BoxLayout({ vertical: false, style: 'margin-top: 16px; margin-bottom: 5px;' });
        for (const dayName of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
            weekdays.add_child(new St.Label({
                text: dayName,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: 'color: #818898; font-size: 10px; font-weight: 600; width: 42px;'
            }));
        }
        this._calendarArea.add_child(weekdays);

        let dayNumber = 1;
        for (let week = 0; week < 6; week++) {
            const row = new St.BoxLayout({ vertical: false });
            for (let weekday = 0; weekday < 7; weekday++) {
                const cell = week * 7 + weekday;
                const day = cell - offset + 1;
                if (day < 1 || day > daysInMonth) {
                    const blank = new St.Widget();
                    blank.set_size(42, 36);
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
                    style = 'background-color: #3478f6; border-radius: 12px; color: #ffffff;';
                else if (isToday)
                    style = 'background-color: rgba(52,120,246,0.22); border-radius: 12px; color: #8db4ff;';

                const dayButton = this._makeButton(String(dayNumber), 42, () => {
                    this._selectedDay = day;
                    this._refreshClock();
                    this._renderCalendar();
                }, style);
                dayButton.set_size(42, 36);
                row.add_child(dayButton);
            }
            this._calendarArea.add_child(row);
        }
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
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._notch)
            return;

        this._positionCard();
    }

    _positionCard() {
        if (!this._card || !this._notch)
            return;

        const [notchX, notchY] = this._notch.get_transformed_position();
        const notchWidth = this._notch.get_width();
        const stageWidth = global.stage.get_width();
        const desiredX = notchX + (notchWidth - CARD_WIDTH) / 2;
        const x = Math.max(12, Math.min(stageWidth - CARD_WIDTH - 12, desiredX));
        const y = notchY + this._notch.get_height() + 8;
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
        if (this._backdrop) {
            Main.layoutManager.removeChrome(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }
        Main.layoutManager.removeChrome(this._card);
        this._card.destroy();
        this._card = null;
        this._cardTime = null;
        this._cardDate = null;
        this._trackTitle = null;
        this._trackArtist = null;
        this._playPauseButton = null;
        this._playerSelectButton = null;
        this._mediaPanel = null;
        this._sleepButton = null;
    }

    disable() {
        this._enabled = false;
        for (const timer of [this._clockTimer, this._mediaPollTimer, this._waveTimer, this._sleepConfirmTimer]) {
            if (timer)
                GLib.Source.remove(timer);
        }
        this._clockTimer = null;
        this._mediaPollTimer = null;
        this._waveTimer = null;
        this._sleepConfirmTimer = null;
        if (this._monitorChangedId) {
            Main.layoutManager.disconnect(this._monitorChangedId);
            this._monitorChangedId = null;
        }

        this._removeCard();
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
    }
}
