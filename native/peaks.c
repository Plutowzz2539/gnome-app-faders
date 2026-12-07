// Monitor only the specified playback streams. Send peak values, never PCM, to Shell.
#include <pulse/pulseaudio.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    uint32_t input, sink;
    pa_stream *stream;
    float peak;
} Meter;

static void samples(pa_stream *s, size_t n, void *data) {
    Meter *m = data;
    const void *buffer;
    if (pa_stream_peek(s, &buffer, &n) < 0 || !n) return;
    if (buffer) {
        const float *values = buffer;
        for (size_t i = 0; i < n / sizeof(float); ++i)
            if (isfinite(values[i])) m->peak = fmaxf(m->peak, values[i]);
    }
    pa_stream_drop(s);
}

static void monitor_sink(pa_context *c, const pa_sink_info *info, int end, void *data) {
    Meter *m = data;
    if (end || !info || m->stream || m->sink != info->index) return;
    pa_sample_spec spec = { PA_SAMPLE_FLOAT32NE, 25, 1 };
    pa_buffer_attr attr = { UINT32_MAX, UINT32_MAX, UINT32_MAX, UINT32_MAX, sizeof(float) };
    m->stream = pa_stream_new(c, "Application level", &spec, NULL);
    if (!m->stream) return;
    pa_stream_set_read_callback(m->stream, samples, m);
    if (pa_stream_set_monitor_stream(m->stream, m->input) < 0 ||
        pa_stream_connect_record(m->stream, info->monitor_source_name, &attr,
            PA_STREAM_PEAK_DETECT | PA_STREAM_ADJUST_LATENCY | PA_STREAM_DONT_MOVE) < 0) {
        pa_stream_unref(m->stream);
        m->stream = NULL;
    }
}

static void route(pa_context *c, const pa_sink_input_info *info, int end, void *data) {
    Meter *m = data;
    if (end || !info) return;
    if (m->stream && m->sink == info->sink && PA_STREAM_IS_GOOD(pa_stream_get_state(m->stream))) return;
    if (m->stream) {
        pa_stream_disconnect(m->stream);
        pa_stream_unref(m->stream);
        m->stream = NULL;
    }
    m->sink = info->sink;
    pa_operation *op = pa_context_get_sink_info_by_index(c, m->sink, monitor_sink, m);
    if (op) pa_operation_unref(op);
}

int main(int argc, char **argv) {
    if (argc < 2) return 0;
    Meter *meters = calloc(argc - 1, sizeof(*meters));
    if (!meters) return 1;
    for (int i = 1; i < argc; ++i) meters[i-1].input = strtoul(argv[i], NULL, 10);
    pa_mainloop *loop = pa_mainloop_new();
    pa_context *c = pa_context_new(pa_mainloop_get_api(loop), "App Faders meters");
    if (!c || pa_context_connect(c, NULL, PA_CONTEXT_NOAUTOSPAWN, NULL) < 0) return 1;
    pa_usec_t next_frame = 0, next_route = 0;
    while (PA_CONTEXT_IS_GOOD(pa_context_get_state(c))) {
        if (pa_mainloop_prepare(loop, 65) < 0 || pa_mainloop_poll(loop) < 0 ||
            pa_mainloop_dispatch(loop) < 0) break;
        if (pa_context_get_state(c) != PA_CONTEXT_READY) continue;
        pa_usec_t now = pa_rtclock_now();
        if (now >= next_route) {
            for (int i = 0; i < argc-1; ++i) {
                pa_operation *op = pa_context_get_sink_input_info(c, meters[i].input, route, &meters[i]);
                if (op) pa_operation_unref(op);
            }
            next_route = now + 2000000;
        }
        if (now >= next_frame) {
            putchar('[');
            for (int i = 0; i < argc-1; ++i) {
                printf("%s%.5f", i ? "," : "", meters[i].peak);
                meters[i].peak = 0;
            }
            puts("]");
            fflush(stdout);
            next_frame = now + 65000;
        }
    }
    return 0;
}
