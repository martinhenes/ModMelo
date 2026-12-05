#!/usr/bin/env python3
"""Hand-assembles a tiny 2-subtune SNDH (68000 code driving the YM2149) for testing.
Usage: make-test-sndh.py [out.sndh]"""
import struct, sys

out = sys.argv[1] if len(sys.argv) > 1 else __file__.rsplit('/', 1)[0] + '/test.sndh'
w = lambda *v: b''.join(struct.pack('>H', x & 0xffff) for x in v)

def period(f): return round(2000000 / (16 * f))
notes = {'C': 261.63, 'D': 293.66, 'E': 329.63, 'F': 349.23, 'G': 392.0, 'A': 440.0, 'B': 493.88, 'c': 523.25}
mel1 = [period(notes[n]) for n in 'CEGcGECEDFADAFDB'[:16]]
mel2 = [period(notes[n] * 1.5) for n in 'cBAGFEDCDEFGABcG'[:16]]

# ---- header tags ----
tags = b'SNDH'
tags += b'TITL' + b'SampL Test Tune\0'
tags += b'COMM' + b'SampL Music Player\0'
tags += b'RIPP' + b'Hand assembled\0'
tags += b'YEAR' + b'2026\0'
tags += b'TC50\0'
tags += b'##02\0'
if len(tags) % 2: tags += b'\0'
sn_pos = len(tags)              # !#SN offsets are relative to the tag start
names = [b'Arpeggio\0', b'Scale\0']
sn = b'!#SN'
off = 4 + 2 * len(names)
for n in names: sn += struct.pack('>H', off); off += len(n)
sn += b''.join(names)
tags += sn
if len(tags) % 2: tags += b'\0'
tags += b'TIME' + w(10, 12)
tags += b'HDNS'
header_len = 12 + len(tags)
if header_len % 2: tags += b'\0'; header_len += 1

def psg(reg, val): return w(0x11FC, val, 0x8800) if False else w(0x11FC, reg, 0x8800, 0x11FC, val, 0x8802)
def psg_d(reg, dn): return w(0x11FC, reg, 0x8800, 0x11C0 | dn, 0x8802)

base = header_len
code = bytearray()
fix = []  # (offset of ext word, label)
def here(): return base + len(code)

init = here()
fix.append((here() + 2, 'vars')); code += w(0x41FA, 0)       # lea vars(pc),a0
code += w(0x3080)                                            # move.w d0,(a0)
code += w(0x4268, 2)                                         # clr.w 2(a0)
code += psg(7, 0x3C)                                         # tone A+B on, noise off
code += w(0x4E75)
exit_ = here()
for r in (8, 9, 10): code += psg(r, 0)
code += w(0x4E75)
play = here()
fix.append((here() + 2, 'vars')); code += w(0x41FA, 0)       # lea vars(pc),a0
code += w(0x3228, 2)                                         # move.w 2(a0),d1
code += w(0x5268, 2)                                         # addq.w #1,2(a0)
code += w(0x3401)                                            # move.w d1,d2
code += w(0xE649)                                            # lsr.w #3,d1
code += w(0x0241, 15)                                        # andi.w #15,d1
code += w(0xD241)                                            # add.w d1,d1
fix.append((here() + 2, 'mel1')); code += w(0x43FA, 0)       # lea mel1(pc),a1
code += w(0x0C50, 2)                                         # cmpi.w #2,(a0)
code += w(0x6604)                                            # bne.s +4
fix.append((here() + 2, 'mel2')); code += w(0x43FA, 0)       # lea mel2(pc),a1
code += w(0x3631, 0x1000)                                    # move.w 0(a1,d1.w),d3
code += psg_d(0, 3) + w(0xE04B) + psg_d(1, 3)                # period A
code += w(0x0242, 7, 0x780F, 0x9842)                         # d4 = 15 - (frame & 7)
code += psg_d(8, 4)                                          # volume A
code += w(0x3631, 0x1000, 0xD643)                            # d3 = period*2 (bass)
code += psg_d(2, 3) + w(0xE04B) + psg_d(3, 3)                # period B
code += psg(9, 10)                                           # volume B
code += w(0x4E75)
labels = {}
labels['mel1'] = here(); code += w(*mel1)
labels['mel2'] = here(); code += w(*mel2)
labels['vars'] = here(); code += w(0, 0)
for pos, lab in fix:
    i = pos - base
    code[i:i + 2] = struct.pack('>h', labels[lab] - pos)

head = w(0x6000, init - 2, 0x6000, exit_ - 6, 0x6000, play - 10)
data = head + tags + bytes(code)
assert len(head + tags) == header_len
open(out, 'wb').write(data)
print(f'wrote {out} ({len(data)} bytes)')
