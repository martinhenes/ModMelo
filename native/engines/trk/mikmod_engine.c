/*
 * libmikmod (LGPL 2+) for ModMelo's tracker worklet, behind the shared trk_* interface
 * (trk_common.h). The "nosound" driver is registered and the app pulls the software
 * mixer's output with VC_WriteBytes(), which runs the player tick by tick.
 *
 * The song plays once: no wrap and no looping on backward jumps (MikMod then ends the
 * song). Length and seeking run the player without mixing (Player_HandleTick).
 */
#include <stdint.h>
#include <stdlib.h>
#include <mikmod_internals.h>
#include "trk_common.h"

enum { P_STEREO = 0, P_INTERP = 1, P_HQ = 2, P_REVERB = 3, P_SURROUND = 4, P_LOWPASS = 5 };

static int inited = 0;
static MODULE *mod = NULL;
static int rate = 48000, mixRate = 48000, up = 1; /* mixRate * up = rate (MikMod mixes at most 65535 Hz) */
static double playedSec = 0;
static double durationSec = 0;
static int ended = 0;
static int looping = 0; /* trk_set(90): play on over the end (repeat one) */
static float vu[TRK_MAX_CH];
static int muted[TRK_MAX_CH];
static int opt[8] = { 100, 1, 1, 0, 0, 0 };
#define CHUNK 1024
static float mixBuf[CHUNK * 2];
static float lastL = 0, lastR = 0;
static char infoBuf[32768];
static char cellBuf[64];

static UWORD modeFlags(void)
{
	UWORD m = DMODE_FLOAT | DMODE_STEREO | DMODE_SOFT_MUSIC;
	if (opt[P_INTERP]) m |= DMODE_INTERP;
	if (opt[P_HQ]) m |= DMODE_HQMIXER;
	if (opt[P_SURROUND]) m |= DMODE_SURROUND;
	if (opt[P_LOWPASS]) m |= DMODE_NOISEREDUCTION;
	return m;
}

static void applyGlobals(void)
{
	if (!inited)
	{
		md_mixfreq = (UWORD)mixRate;
		md_mode = modeFlags();
	}
	md_reverb = (UBYTE)(opt[P_REVERB] < 0 ? 0 : opt[P_REVERB] > 15 ? 15 : opt[P_REVERB]);
	md_pansep = (UBYTE)(opt[P_STEREO] * 128 / 100);
	md_musicvolume = 128;
	md_sndfxvolume = 0;
}

static int ensureInit(void)
{
	static int registered = 0;
	if (inited) return 0;
	if (!registered)
	{
		/* once: registering again would link the driver list to itself */
		MikMod_RegisterDriver(&drv_nos);
		MikMod_RegisterAllLoaders();
		registered = 1;
	}
	applyGlobals();
	if (MikMod_Init("")) return -1;
	inited = 1;
	return 0;
}

static void stopVoices(void)
{
	for (int v = 0; v < md_numchn; v++) Voice_Stop((SBYTE)v);
}

/* The module file, kept to load it again: Player_SetPosition(0) alone keeps what the song
   left in the channels (volumes, effect memory, voices), so a restart after the dry run that
   measures the length began with the state of the song's end */
static uint8_t *modData = NULL;
static int modSize = 0;

static int loadModule(void)
{
	if (mod) { Player_Stop(); Player_Free(mod); mod = NULL; }
	mod = Player_LoadMem((const char *)modData, modSize, 128, 0);
	if (!mod) return -2;
	mod->wrap = 0;
	mod->loop = 0;
	mod->fadeout = 0;
	Player_Start(mod);
	for (int c = 0; c < mod->numchn && c < TRK_MAX_CH; c++)
		if (muted[c]) Player_Mute(c);
	return 0;
}

/* The length and a seek are measured with the song played once; only then may it go round */
static void applyLoop(void)
{
	if (!mod) return;
	mod->wrap = looping ? 1 : 0;
	mod->loop = looping ? 1 : 0;
}

/* Back to the first row, as if the module was just loaded */
static void restart(void)
{
	stopVoices();
	loadModule();
	lastL = lastR = 0;
	playedSec = 0;
	ended = 0;
	memset(vu, 0, sizeof vu);
}

/* Runs the player without mixing until `seconds` or the end; returns the time reached */
static double dryRun(double seconds)
{
	int guard = 0;
	while (Player_Active() && mod->sngtime / 1024.0 < seconds && guard++ < 4000000)
		Player_HandleTick();
	return mod->sngtime / 1024.0;
}

