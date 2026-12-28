/*
 * libxmp (Extended Module Player library, MIT) for ModMelo's tracker worklet, behind the
 * shared trk_* interface (trk_common.h). Built with libxmp's Paula simulator (A500 mixer
 * with the BLEP synthesis and the LED filter) for Amiga modules.
 *
 * Rendering goes one player frame (tick) at a time, so the order/row that is sounding is
 * known exactly; the song ends when libxmp reports its first loop.
 */
#include <stdint.h>
#include <stdlib.h>
#include <math.h>
#include <xmp.h>
#include "trk_common.h"

enum { P_STEREO = 0, P_INTERP = 1, P_A500 = 2, P_MODE = 3, P_VBLANK = 4, P_AMP = 5 };

static xmp_context ctx = NULL;
static int loaded = 0, playing = 0;
static int rate = 48000;
static struct xmp_module_info mi;
static struct xmp_frame_info fi;
static int16_t *tickBuf = NULL;
static int tickLen = 0, tickPos = 0;
static double playedSec = 0;   /* song time at the end of what was handed out */
static int ended = 0;
static int looping = 0;    /* trk_set(90): play on over the end (repeat one) */
static int loopsHeard = 0; /* loops played on over since the start or a seek */
static int curOrder = 0, curPattern = 0, curRow = 0, curSpeed = 6, curBpm = 125, curVoices = 0;
static float vu[TRK_MAX_CH];
static int muted[TRK_MAX_CH];
static int opt[8] = { 100, XMP_INTERP_LINEAR, 0, XMP_MODE_AUTO, 0, 1 };
static char infoBuf[32768];
static char cellBuf[64];

static void applyFlags(void)
{
	int flags = 0;
	if (opt[P_A500]) flags |= XMP_FLAGS_A500;
	if (opt[P_VBLANK]) flags |= XMP_FLAGS_VBLANK;
	xmp_set_player(ctx, XMP_PLAYER_FLAGS, flags);
	if (playing) xmp_set_player(ctx, XMP_PLAYER_CFLAGS, flags);
}

static void applyLive(void)
{
	if (!playing) return;
	xmp_set_player(ctx, XMP_PLAYER_MIX, opt[P_STEREO]);
	xmp_set_player(ctx, XMP_PLAYER_INTERP, opt[P_INTERP]);
	xmp_set_player(ctx, XMP_PLAYER_AMP, opt[P_AMP]);
	applyFlags();
}

static void stopPlayer(void)
{
	if (playing) xmp_end_player(ctx);
	playing = 0;
}

static int startPlayer(void)
{
	stopPlayer();
	applyFlags();
	xmp_set_player(ctx, XMP_PLAYER_MODE, opt[P_MODE]);
	if (xmp_start_player(ctx, rate, 0) != 0) return -1;
	playing = 1;
	applyLive();
	for (int c = 0; c < TRK_MAX_CH && c < mi.mod->chn; c++) xmp_channel_mute(ctx, c, muted[c]);
	tickLen = tickPos = 0;
	ended = 0;
	loopsHeard = 0;
	playedSec = 0; /* a new module or a seek starts from 0 (trk_seek then sets its time) */
	curOrder = curPattern = curRow = 0;
	memset(vu, 0, sizeof vu);
	return 0;
}

/* The next tick into tickBuf; 0 at the end of the song */
static int nextTick(int mix)
{
	(void)mix;
	if (ended) return 0;
	if (xmp_play_frame(ctx) != 0) { ended = 1; return 0; }
	xmp_get_frame_info(ctx, &fi);
	if (fi.loop_count > loopsHeard)
	{
		if (!looping) { ended = 1; return 0; }
		loopsHeard = fi.loop_count;
	}
	tickLen = fi.buffer_size / 4;
	tickPos = 0;
	tickBuf = (int16_t *)fi.buffer;
	curOrder = fi.pos;
	curPattern = fi.pattern;
	curRow = fi.row;
	curSpeed = fi.speed;
	curBpm = fi.bpm;
	curVoices = fi.virt_used;
	for (int c = 0; c < mi.mod->chn && c < TRK_MAX_CH; c++)
	{
		const struct xmp_channel_info *ci = &fi.channel_info[c];
		float v = (!muted[c] && ci->period > 0) ? ci->volume / 64.0f : 0.0f;
		if (v > 1) v = 1;
		vu[c] = v > vu[c] ? v : vu[c] * 0.92f;
	}
	return 1;
}

KEEP int trk_open(const uint8_t *data, int size, int sampleRate)
{
	if (!ctx) ctx = xmp_create_context();
	if (!ctx) return -1;
	if (loaded) { stopPlayer(); xmp_release_module(ctx); loaded = 0; }
	rate = sampleRate > 0 ? sampleRate : 48000;
	if (xmp_load_module_from_memory(ctx, data, size) != 0) return -2;
	loaded = 1;
	xmp_get_module_info(ctx, &mi);
	memset(muted, 0, sizeof muted);
	if (startPlayer() != 0) return -3;
	return 0;
}

KEEP int trk_render(float *outL, float *outR, int frames)
{
	if (!playing) return 0;
	int done = 0;
	while (done < frames)
	{
		if (tickPos >= tickLen && !nextTick(1)) break;
		int n = tickLen - tickPos;
		if (n > frames - done) n = frames - done;
		const int16_t *src = &tickBuf[tickPos * 2];
		for (int i = 0; i < n; i++)
		{
			outL[done + i] = src[i * 2] * (1.0f / 32768.0f);
			outR[done + i] = src[i * 2 + 1] * (1.0f / 32768.0f);
		}
		tickPos += n;
		done += n;
	}
	playedSec += (double)done / rate;
	return done;
}

