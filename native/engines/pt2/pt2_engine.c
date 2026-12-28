/*
 * ProTracker 2.3D replay for ModMelo: 8bitbubsy's pt2-clone (replayer, Paula emulation
 * with BLEP, Amiga 500/1200 filters, MOD loaders) without its GUI, behind the small
 * interface the app's tracker worklet uses for its other engine (libopenmpt): load, render,
 * position, patterns, per-channel VU and mute, seek.
 *
 * pt2-clone: Copyright (c) 2010-2026 Olav Sørensen (8bitbubsy), BSD 3-clause, see LICENSE-pt2-clone.txt.
 *
 * Rendering follows pt2-clone's own MOD2WAV: one replayer tick at a time, mixed by
 * outputAudio() with 2x oversampling. End of song = MOD2WAV's "row already visited" rule.
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <emscripten/emscripten.h>
#include "pt2_header.h"
#include "pt2_structs.h"
#include "pt2_replayer.h"
#include "pt2_audio.h"
#include "pt2_paula.h"
#include "pt2_tables.h"
#include "pt2_config.h"
#include "pt2_module_loader.h"
#include "pt2_downsample2x.h"

#define KEEP EMSCRIPTEN_KEEPALIVE

void pt2Defaults(void); // pt2_shim.c
int32_t pt2ReplayerPos(void); // pt2_replayer_ext.c
#define MAX_TICK_FRAMES 8192

static int32_t rate = 48000;
static int16_t tickBuf[MAX_TICK_FRAMES * 2];
static int32_t tickLen = 0, tickPos = 0; // frames of the current tick, already handed out
static uint64_t tickFrac = 0;
static double playedFrames = 0;
static bool ended = false;
static bool looping = false; // pt2_loop: play on over the end (repeat one)
static int amigaModel = MODEL_A1200;
static int stereoSep = 20;
static int ledMode = 0; // 0 = the song switches it (E0x), 1 = always off, 2 = always on
static bool vblankTiming = false; // old (VBlank) tempo instead of CIA timing
static char infoBuf[16384];
static char cellBuf[64];
static float vu[PAULA_VOICES];
static int32_t playOrder = 0, playRow = 0; // the row that is sounding

static void startRender(void)
{
	audio.outputRate = rate;
	audio.oversamplingFlag = true;
	audio.amigaModel = amigaModel;
	editor.timingMode = vblankTiming ? TEMPO_MODE_VBLANK : TEMPO_MODE_CIA;
	editor.mod2WavOngoing = true; // turns on the end-of-song detection (rows visited once)
	generateBpmTable(rate, vblankTiming);
	paulaSetup(rate * 2, amigaModel);
	audioSetStereoSeparation(stereoSep);
	setLEDFilter(ledMode == 2);
	storeTempVariables();
	restartSong();
	clearDownsample2xStates();
	tickLen = tickPos = 0;
	tickFrac = 0;
	playedFrames = 0;
	ended = false;
	playOrder = playRow = 0;
	memset(vu, 0, sizeof vu);
}

/* One replayer tick; tracks which order/row is sounding (the replayer reads a row on tick 0) */
static bool replayerTick(void)
{
	const int32_t pos = pt2ReplayerPos(), row = song->row;
	const bool ok = tickReplayer();
	if (ledMode != 0)
		setLEDFilter(ledMode == 2); // overrides the song's E0x (no-op when unchanged)
	if (song->tick == 0)
	{
		playOrder = pos;
		playRow = row & 63;
	}
	return ok;
}

/* Next tick into tickBuf; false at the end of the song */
static bool nextTick(void)
{
	if (ended)
		return false;
	if (!replayerTick())
	{
		if (!looping)
		{
			ended = true;
			return false;
		}
		// the next row has played before: the song goes round, all voices as they are
		memset(editor.rowVisitTable, 0, 128 * MOD_ROWS);
	}
	uint32_t n = audio.samplesPerTickInt;
	tickFrac += audio.samplesPerTickFrac;
	if (tickFrac >= BPM_FRAC_SCALE)
	{
		tickFrac &= BPM_FRAC_MASK;
		n++;
	}
	if (n > MAX_TICK_FRAMES)
		n = MAX_TICK_FRAMES;
	outputAudio(tickBuf, (int32_t)n);
	tickLen = (int32_t)n;
	tickPos = 0;
	// VU: the channel's volume while its voice sounds, falling off afterwards
	for (int i = 0; i < PAULA_VOICES; i++)
	{
		const moduleChannel_t *ch = &song->channels[i];
		float v = (!editor.muted[i] && ch->n_start != NULL && ch->n_length > 0) ? ch->n_volume / 64.0f : 0.0f;
		vu[i] = v > vu[i] ? v : vu[i] * 0.92f;
	}
	return true;
}