KEEP int trk_open(const uint8_t *data, int size, int sampleRate)
{
	rate = sampleRate > 0 ? sampleRate : 48000;
	up = 1;
	while (rate / up > 65535) up++;
	mixRate = rate / up;
	if (mod) { Player_Stop(); Player_Free(mod); mod = NULL; }
	/* a new rate or mixer mode: the mixer is set up again (no module is loaded now) */
	if (inited && (md_mixfreq != mixRate || md_mode != modeFlags())) { MikMod_Exit(); inited = 0; }
	if (ensureInit() != 0) return -1;
	applyGlobals();
	free(modData);
	modData = (uint8_t *)malloc(size > 0 ? size : 1);
	if (!modData) return -2;
	memcpy(modData, data, size);
	modSize = size;
	memset(muted, 0, sizeof muted);
	if (loadModule() != 0) return -2;
	durationSec = dryRun(60.0 * 60.0);
	restart();
	applyLoop();
	return 0;
}

static void updateVu(void)
{
	for (int c = 0; c < mod->numchn && c < TRK_MAX_CH; c++)
	{
		const MP_CONTROL *ch = &mod->control[c];
		float v = 0;
		if (!muted[c] && ch->slave && !Voice_Stopped((SBYTE)ch->slavechn))
			v = ch->main.outvolume / 256.0f;
		if (v > 1) v = 1;
		vu[c] = v > vu[c] ? v : vu[c] * 0.85f;
	}
}

KEEP int trk_render(float *outL, float *outR, int frames)
{
	if (!mod || ended) return 0;
	if (!Player_Active()) { ended = 1; return 0; }
	int done = 0;
	while (done < frames)
	{
		int want = (frames - done + up - 1) / up;
		if (want > CHUNK) want = CHUNK;
		VC_WriteBytes((SBYTE *)mixBuf, (ULONG)(want * 2 * sizeof(float)));
		for (int i = 0; i < want && done < frames; i++)
		{
			const float l = mixBuf[i * 2], r = mixBuf[i * 2 + 1];
			for (int k = 1; k <= up && done < frames; k++, done++)
			{
				const float f = (float)k / up; /* linear steps up to the next frame */
				outL[done] = lastL + (l - lastL) * f;
				outR[done] = lastR + (r - lastR) * f;
			}
			lastL = l;
			lastR = r;
		}
		if (!Player_Active()) break;
	}
	playedSec += (double)done / rate;
	updateVu();
	return done;
}

KEEP double trk_position(void) { return playedSec; }
KEEP int trk_order(void) { return mod ? mod->sngpos : 0; }
KEEP int trk_pattern(void) { return mod && mod->sngpos < mod->numpos ? mod->positions[mod->sngpos] : 0; }
KEEP int trk_row(void) { return mod ? mod->patpos : 0; }
KEEP int trk_speed(void) { return mod ? mod->sngspd : 6; }
KEEP int trk_tempo(void) { return mod ? mod->bpm : 125; }
KEEP float trk_vu(int ch) { return ch >= 0 && ch < TRK_MAX_CH ? vu[ch] : 0.0f; }

KEEP int trk_voices(void)
{
	int n = 0;
	for (int v = 0; v < md_numchn; v++) if (!Voice_Stopped((SBYTE)v)) n++;
	return n;
}

KEEP void trk_mute(int ch, int on)
{
	if (!mod || ch < 0 || ch >= mod->numchn || ch >= TRK_MAX_CH) return;
	muted[ch] = on != 0;
	if (on) Player_Mute(ch);
	else Player_Unmute(ch);
}

KEEP void trk_seek(double seconds)
{
	if (!mod) return;
	restart();
	playedSec = dryRun(seconds);
	applyLoop();
	stopVoices(); /* no burst of the notes started in the skipped part */
	ended = !Player_Active();
}

KEEP void trk_set_order_row(int order, int row)
{
	if (!mod || order < 0 || order >= mod->numpos) return;
	Player_SetPosition((UWORD)order);
	mod->patbrk = (UWORD)(row < 0 ? 0 : row);
	ended = 0;
}

KEEP double trk_duration(void) { return durationSec; }

static int effectOf(int op, int arg, char *fx)
{
	static const char S3M[] = { 'A', 'D', 'E', 'F', 'I', 'Q', 'R', 'T', 'U' };
	static const char XM[] = { '4', '6', 'A', 'E', 'E', 'E', 'E', 'G', 'H', 'L', 'P', 'X', 'X' };
	static const char IT[] = { 'G', 'H', 'I', 'M', 'N', 'P', 'T', 'U', 'W', 'Y', 'Z', 'S' };
	if (op >= UNI_PTEFFECT0 && op <= UNI_PTEFFECTF) { *fx = "0123456789ABCDEF"[op - UNI_PTEFFECT0]; return arg; }
	if (op >= UNI_S3MEFFECTA && op <= UNI_S3MEFFECTU) { *fx = S3M[op - UNI_S3MEFFECTA]; return arg; }
	if (op >= UNI_XMEFFECT4 && op <= UNI_XMEFFECTX2)
	{
		*fx = XM[op - UNI_XMEFFECT4];
		if (op == UNI_XMEFFECTE1) return 0x10 | (arg & 15);
		if (op == UNI_XMEFFECTE2) return 0x20 | (arg & 15);
		if (op == UNI_XMEFFECTEA) return 0xA0 | (arg & 15);
		if (op == UNI_XMEFFECTEB) return 0xB0 | (arg & 15);
		if (op == UNI_XMEFFECTX1) return 0x10 | (arg & 15);
		if (op == UNI_XMEFFECTX2) return 0x20 | (arg & 15);
		return arg;
	}
	if (op >= UNI_ITEFFECTG && op <= UNI_ITEFFECTS0) { *fx = IT[op - UNI_ITEFFECTG]; return arg; }
	*fx = '?';
	return arg;
}

