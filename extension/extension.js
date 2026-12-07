// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Graphene from 'gi://Graphene';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

const center = Clutter.ActorAlign.CENTER;
const vertical = Clutter.Orientation.VERTICAL;
const normalized = value => (value ?? '').toLowerCase().replace(/\.desktop$|\.exe$|\s*\((wine|proton)\)$/gi, '').replace(/[^\p{L}\p{N}]/gu, '');

const Fader = GObject.registerClass(class Fader extends Slider {
    _moveHandle(_x, y) {
        const travel = this.height - this.handleHeight;
        if (travel > 0)
            this.value = Math.clamp(1 - (y - this.handleHeight / 2) / travel, 0, 1);
    }

    vfunc_key_press_event(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Up || key === Clutter.KEY_Down) {
            this.step(key === Clutter.KEY_Up ? 1 : -1);
            return Clutter.EVENT_STOP;
        }
        return super.vfunc_key_press_event(event);
    }
});

// Allocate the input surface, artwork and peak meter in the same coordinate system.
const FaderSlot = GObject.registerClass(class FaderSlot extends St.Widget {
    vfunc_get_preferred_width() { return [32, 40]; }
    vfunc_get_preferred_height() { return [12, 12]; }
    vfunc_allocate(box) {
        this.set_allocation(box);
        const width = box.get_width(), height = box.get_height();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const [meter, handle, slider] = this.get_children();
        const size = Math.min(12 * scale, height);
        slider.handleHeight = size;
        const travel = height - size;
        const rect = new Clutter.ActorBox();
        const place = (actor, x, y, w, h) => {
            rect.set_origin(x, y);
            rect.set_size(w, h);
            actor.allocate(rect);
        };
        place(meter, width / 2 - scale, size / 2, 2 * scale, travel);
        place(handle, (width - size) / 2, travel * (1 - slider.value), size, size);
        place(slider, 0, 0, width, height);
    }
});

const sharedLaunchers = new Set(['env', 'flatpak', 'snap', 'wine', 'wine64', 'python3', 'electron', 'java', 'sh', 'bash']);
const genericIcons = new Set(['audio-x-generic', 'audio-card', 'application-x-executable', 'multimedia-volume-control']);

function launcher(info) {
    const exe = GLib.path_get_basename(info.get_executable() || 'env');
    return {
        info,
        id: info.get_id(),
        names: [info.get_name(), info.get_string('Name'), info.get_id()].map(normalized),
        windowClass: normalized(info.get_startup_wm_class()),
        executable: sharedLaunchers.has(exe) ? '' : normalized(exe),
    };
}

function identify(stream, apps) {
    const raw = stream.get_name() || stream.get_application_id() || '应用';
    const id = stream.get_application_id() || '';
    const name = normalized(raw);
    const identity = normalized(id);
    const icon = stream.get_icon_name() || '';
    let best = 0;
    let match;
    for (const app of apps) {
        let score = 0;
        if (id && app.id === id.replace(/\.desktop$/, '') + '.desktop') score = 100;
        else if (identity && app.names.includes(identity)) score = 85;
        else if (name && app.names.includes(name)) score = 80;
        else if (name && app.executable === name) score = 70;
        else if (name && app.windowClass === name) score = 65;
        else if (icon && !genericIcons.has(icon) && app.names.includes(normalized(icon))) score = 55;
        if (!score) continue;
        // A Wine helper shortcut can share the main window class. Prefer its main launcher.
        if (app.executable === name + 'wine') score += 4;
        if (app.info.should_show()) score += 1;
        if (score > best) { best = score; match = app; }
    }
    let gicon = match?.info.get_icon();
    if (gicon instanceof Gio.FileIcon && !gicon.get_file().query_exists(null)) gicon = null;
    return {key: match?.id || (/\.exe$/i.test(raw) ? raw.toLowerCase() : id || raw),
        name: match?.info.get_name() || raw,
        icon: gicon || stream.get_gicon() || new Gio.ThemedIcon({name: 'application-x-executable-symbolic'})};
}