KEEP int pt2_open(const uint8_t *data, int size, int sampleRate)
{
	static int32_t setupRate = 0;
	rate = sampleRate > 0 ? sampleRate : 48000;
	if (setupRate != rate)
	{
		// the tracker's own audio setup (mix buffers, Paula, BPM table) for this rate; the
		// SDL "device" is a stand-in (shim/), the app pulls the samples with pt2_render()
		pt2Defaults();
		config.soundFrequency = rate;
		config.mod2WavOutputFreq = rate;
		if (!setupAudio())
			return -3;
		setupRate = rate;
	}
	FILE *f = fopen("/song.mod", "wb");
	if (f == NULL)
		return -1;
	fwrite(data, 1, (size_t)size, f);
	fclose(f);
	module_t *m = modLoad("/song.mod");
	remove("/song.mod");
	if (m == NULL)
		return -2;
	if (song != NULL)
		modFree();
	song = m;
	setupLoadedMod();
	startRender();
	return 0;
}

/* Up to `frames` stereo frames as float; returns frames written, 0 at the end */
KEEP int pt2_render(float *outL, float *outR, int frames)
{
	if (song == NULL)
		return 0;
	int done = 0;
	while (done < frames)
	{
		if (tickPos >= tickLen && !nextTick())
			break;
		int n = tickLen - tickPos;
		if (n > frames - done)
			n = frames - done;
		const int16_t *src = &tickBuf[tickPos * 2];
		for (int i = 0; i < n; i++)
		{
			outL[done + i] = src[i * 2 + 0] * (1.0f / 32768.0f);
			outR[done + i] = src[i * 2 + 1] * (1.0f / 32768.0f);
		}
		tickPos += n;
		done += n;
	}
	playedFrames += done;
	return done;
}

KEEP double pt2_position(void) { return playedFrames / rate; }
KEEP int pt2_order(void) { return playOrder; }
KEEP int pt2_pattern(void) { return song ? song->header.patternTable[playOrder & 127] : 0; }
KEEP int pt2_row(void) { return playRow; }
KEEP int pt2_speed(void) { return song ? song->speed : 6; }
KEEP int pt2_bpm(void) { return song ? song->currBPM : 125; }
KEEP float pt2_vu(int ch) { return ch >= 0 && ch < PAULA_VOICES ? vu[ch] : 0.0f; }
KEEP int pt2_ended(void) { return ended; }
KEEP void pt2_loop(int on) { looping = on != 0; }

KEEP void pt2_mute(int ch, int on)
{
	if (ch >= 0 && ch < PAULA_VOICES)
		editor.muted[ch] = on != 0;
}

KEEP void pt2_stereo(int percent)
{
	stereoSep = percent < 0 ? 0 : percent > 100 ? 100 : percent;
	audioSetStereoSeparation((uint8_t)stereoSep);
}

KEEP void pt2_model(int a500)
{
	amigaModel = a500 ? MODEL_A500 : MODEL_A1200;
	if (song != NULL)
		setAmigaFilterModel((uint8_t)amigaModel);
}

/* LED filter: 0 = as the song sets it (E0x), 1 = always off, 2 = always on */
KEEP void pt2_led(int mode)
{
	ledMode = mode < 0 || mode > 2 ? 0 : mode;
	if (song != NULL && ledMode != 0)
		setLEDFilter(ledMode == 2);
}

/* VBlank timing (ignores the CIA tempo, as old trackers did); applies on the next pt2_open */
KEEP void pt2_vblank(int on)
{
	vblankTiming = on != 0;
}

/* Start again and run the replayer (without mixing) up to `seconds` */
KEEP void pt2_seek(double seconds)
{
	if (song == NULL)
		return;
	bool muted[PAULA_VOICES];
	memcpy(muted, (const void *)editor.muted, sizeof muted);
	startRender();
	memcpy((void *)editor.muted, muted, sizeof muted);
	const double target = seconds * rate;
	while (playedFrames < target && !ended)
	{
		if (!replayerTick())
		{
			ended = true;
			break;
		}
		uint32_t n = audio.samplesPerTickInt;
		tickFrac += audio.samplesPerTickFrac;
		if (tickFrac >= BPM_FRAC_SCALE)
		{
			tickFrac &= BPM_FRAC_MASK;
			n++;
		}
		playedFrames += n;
	}
	turnOffVoices(); // no stuck notes from the skipped part
	tickLen = tickPos = 0;
}

