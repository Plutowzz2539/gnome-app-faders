#!@GJS@ -m
// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gst from 'gi://Gst';

Gst.init(null);
const indices = ARGV.map(Number);
// PipeWire-Pulse exposes each playback node's object serial as its sink input index.
const dump = Gio.Subprocess.new(['pw-dump'], Gio.SubprocessFlags.STDOUT_PIPE);
const [, json] = dump.communicate_utf8(null, null);
const playback = new Set(JSON.parse(json).flatMap(node => {
    const props = node.info?.props;
    return props?.['media.class'] === 'Stream/Output/Audio'
        ? [Number(props['object.serial'])] : [];
}));
const peaks = indices.map(() => 0);
const pipelines = [];
for (const [i, serial] of indices.entries()) {
    if (!playback.has(serial)) continue;
    const properties = 'props,node.dont-fallback=(boolean)true,node.dont-reconnect=(boolean)true,stream.capture.sink=(boolean)true';
    const pipeline = Gst.parse_launch(
        `pipewiresrc target-object=${serial} stream-properties="${properties}" ! audioconvert ! level interval=65000000 ! fakesink sync=false`);
    const bus = pipeline.get_bus();
    bus.add_signal_watch();
    bus.connect('message::element', (_bus, message) => {
        const structure = message.get_structure();
        if (structure?.get_name() !== 'level') return;
        const channels = structure.get_value('peak');
        for (let c = 0; c < channels.n_values; c++)
            peaks[i] = Math.max(peaks[i], 10 ** (channels.get_nth(c) / 20));
    });
    pipeline.set_state(Gst.State.PLAYING);
    pipelines.push(pipeline);
}
if (pipelines.length) {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 65, () => {
        print(JSON.stringify(peaks));
        peaks.fill(0);
        return GLib.SOURCE_CONTINUE;
    });
    new GLib.MainLoop(null, false).run();
}
