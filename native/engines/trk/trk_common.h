/*
 * Shared bits of the tracker engines that sit next to libopenmpt and pt2-clone in the
 * tracker worklet (libxmp, libmikmod). Each engine is its own WebAssembly module and
 * exports the same trk_* interface, so one JavaScript class drives them all:
 *
 *   trk_open(data, size, rate) -> 0 ok      trk_render(L, R, frames) -> frames (0 = end)
 *   trk_position() seconds                  trk_order/pattern/row/speed/tempo/voices()
 *   trk_vu(ch) 0..1                         trk_mute(ch, on)
 *   trk_seek(seconds)                       trk_set_order_row(order, row)
 *   trk_duration() seconds                  trk_cell(pattern, row, ch, mask) -> text
 *   trk_info() -> JSON                      trk_set(param, value)   trk_close()
 */
#ifndef TRK_COMMON_H
#define TRK_COMMON_H
#include <stdio.h>
#include <string.h>
#include <emscripten/emscripten.h>

#define KEEP EMSCRIPTEN_KEEPALIVE
#define TRK_MAX_CH 64

static const char TRK_NOTES[12][3] = { "C-", "C#", "D-", "D#", "E-", "F-", "F#", "G-", "G#", "A-", "A#", "B-" };

/* JSON string: printable ASCII only (module texts are in all kinds of old code pages) */
static void trk_json_str(char **p, const char *end, const char *s, int maxLen)
{
	*(*p)++ = '"';
	for (int i = 0; s && i < maxLen && s[i] && *p < end - 8; i++)
	{
		unsigned char c = (unsigned char)s[i];
		if (c == '"' || c == '\\') { *(*p)++ = '\\'; *(*p)++ = (char)c; }
		else if (c < 0x20 || c >= 0x7F) *(*p)++ = ' ';
		else *(*p)++ = (char)c;
	}
	*(*p)++ = '"';
}

/* A cell like the pattern view draws libopenmpt's: "C-5 01 v40 A0F" and its highlight
   mask "nnn ii vvv eff" (n note, i instrument, v volume, e effect, '.' empty).
   note: 0 none, 1.. = C-0 upwards, -1 key off, -2 note cut, -3 fade */
static void trk_format_cell(char *out, size_t size, int mask, int note, int ins, int vol, char fxc, int fxp)
{
	char n[4] = "...", in[3] = "..", v[4] = "...", e[4] = "...";
	char hn[4] = "...", hi[3] = "..", hv[4] = "...", he[4] = "...";
	if (note > 0 && note <= 120)
	{
		snprintf(n, sizeof n, "%s%d", TRK_NOTES[(note - 1) % 12], ((note - 1) / 12) % 10);
		memcpy(hn, "nnn", 3);
	}
	else if (note == -1) { memcpy(n, "===", 3); memcpy(hn, "nnn", 3); }
	else if (note == -2) { memcpy(n, "^^^", 3); memcpy(hn, "nnn", 3); }
	else if (note == -3) { memcpy(n, "~~~", 3); memcpy(hn, "nnn", 3); }
	if (ins > 0)
	{
		snprintf(in, sizeof in, "%02X", ins & 0xFF);
		memcpy(hi, "ii", 2);
	}
	if (vol >= 0)
	{
		snprintf(v, sizeof v, "v%02d", vol > 99 ? 99 : vol);
		memcpy(hv, "vvv", 3);
	}
	if (fxc)
	{
		snprintf(e, sizeof e, "%c%02X", fxc, fxp & 0xFF);
		memcpy(he, "eff", 3);
	}
	if (mask)
		snprintf(out, size, "%s %s %s %s", hn, hi, hv, he);
	else
		snprintf(out, size, "%s %s %s %s", n, in, v, e);
}

#endif