/* Jump to an order/row while playing (pattern view) */
KEEP void pt2_set_order_row(int order, int row)
{
	if (song == NULL || order < 0 || order >= song->header.songLength)
		return;
	modSetPos((int16_t)order, (int16_t)(row & 63));
	memset(editor.rowVisitTable, 0, 128 * MOD_ROWS);
	ended = false;
}

/* Song length in seconds: a dry run of the replayer (no mixing), then back to the start */
KEEP double pt2_duration(void)
{
	if (song == NULL)
		return 0;
	pt2_seek(60.0 * 60.0); // stops at the end of the song
	const double seconds = playedFrames / rate;
	bool muted[PAULA_VOICES];
	memcpy(muted, (const void *)editor.muted, sizeof muted);
	startRender();
	memcpy((void *)editor.muted, muted, sizeof muted);
	return seconds;
}

static const char NOTES[12][3] = { "C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-" };

/* One cell as libopenmpt formats it ("C-5 01 .. A0F") and its highlight mask
   ("nnn ii .. eff"), so the pattern view draws both engines the same way.
   Octaves are shown like libopenmpt's (ProTracker's C-1 = C-4). */
KEEP const char *pt2_cell(int pattern, int row, int ch, int mask)
{
	char note[4] = "...", ins[3] = "..", eff[4] = "...";
	char hn[4] = "...", hi[3] = "..", he[4] = "...";
	if (song != NULL && pattern >= 0 && pattern < MAX_PATTERNS && song->patterns[pattern] != NULL && row >= 0 && row < MOD_ROWS && ch >= 0 && ch < PAULA_VOICES)
	{
		const note_t *n = &song->patterns[pattern][(row * PAULA_VOICES) + ch];
		if (n->period != 0)
		{
			int idx = -1;
			for (int i = 0; i < 36; i++)
				if (periodTable[i] == n->period) { idx = i; break; }
			if (idx < 0) // a period that is not in the table: the nearest note
			{
				int best = 0x7FFFFFFF;
				for (int i = 0; i < 36; i++)
				{
					int d = abs((int)periodTable[i] - (int)n->period);
					if (d < best) { best = d; idx = i; }
				}
			}
			snprintf(note, sizeof note, "%s%d", NOTES[idx % 12], (idx / 12) + 4);
			memcpy(hn, "nnn", 3);
		}
		if (n->sample != 0)
		{
			snprintf(ins, sizeof ins, "%02X", n->sample);
			memcpy(hi, "ii", 2);
		}
		if (n->command != 0 || n->param != 0)
		{
			snprintf(eff, sizeof eff, "%X%02X", n->command & 0xF, n->param);
			memcpy(he, "eff", 3);
		}
	}
	if (mask)
		snprintf(cellBuf, sizeof cellBuf, "%s %s .. %s", hn, hi, he);
	else
		snprintf(cellBuf, sizeof cellBuf, "%s %s .. %s", note, ins, eff);
	return cellBuf;
}

static void jsonStr(char **p, const char *end, const char *s, int maxLen)
{
	*(*p)++ = '"';
	for (int i = 0; i < maxLen && s[i] && *p < end - 8; i++)
	{
		unsigned char c = (unsigned char)s[i];
		if (c == '"' || c == '\\') { *(*p)++ = '\\'; *(*p)++ = (char)c; }
		else if (c < 0x20 || c >= 0x7F) *(*p)++ = ' '; // Amiga sample names: plain ASCII only
		else *(*p)++ = (char)c;
	}
	*(*p)++ = '"';
}

/* {"title","samples":[...],"orders":[...],"patterns":n} */
KEEP const char *pt2_info(void)
{
	char *p = infoBuf, *end = infoBuf + sizeof infoBuf;
	if (song == NULL)
		return "{}";
	p += snprintf(p, end - p, "{\"title\":");
	jsonStr(&p, end, song->header.name, 20);
	p += snprintf(p, end - p, ",\"samples\":[");
	for (int i = 0; i < MOD_SAMPLES; i++)
	{
		if (i) *p++ = ',';
		jsonStr(&p, end, song->samples[i].text, 22);
	}
	p += snprintf(p, end - p, "],\"orders\":[");
	int maxPat = 0;
	for (int i = 0; i < song->header.songLength; i++)
	{
		p += snprintf(p, end - p, "%s%d", i ? "," : "", song->header.patternTable[i]);
		if (song->header.patternTable[i] > maxPat)
			maxPat = song->header.patternTable[i];
	}
	p += snprintf(p, end - p, "],\"patterns\":%d}", maxPat + 1);
	return infoBuf;
}

KEEP void pt2_close(void)
{
	if (song != NULL)
	{
		modFree();
		song = NULL;
	}
}
