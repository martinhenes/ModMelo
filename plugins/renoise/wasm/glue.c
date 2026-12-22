/* ModMelo: the Renoise plugin's WebAssembly side, around xrns-player (public domain,
   https://github.com/xtopher-xyz/xrns-player). build.sh patches xrns_player.c for one thread. */
#include <emscripten.h>
static float xw_rate = 48000.0f;
/* no denormal switches in WebAssembly */
#define _MM_SET_FLUSH_ZERO_MODE(x) ((void)0)
#define _MM_SET_DENORMALS_ZERO_MODE(x) ((void)0)
/* the decoders miniaudio 0.10 takes when they come before it */
#define STB_VORBIS_HEADER_ONLY
#include "stb_vorbis.c"
#define DR_WAV_IMPLEMENTATION
#include "dr_wav.h"
#define DR_FLAC_IMPLEMENTATION
#include "dr_flac.h"
#include "xrns_player.c"
#undef STB_VORBIS_HEADER_ONLY
#include "stb_vorbis.c"

EMSCRIPTEN_KEEPALIVE void *xw_create(void *bytes, unsigned int n, float rate)
{
    xw_rate = rate;
    XRNSPlaybackState *s = xrns_create_playback_state_from_bytes(bytes, n);
    if (!s) return 0;
    xrns_set_output_sample_rate(s, rate);
    xrns_set_song_loop(s, 1); /* stop at the end of the song */
    return s;
}

/* n stereo frames into out (interleaved); fewer, then 0, once the song has come to its end */
EMSCRIPTEN_KEEPALIVE int xw_render(void *p, int n, float *out)
{
    XRNSPlaybackState *s = (XRNSPlaybackState *)p;
    if (!s) return 0;
    int got = 0;
    while (got < n)
    {
        if (s->bSongStopped && xrns_query_available_samples(s) <= 0) break;
        int k = n - got;
        if (k > 1024) k = 1024;
        int avail = xrns_query_available_samples(s);
        if (avail < k)
        {
            if (s->bSongStopped) k = avail;
            else
            {
                int want = k - avail;
                if (want > s->Output.RingBufferFreeSamples) want = s->Output.RingBufferFreeSamples;
                if (want > 0) xrns_do_n_samples(s, want, 0);
                avail = xrns_query_available_samples(s);
                if (avail < k) k = avail;
            }
        }
        if (k <= 0) break;
        xrns_produce_samples(s, k, out + 2 * got);
        xrns_done_producing_samples(s, k);
        got += k;
    }
    return got;
}

EMSCRIPTEN_KEEPALIVE int xw_stopped(void *p) { return p ? ((XRNSPlaybackState *)p)->bSongStopped : 1; }
EMSCRIPTEN_KEEPALIVE void xw_free(void *p) { if (p) xrns_free_playback_state((XRNSPlaybackState *)p); }

/* where it plays: sequence index * 65536 + row */
EMSCRIPTEN_KEEPALIVE int xw_pos(void *p)
{
    XRNSPlaybackState *s = (XRNSPlaybackState *)p;
    return s ? (int)(s->CurrentPatternIndex * 65536 + s->CurrentRow) : 0;
}

/* to the start of a sequence entry (seeking); what sounds goes on until the next notes */
EMSCRIPTEN_KEEPALIVE void xw_jump(void *p, int seq)
{
    XRNSPlaybackState *s = (XRNSPlaybackState *)p;
    if (!s || seq < 0 || seq >= (int)s->xdoc->PatternSequenceLength) return;
    s->CurrentPatternIndex = seq;
    s->CurrentRow = 0;
    s->CurrentTick = 0;
    s->bSongStopped = 0;
}

EMSCRIPTEN_KEEPALIVE int xw_seq_length(void *p) { return p ? (int)((XRNSPlaybackState *)p)->xdoc->PatternSequenceLength : 0; }