KEEP double trk_position(void) { return playedSec; }
KEEP int trk_order(void) { return curOrder; }
KEEP int trk_pattern(void) { return curPattern; }
KEEP int trk_row(void) { return curRow; }
KEEP int trk_speed(void) { return curSpeed; }
KEEP int trk_tempo(void) { return curBpm; }
KEEP int trk_voices(void) { return curVoices; }
KEEP float trk_vu(int ch) { return ch >= 0 && ch < TRK_MAX_CH ? vu[ch] : 0.0f; }

KEEP void trk_mute(int ch, int on)
{
	if (ch < 0 || ch >= TRK_MAX_CH) return;
	muted[ch] = on != 0;
	if (playing) xmp_channel_mute(ctx, ch, muted[ch]);
}

/* libxmp jumps to the order that holds `seconds`, then the frames up to it are played silently */
KEEP void trk_seek(double seconds)
{
	if (!loaded) return;
	if (startPlayer() != 0) return;
	if (seconds <= 0) return;
	xmp_seek_time(ctx, (int)(seconds * 1000));
	xmp_get_frame_info(ctx, &fi);
	playedSec = fi.time / 1000.0;
	while (playedSec < seconds)
	{
		if (!nextTick(0)) break;
		playedSec += (double)tickLen / rate;
	}
	tickLen = tickPos = 0;
}

KEEP void trk_set_order_row(int order, int row)
{
	if (!playing || order < 0 || order >= mi.mod->len) return;
	xmp_set_position(ctx, order);
	xmp_set_row(ctx, row);
	tickLen = tickPos = 0;
	ended = 0;
}

KEEP double trk_duration(void)
{
	if (!loaded) return 0;
	return mi.seq_data[0].duration / 1000.0;
}

static char fxChar(int t)
{
	if (t < 0x10) return "0123456789ABCDEF"[t];
	if (t <= 0x23) return (char)('G' + t - 0x10); /* FastTracker 2 letters */
	return '?';
}

KEEP const char *trk_cell(int pattern, int row, int ch, int mask)
{
	int note = 0, ins = 0, vol = -1;
	char fx = 0;
	int fxp = 0;
	if (loaded && pattern >= 0 && pattern < mi.mod->pat && ch >= 0 && ch < mi.mod->chn)
	{
		const struct xmp_pattern *p = mi.mod->xxp[pattern];
		if (p && row >= 0 && row < p->rows)
		{
			const struct xmp_track *t = mi.mod->xxt[p->index[ch]];
			if (t && row < t->rows)
			{
				const struct xmp_event *e = &t->event[row];
				if (e->note == XMP_KEY_OFF) note = -1;
				else if (e->note == XMP_KEY_CUT) note = -2;
				else if (e->note == XMP_KEY_FADE) note = -3;
				else note = e->note;
				ins = e->ins;
				vol = e->vol ? e->vol - 1 : -1;
				if (e->fxt || e->fxp) { fx = fxChar(e->fxt); fxp = e->fxp; }
				else if (e->f2t || e->f2p) { fx = fxChar(e->f2t); fxp = e->f2p; }
			}
		}
	}
	trk_format_cell(cellBuf, sizeof cellBuf, mask, note, ins, vol, fx, fxp);
	return cellBuf;
}

/* {"title","type","channels","samples":[],"instruments":[],"orders":[],"patternRows":[]} */
KEEP const char *trk_info(void)
{
	char *p = infoBuf, *end = infoBuf + sizeof infoBuf;
	if (!loaded) return "{}";
	const struct xmp_module *m = mi.mod;
	p += snprintf(p, end - p, "{\"title\":");
	trk_json_str(&p, end, m->name, XMP_NAME_SIZE);
	p += snprintf(p, end - p, ",\"type\":");
	trk_json_str(&p, end, m->type, XMP_NAME_SIZE);
	p += snprintf(p, end - p, ",\"channels\":%d,\"samples\":[", m->chn);
	/* formats without instruments: libxmp keeps the sample names in its instruments */
	const int plain = m->ins == m->smp;
	for (int i = 0; i < m->smp && p < end - 512; i++)
	{
		if (i) *p++ = ',';
		trk_json_str(&p, end, plain ? m->xxi[i].name : m->xxs[i].name, 32);
	}
	p += snprintf(p, end - p, "],\"instruments\":[");
	for (int i = 0; !plain && i < m->ins && p < end - 512; i++)
	{
		if (i) *p++ = ',';
		trk_json_str(&p, end, m->xxi[i].name, 32);
	}
	p += snprintf(p, end - p, "],\"orders\":[");
	for (int i = 0; i < m->len && p < end - 64; i++)
		p += snprintf(p, end - p, "%s%d", i ? "," : "", m->xxo[i]);
	p += snprintf(p, end - p, "],\"patternRows\":[");
	for (int i = 0; i < m->pat && p < end - 64; i++)
		p += snprintf(p, end - p, "%s%d", i ? "," : "", m->xxp[i] ? m->xxp[i]->rows : 64);
	p += snprintf(p, end - p, "],\"library\":\"libxmp %s\"}", xmp_version);
	return infoBuf;
}

/* Parameters: see the enum above. Mode applies on the next start (the app reloads) */
KEEP void trk_set(int param, int value)
{
	if (param == 90) { looping = value != 0; return; }
	if (param < 0 || param >= 8) return;
	if (param == P_STEREO) value = value < 0 ? 0 : value > 100 ? 100 : value;
	opt[param] = value;
	if (ctx && playing) applyLive();
}

KEEP void trk_close(void)
{
	if (!ctx) return;
	stopPlayer();
	if (loaded) xmp_release_module(ctx);
	loaded = 0;
}