KEEP const char *trk_cell(int pattern, int row, int ch, int mask)
{
	int note = 0, ins = 0, vol = -1, fxp = 0;
	char fx = 0;
	if (mod && pattern >= 0 && pattern < mod->numpat && ch >= 0 && ch < mod->numchn && row >= 0 && row < mod->pattrows[pattern])
	{
		UBYTE *track = mod->tracks[mod->patterns[pattern * mod->numchn + ch]];
		UBYTE *r = track ? UniFindRow(track, (UWORD)row) : NULL;
		if (r)
		{
			UniSetRow(r);
			UBYTE op;
			while ((op = UniGetByte()) != 0)
			{
				if (op >= UNI_LAST) break;
				if (op == UNI_NOTE) note = UniGetByte() + 13; /* octaves as libopenmpt shows them */
				else if (op == UNI_INSTRUMENT) ins = UniGetByte() + 1;
				else if (op == UNI_KEYOFF) note = -1;
				else if (op == UNI_KEYFADE) { UniGetByte(); note = -3; }
				else if (op == UNI_VOLEFFECTS)
				{
					const int t = UniGetByte(), d = UniGetByte();
					if (t == VOL_VOLUME) vol = d;
				}
				else if (op >= UNI_PTEFFECT0 && unioperands[op] == 1 && !fx)
				{
					const int a = UniGetByte();
					fxp = effectOf(op, a, &fx);
				}
				else
					for (int k = 0; k < unioperands[op]; k++) UniGetByte();
			}
		}
	}
	trk_format_cell(cellBuf, sizeof cellBuf, mask, note, ins, vol, fx, fxp);
	return cellBuf;
}

KEEP const char *trk_info(void)
{
	char *p = infoBuf, *end = infoBuf + sizeof infoBuf;
	if (!mod) return "{}";
	p += snprintf(p, end - p, "{\"title\":");
	trk_json_str(&p, end, mod->songname, 64);
	p += snprintf(p, end - p, ",\"type\":");
	trk_json_str(&p, end, mod->modtype, 64);
	p += snprintf(p, end - p, ",\"channels\":%d,\"samples\":[", mod->numchn);
	for (int i = 0; i < mod->numsmp && p < end - 512; i++)
	{
		if (i) *p++ = ',';
		trk_json_str(&p, end, mod->samples[i].samplename, 32);
	}
	p += snprintf(p, end - p, "],\"instruments\":[");
	for (int i = 0; (mod->flags & UF_INST) && i < mod->numins && p < end - 512; i++)
	{
		if (i) *p++ = ',';
		trk_json_str(&p, end, mod->instruments[i].insname, 32);
	}
	p += snprintf(p, end - p, "],\"orders\":[");
	for (int i = 0; i < mod->numpos && p < end - 64; i++)
		p += snprintf(p, end - p, "%s%d", i ? "," : "", mod->positions[i]);
	p += snprintf(p, end - p, "],\"patternRows\":[");
	for (int i = 0; i < mod->numpat && p < end - 64; i++)
		p += snprintf(p, end - p, "%s%d", i ? "," : "", mod->pattrows[i]);
	const long v = MikMod_GetVersion();
	p += snprintf(p, end - p, "],\"library\":\"libmikmod %ld.%ld.%ld\"}", (v >> 16) & 255, (v >> 8) & 255, v & 255);
	return infoBuf;
}

/* Parameters: see the enum above. Stereo and reverb change at once; the mixer mode
   (interpolation, HQ mixer, surround, low-pass) on the next trk_open (the app reloads) */
KEEP void trk_set(int param, int value)
{
	if (param == 90) { looping = value != 0; applyLoop(); return; }
	if (param < 0 || param >= 8) return;
	if (param == P_STEREO) value = value < 0 ? 0 : value > 100 ? 100 : value;
	opt[param] = value;
	if (!inited) return;
	md_reverb = (UBYTE)(opt[P_REVERB] < 0 ? 0 : opt[P_REVERB] > 15 ? 15 : opt[P_REVERB]);
	md_pansep = (UBYTE)(opt[P_STEREO] * 128 / 100);
}

KEEP void trk_close(void)
{
	if (mod) { Player_Stop(); Player_Free(mod); mod = NULL; }
	free(modData);
	modData = NULL;
	modSize = 0;
}
