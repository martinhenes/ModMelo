#!/usr/bin/env python3
"""Create small self-made test tunes (no copyrighted music):
  test_psid.sid  - PSID v2, 3 subsongs (startSong = 2), 3 voices, VBI player
  test_min.mus  - minimal Sidplayer MUS (silent)
  test_rsid_basic.sid - RSID with the C64 BASIC flag (needs ROMs -> must be rejected)
Usage: python3 make_test_sid.py [outdir]
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from xa_mini import Asm  # noqa: E402

PAL_CLOCK = 985248.0


def sid_freq(midi):
    hz = 440.0 * 2 ** ((midi - 69) / 12)
    return int(round(hz * 16777216 / PAL_CLOCK))


# three melodies of 16 notes (MIDI numbers), one per subsong
MELODIES = [
    [60, 64, 67, 72, 67, 64, 60, 64, 65, 69, 72, 77, 72, 69, 65, 69],  # C major arpeggios
    [57, 60, 64, 69, 64, 60, 57, 60, 55, 59, 62, 67, 62, 59, 55, 59],  # A minor / G
    [62, 62, 69, 69, 71, 71, 69, 67, 67, 66, 66, 64, 64, 62, 62, 57],  # simple tune
]
WAVES = [0x20, 0x40, 0x10]  # sawtooth, pulse, triangle for voice 1 per subsong
SPEEDS = [8, 6, 10]          # frames per note

lo = [sid_freq(n) & 0xff for m in MELODIES for n in m]
hi = [sid_freq(n) >> 8 for m in MELODIES for n in m]

SRC = f"""
        * = $1000
init    jmp doinit
play    jmp doplay

doinit  sta song
        tax
        lda speeds,x
        sta speed
        lda waves,x
        sta wave
        lda #0
        sta noteidx
        sta counter
        ldx #$18
clr     sta $d400,x
        dex
        bpl clr
        lda #$0f
        sta $d418
        lda #$08
        sta $d403
        sta $d40a
        lda #$09
        sta $d405
        sta $d40c
        lda #$0a
        sta $d413
        lda #$a8
        sta $d406
        lda #$f9
        sta $d40d
        lda #$00
        sta $d414
        rts

doplay  dec counter
        bpl done
        lda speed
        sta counter
        lda song
        asl
        asl
        asl
        asl
        ora noteidx
        tax
        lda wave
        sta $d404
        lda #$40
        sta $d40b
        lda #$80
        sta $d412
        lda freqlo,x
        sta $d400
        lda freqhi,x
        sta $d401
        lda freqhi,x
        lsr
        sta $d408
        lda freqlo,x
        sta $d407
        lda noteidx
        and #$03
        bne nodrum
        lda #$28
        sta $d40f
        lda #$81
        sta $d412
nodrum  lda wave
        ora #$01
        sta $d404
        lda #$41
        sta $d40b
        inc noteidx
        lda noteidx
        and #$0f
        sta noteidx
done    rts

song    .byt 0
speed   .byt 0
wave    .byt 0
noteidx .byt 0
counter .byt 0
speeds  .byt {','.join(str(s) for s in SPEEDS)}
waves   .byt {','.join(f'${w:02x}' for w in WAVES)}
freqlo  .byt {','.join(f'${b:02x}' for b in lo)}
freqhi  .byt {','.join(f'${b:02x}' for b in hi)}
"""


def assemble(src):
    a = Asm(src)
    a.run_pass(False); a.run_pass(False); a.run_pass(True)
    return bytes(a.out)


def text32(s):
    b = s.encode('latin-1')[:32]
    return b + bytes(32 - len(b))


def header(magic, init, play, songs, start, flags, name, author, released, load=0):
    w = lambda x: bytes([(x >> 8) & 0xff, x & 0xff])  # big endian
    h = magic + w(2) + w(0x7c) + w(load) + w(init) + w(play) + w(songs) + w(start)
    h += bytes(4)  # speed: all VBI
    h += text32(name) + text32(author) + text32(released)
    h += w(flags) + bytes([0, 0, 0, 0])
    assert len(h) == 0x7c
    return h


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
    code = assemble(SRC)
    # flags: clock PAL (bits 2-3 = 01), SID 6581 (bits 4-5 = 01)
    psid = header(b'PSID', 0x1000, 0x1003, 3, 2, 0x14, 'Test Tune', 'Ren\xe9 Testér', '2026 SampL') + bytes([0x00, 0x10]) + code
    open(os.path.join(out, 'test_psid.sid'), 'wb').write(psid)
    # RSID with BASIC flag (bit 1): requires BASIC ROM -> engine must report an error
    basic = bytes([0x01, 0x08, 0x0b, 0x08, 0x0a, 0x00, 0x99, 0x22, 0x48, 0x22, 0x00, 0x00, 0x00])
    rsid = header(b'RSID', 0, 0, 1, 1, 0x16, 'Basic RSID', 'Test', '2026') + basic
    open(os.path.join(out, 'test_rsid_basic.sid'), 'wb').write(rsid)
    # minimal Sidplayer MUS (same bytes as libsidplayfp tests/TestMUS.cpp): loads, plays silence
    mus = bytes([0x52, 0x53, 4, 0, 4, 0, 4, 0, 0, 0, 1, 0x4f, 0, 0, 1, 0x4f, 0, 1, 1, 0x4f, 13, 13, 13, 13, 13, 0])
    open(os.path.join(out, 'test_min.mus'), 'wb').write(mus)
    print(f'test_psid.sid: {len(psid)} bytes (code {len(code)}), test_rsid_basic.sid: {len(rsid)} bytes')


if __name__ == '__main__':
    main()
