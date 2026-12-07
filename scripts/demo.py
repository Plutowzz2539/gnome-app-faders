"""Play six soft, staggered notes as six independently controllable apps."""
import ctypes as C
import math
import threading
from array import array

pulse = C.CDLL('libpulse-simple.so.0')
ptr = C.c_void_p
class Spec(C.Structure):
    _fields_ = [('format', C.c_int), ('rate', C.c_uint32), ('channels', C.c_uint8)]

pulse.pa_simple_new.restype = ptr
pulse.pa_simple_new.argtypes = [C.c_char_p, C.c_char_p, C.c_int, C.c_char_p,
                                C.c_char_p, C.POINTER(Spec), ptr, ptr, ptr]
pulse.pa_simple_write.argtypes = [ptr, C.c_char_p, C.c_size_t, ptr]
pulse.pa_simple_free.argtypes = [ptr]
def play(index, name, hz):
    rate = 16000
    stream = pulse.pa_simple_new(None, ('试听 · ' + name).encode(), 1, None,
                                 b'Test melody', C.byref(Spec(3, rate, 1)), None, None, None)
    if not stream:
        raise RuntimeError('Could not open the audio output')
    clip = array('h')
    for i in range(3 * rate):
        t = ((i / rate) - index * .5) % 3
        envelope = min(t * 35, 1) * max(0, 1 - t / .65) ** 2
        clip.append(round(1800 * envelope * math.sin(2 * math.pi * hz * t)))
    pcm = clip.tobytes()
    try:
        while pulse.pa_simple_write(stream, pcm, len(pcm), None) == 0:
            pass
    finally:
        pulse.pa_simple_free(stream)

notes = zip(['钢琴', '木琴', '铃音', '拨弦', '风铃', '八音盒'], [262, 330, 392, 523, 392, 330])
threads = [threading.Thread(target=play, args=(i, name, hz)) for i, (name, hz) in enumerate(notes)]
for thread in threads:
    thread.start()
for thread in threads:
    thread.join()