export default class AppFaders extends Extension {
    enable() {
        const qs = Main.panel.statusArea.quickSettings;
        this.menu = qs.menu;
        this.grid = this.menu._grid;
        this.output = qs._volumeOutput.quickSettingsItems[0];
        this.control = getMixerControl();
        this.columns = new Map();
        this.button = new St.Button({style_class: 'icon-button flat', can_focus: true,
            accessible_name: '应用音量合成器', child: new St.Icon({
                gicon: Gio.FileIcon.new(this.dir.get_child('mixer-symbolic.svg')), style_class: 'system-status-icon'})});
        const arrow = this.output._menuButton;
        arrow.get_parent().insert_child_above(this.button, arrow);
        this.page = new St.BoxLayout({orientation: vertical, style_class: 'af-page', visible: false,
            clip_to_allocation: true});
        this.menu.actor.insert_child_below(this.page, this.menu._overlay);
        this.scroll = new St.ScrollView({x_expand: true, hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.NEVER, y_expand: true});
        this.list = new St.BoxLayout({style_class: 'af-list'});
        this.scroll.set_child(this.list);
        this.page.add_child(this.scroll);
        this.scroll.connect('scroll-event', (_actor, event) => {
            const dir = event.get_scroll_direction();
            let step;
            if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [dx, dy] = event.get_scroll_delta();
                step = Math.abs(dx) > Math.abs(dy) ? dx : dy;
            } else {
                step = [Clutter.ScrollDirection.LEFT, Clutter.ScrollDirection.UP].includes(dir) ? -1 : 1;
            }
            const adj = this.scroll.hadjustment;
            adj.value = Math.clamp(adj.value + step * 48, 0, Math.max(0, adj.upper - adj.page_size));
            return Clutter.EVENT_STOP;
        });
        this.empty = new St.Label({text: '当前没有应用在播放声音', x_align: center, y_align: center, y_expand: true});
        this.page.add_child(this.empty);
        this.button.connect('clicked', () => this.switchPage(!this.open));
        this.menu.connectObject('open-state-changed', (_m, opened) => {
            if (!opened) this.switchPage(false, false);
        }, this.button);
        this.output.menu.connectObject('open-state-changed', (_m, opened) => {
            if (opened) this.switchPage(false, false);
        }, this.button);
        for (const signal of ['stream-added', 'stream-removed', 'state-changed'])
            this.control.connectObject(signal, () => { if (this.open) this.refresh(); }, this.button);
    }

    switchPage(open, animate = true) {
        if (Boolean(this.open) === open) return;
        this.open = open;
        this.page.remove_all_transitions();
        if (open) {
            this.output.menu.close();
            this.originalGridHeight = this.grid.height_set ? this.grid.height : -1;
            this.grid.height = this.grid.height;
            // Keep the native grid allocated. Its original contents determine the
            // popup size, while the clip limits painting and picking to its header.
            const alignPage = () => {
                if (!this.open || !this.output.has_allocation()) return;
                const bottom = this.output.y + this.output.height;
                const start = Math.min(this.grid.height, bottom + this.grid.layout_manager.row_spacing);
                const origin = this.grid.apply_relative_transform_to_point(this.menu.actor,
                    new Graphene.Point3D({x: 0, y: start, z: 0}));
                this.grid.set_clip(0, 0, this.grid.width, bottom);
                this.page.set_position(origin.x, origin.y);
                this.page.set_size(this.grid.width, Math.max(0, this.grid.height - start));
            };
            for (const actor of [this.grid, this.output, this.menu._boxPointer])
                actor.connectObject('notify::allocation', alignPage, this.page);
            alignPage();
            this.refresh();
            this.page.show();
            this.button.add_style_pseudo_class('checked');
            this.slide(this.page, 1, animate);
        } else {
            for (const actor of [this.grid, this.output, this.menu._boxPointer])
                actor.disconnectObject(this.page);
            this.grid.remove_clip();
            this.grid.height = this.originalGridHeight;
            this.page.hide();
            this.button.remove_style_pseudo_class('checked');
            if (animate) {
                for (const tile of this.grid.get_children())
                    if (tile.visible && tile.y >= this.output.y + this.output.height)
                        this.slide(tile, -1, true);
            }
            this.stopMeters();
            this.clearColumns();
        }
    }

    slide(actor, direction, animate) {
        if (!animate) return;
        actor.translation_x = direction * 28;
        actor.ease({translation_x: 0, duration: 170, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    clearColumns() {
        for (const {box} of this.columns.values()) box.destroy();
        this.columns.clear();
    }

    refresh() {
        const groups = new Map();
        const apps = Shell.AppSystem.get_default().get_installed().map(launcher);
        for (const stream of this.control.get_sink_inputs()) {
            if (stream.is_event_stream) continue;
            const info = identify(stream, apps);
            if (!groups.has(info.key)) groups.set(info.key, {...info, streams: []});
            groups.get(info.key).streams.push(stream);
        }
        for (const [key, col] of this.columns) {
            if (!groups.has(key)) {
                col.box.destroy();
                this.columns.delete(key);
            }
        }
        for (const [key, group] of groups) {
            let col = this.columns.get(key);
            if (!col) {
                col = this.makeColumn(group);
                this.columns.set(key, col);
            }
            for (const s of col.streams) s.disconnectObject(col.box);
            col.streams = group.streams;
            for (const s of col.streams)
                s.connectObject('notify::volume', col.sync, 'notify::is-muted', col.sync, col.box);
            col.sync();
        }
        this.empty.visible = !groups.size;
        this.scroll.visible = !!groups.size;
        this.startMeters([...groups.values()].flatMap(group => group.streams.map(s => s.index)));
    }

    stopMeters() {
        this.readCancel?.cancel();
        this.meterProcess?.force_exit();
        this.readCancel = this.meterProcess = this.meterKey = null;
    }

    startMeters(indices) {
        const key = indices.join(',');
        if (key === this.meterKey) return;
        this.stopMeters();
        if (!indices.length) return;
        if (!GLib.find_program_in_path('pw-dump')) return;
        const meterScript = this.dir.get_child('meters.js').get_path();
        let proc;
        try {
            proc = Gio.Subprocess.new(['gjs', '-m', meterScript, ...indices.map(String)],
                Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (error) {
            console.error('App Faders peak monitor:', error);
            return;
        }
        this.meterKey = key;
        this.meterProcess = proc;
        const cancel = this.readCancel = new Gio.Cancellable();
        const input = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const read = () => input.read_line_async(GLib.PRIORITY_DEFAULT, cancel, (_source, result) => {
            if (cancel.is_cancelled()) return;
            try {
                const [line] = input.read_line_finish_utf8(result);
                if (line === null) return;
                const peaks = JSON.parse(line);
                const values = new Map(indices.map((id, i) => [id, peaks[i]]));
                for (const col of this.columns.values()) {
                    const peak = Math.max(0, ...col.streams.map(s => s.is_muted || !s.volume ? 0 : values.get(s.index) || 0));
                    // Map -60..0 dBFS into the height of the level indicator.
                    const target = Math.clamp(1 + Math.log10(Math.max(.001, peak)) / 3, 0, 1);
                    col.fill.scale_y = Math.max(target, col.fill.scale_y - .14);
                }
                read();
            } catch (error) {
                console.error('App Faders peak monitor:', error);
            }
        });
        read();
    }

    makeColumn({name, icon}) {
        const box = new St.BoxLayout({orientation: vertical, style_class: 'af-column'});
        const logo = new St.Icon({gicon: icon, icon_size: 19, x_align: center,
            reactive: true, track_hover: true, accessible_name: name});
        box.add_child(logo);
        const tip = new St.Label({text: name, style_class: 'dash-label', visible: false});
        Main.layoutManager.addTopChrome(tip);
        let timer = 0;
        const hideTip = () => {
            if (timer) GLib.Source.remove(timer);
            timer = 0;
            tip.hide();
        };
        logo.connect('notify::hover', () => {
            hideTip();
            if (logo.hover) timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
                timer = 0;
                const [x, y] = logo.get_transformed_position();
                const monitor = Main.layoutManager.findMonitorForActor(logo);
                tip.show();
                const [, w] = tip.get_preferred_width(-1);
                const [, h] = tip.get_preferred_height(w);
                tip.set_position(Math.clamp(x + (logo.width - w) / 2, monitor.x,
                    Math.max(monitor.x, monitor.x + monitor.width - w)), Math.max(monitor.y, y - h - 4));
                return GLib.SOURCE_REMOVE;
            });
        });
        logo.connect('destroy', () => { hideTip(); tip.destroy(); });
        const slot = new FaderSlot({y_expand: true});
        const slider = new Fader(0);
        slider.opacity = 0;
        slider.accessible_name = name;
        const track = new St.Widget({style_class: 'af-track', layout_manager: new Clutter.BinLayout()});
        const fill = new St.Widget({style_class: 'af-fill', x_expand: true, y_expand: true, scale_y: 0});
        fill.set_pivot_point(.5, 1);
        track.add_child(fill);
        const handle = new St.Icon({gicon: Gio.FileIcon.new(this.dir.get_child('fader-handle-symbolic.svg')),
            icon_size: 12, style_class: 'af-handle'});
        slot.add_child(track);
        slot.add_child(handle);
        slot.add_child(slider);
        slider.connect('notify::value', () => slot.queue_relayout());
        box.add_child(slot);
        const level = new St.Label({style_class: 'af-level', x_align: center});
        box.add_child(level);
        this.list.add_child(box);
        const normal = this.control.get_vol_max_norm();
        const col = {box, fill, streams: [], updating: false};
        col.sync = () => {
            if (col.updating) return;
            col.updating = true;
            const v = Math.max(0, ...col.streams.map(s => s.is_muted ? 0 : s.volume / normal));
            slider.value = Math.min(1, v);
            level.text = Math.round(v * 100) + '%';
            col.updating = false;
        };
        slider.connect('notify::value', () => {
            if (col.updating) return;
            col.updating = true;
            const volume = Math.round(slider.value * normal);
            for (const s of col.streams) {
                s.volume = volume;
                s.push_volume();
                if (volume && s.is_muted) s.change_is_muted(false);
            }
            level.text = Math.round(slider.value * 100) + '%';
            col.updating = false;
        });
        return col;
    }

    disable() {
        this.switchPage(false, false);
        this.clearColumns();
        this.button.destroy();
        this.page.destroy();
        this.menu = this.grid = this.output = this.control = this.button = this.page = this.list = this.scroll = this.empty = null;
    }
}
