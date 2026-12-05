#!/usr/bin/env python3
"""Generate tiny, self-made test tunes for every format the gme engine supports.

Each file contains a few bytes of hand-assembled driver code (or register-write
logs) that play a square/FM tone and toggle its pitch, so a working emulator
produces clearly non-silent output. Run: python3 make_testfiles.py [outdir]
"""
import gzip
import os
import struct
import sys

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)


def le16(v): return struct.pack("<H", v)
def le32(v): return struct.pack("<I", v)
def be16(v): return struct.pack(">H", v & 0xFFFF)
def pad(s, n): return s.encode("latin-1")[:n].ljust(n, b"\0")


def write(name, data):
    with open(os.path.join(OUT, name), "wb") as f:
        f.write(data)
    print(f"{name}: {len(data)} bytes")


# ---------------------------------------------------------------- VGM / VGZ
def make_vgm():
    cmds = bytearray()

    def sn(v): cmds.extend([0x50, v])
    def ym(a, d, port=0): cmds.extend([0x52 + port, a, d])
    def wait(samples):
        while samples > 0:
            n = min(samples, 0xFFFF)
            cmds.extend([0x61]) ; cmds.extend(le16(n))
            samples -= n

    # YM2612 channel 1: algorithm 7 (all four operators are carriers), sustained tone
    ym(0x22, 0x00); ym(0x27, 0x00); ym(0x28, 0x00); ym(0x2B, 0x00)
    for op in (0x00, 0x04, 0x08, 0x0C):
        ym(0x30 + op, 0x01)   # DT=0 MUL=1
        ym(0x40 + op, 0x18)   # TL
        ym(0x50 + op, 0x1F)   # AR max
        ym(0x60 + op, 0x00)   # D1R
        ym(0x70 + op, 0x00)   # D2R
        ym(0x80 + op, 0x0F)   # SL=0 RR=15
        ym(0x90 + op, 0x00)
    ym(0xB0, 0x07); ym(0xB4, 0xC0)
    loop_start = None

    # SN76489 channel 0 at volume max; tone N = 3579545 / (32 f)
    def sn_tone(n):
        sn(0x80 | (n & 0x0F)); sn((n >> 4) & 0x3F)
    sn(0x90)              # ch0 attenuation 0
    sn(0xBF); sn(0xDF); sn(0xFF)  # other channels silent

    def ym_note(freq, block=4):
        fs = 7670453 / 144
        fnum = int(round(freq * (1 << 20) / fs / (1 << (block - 1))))
        ym(0x28, 0x00)
        ym(0xA4, (block << 3) | (fnum >> 8)); ym(0xA0, fnum & 0xFF)
        ym(0x28, 0xF0)

    loop_start = len(cmds)
    melody = [(220, 254), (277, 203), (330, 170), (440, 127)]
    for f, n in melody:
        ym_note(f); sn_tone(n)
        wait(44100 // 2)
    cmds.append(0x66)

    total = 4 * (44100 // 2)
    # GD3 tag (UTF-16LE strings)
    fields = ["gme test tune", "", "gme engine tests", "", "Sega Mega Drive / Genesis", "",
              "SampL éè \"quoted\"", "", "2026", "make_testfiles.py", "generated"]
    gd3body = b"".join(s.encode("utf-16-le") + b"\0\0" for s in fields)
    gd3 = b"Gd3 " + le32(0x100) + le32(len(gd3body)) + gd3body

    hdr = bytearray(0x100)
    hdr[0:4] = b"Vgm "
    data_off = 0x100
    eof = data_off + len(cmds) + len(gd3)
    struct.pack_into("<I", hdr, 0x04, eof - 4)
    struct.pack_into("<I", hdr, 0x08, 0x150)
    struct.pack_into("<I", hdr, 0x0C, 3579545)      # SN76489
    struct.pack_into("<I", hdr, 0x14, data_off + len(cmds) - 0x14)  # GD3 offset
    struct.pack_into("<I", hdr, 0x18, total)
    struct.pack_into("<I", hdr, 0x1C, data_off + loop_start - 0x1C)
    struct.pack_into("<I", hdr, 0x20, total)
    struct.pack_into("<I", hdr, 0x24, 60)
    struct.pack_into("<H", hdr, 0x28, 0x0009)       # SN feedback
    hdr[0x2A] = 16                                  # SN shift width
    struct.pack_into("<I", hdr, 0x2C, 7670453)      # YM2612
    struct.pack_into("<I", hdr, 0x34, data_off - 0x34)
    vgm = bytes(hdr) + bytes(cmds) + gd3
    write("test.vgm", vgm)
    write("test.vgz", gzip.compress(vgm, mtime=0))


# ---------------------------------------------------------------- NSF / NSFE
# 6502 driver at $8000. init: enable pulse 1, period from table[song]; play: toggle pitch every 32 frames.
NSF_CODE = bytearray(0x60)
NSF_CODE[0x00:0x22] = bytes([
    0xAA,                    # 8000 TAX
    0xA9, 0x0F, 0x8D, 0x15, 0x40,  # LDA #$0F / STA $4015
    0xA9, 0xBF, 0x8D, 0x00, 0x40,  # LDA #$BF / STA $4000 (duty 50%, const vol 15)
    0xA9, 0x08, 0x8D, 0x01, 0x40,  # LDA #$08 / STA $4001 (sweep off)
    0xBD, 0x50, 0x80,              # LDA $8050,X
    0x85, 0x01,                    # STA $01
    0x8D, 0x02, 0x40,              # STA $4002
    0xA9, 0x00, 0x8D, 0x03, 0x40,  # LDA #0 / STA $4003
    0xA9, 0x00, 0x85, 0x00,        # LDA #0 / STA $00
    0x60,                          # RTS
])
NSF_CODE[0x30:0x42] = bytes([
    0xE6, 0x00,              # 8030 INC $00
    0xA5, 0x00,              # LDA $00
    0x29, 0x1F,              # AND #$1F
    0xD0, 0x09,              # BNE rts
    0xA5, 0x01,              # LDA $01
    0x49, 0x40,              # EOR #$40
    0x85, 0x01,              # STA $01
    0x8D, 0x02, 0x40,        # STA $4002
    0x60,                    # RTS
])
NSF_CODE[0x50:0x52] = bytes([0xFD, 0xA9])  # pulse periods: ~440 Hz, ~660 Hz


def make_nsf():
    h = bytearray(0x80)
    h[0:5] = b"NESM\x1a"
    h[5] = 1
    h[6] = 2          # songs
    h[7] = 1          # first song (1-based)
    struct.pack_into("<HHH", h, 8, 0x8000, 0x8000, 0x8030)
    h[0x0E:0x2E] = pad("gme NSF test", 32)
    h[0x2E:0x4E] = pad("Caf\xe9 Composer", 32)  # Latin-1 byte -> must become '?'
    h[0x4E:0x6E] = pad("2026 test", 32)
    struct.pack_into("<H", h, 0x6E, 16639)
    struct.pack_into("<H", h, 0x78, 19997)
    write("test.nsf", bytes(h) + bytes(NSF_CODE))


def make_nsfe():
    def chunk(cid, data): return le32(len(data)) + cid + data
    info = struct.pack("<HHH", 0x8000, 0x8000, 0x8030) + bytes([0, 0, 2, 0])
    auth = b"gme NSFE test\0Test Artist\x002026\0ripper\0"
    tlbl = b"Low tone\0High tone\0"
    time = le32(12000) + le32(9000)
    fade = le32(2000) + le32(1000)
    data = (b"NSFE" + chunk(b"INFO", info) + chunk(b"DATA", bytes(NSF_CODE)) +
            chunk(b"auth", auth) + chunk(b"tlbl", tlbl) + chunk(b"time", time) +
            chunk(b"fade", fade) + chunk(b"NEND", b""))
    write("test.nsfe", data)


# ---------------------------------------------------------------- GBS
def make_gbs():
    load = 0x0400
    code = bytearray(0x60)
    init = bytes([
        0x3E, 0x80, 0xE0, 0x26,   # NR52 = $80 power on
        0x3E, 0x77, 0xE0, 0x24,   # NR50 = $77
        0x3E, 0x11, 0xE0, 0x25,   # NR51 = $11 ch1 L+R
        0x3E, 0x80, 0xE0, 0x11,   # NR11 duty 50%
        0x3E, 0xF0, 0xE0, 0x12,   # NR12 vol 15
        0x3E, 0xD6, 0xE0, 0x13,   # NR13 = $D6 (440 Hz -> $6D6)
        0xE0, 0x81,               # LDH ($81),A
        0x3E, 0x86, 0xE0, 0x14,   # NR14 = trigger | 6
        0xAF, 0xE0, 0x80,         # XOR A / LDH ($80),A
        0xC9,                     # RET
    ])
    play = bytes([
        0xF0, 0x80, 0x3C, 0xE0, 0x80,  # counter++
        0xE6, 0x1F, 0xC0,              # AND $1F / RET NZ
        0xF0, 0x81, 0xEE, 0x40,        # LDH A,($81) / XOR $40
        0xE0, 0x81, 0xE0, 0x13,        # store & NR13
        0xC9,
    ])
    code[0:len(init)] = init
    code[0x30:0x30 + len(play)] = play
    h = bytearray(0x70)
    h[0:4] = b"GBS\x01"
    h[4] = 1; h[5] = 1
    struct.pack_into("<HHHH", h, 6, load, load, load + 0x30, 0xFFFE)
    h[0x0E] = 0; h[0x0F] = 0          # vblank timing
    h[0x10:0x30] = pad("gme GBS test", 32)
    h[0x30:0x50] = pad("Test Author", 32)
    h[0x50:0x70] = pad("2026", 32)
    write("test.gbs", bytes(h) + bytes(code))


# ---------------------------------------------------------------- AY (ZX Spectrum)
def z80_ay_write(reg, val):
    # LD BC,$FFFD / LD A,reg / OUT (C),A / LD B,$BF / LD A,val / OUT (C),A
    return bytes([0x01, 0xFD, 0xFF, 0x3E, reg, 0xED, 0x79, 0x06, 0xBF, 0x3E, val, 0xED, 0x79])


def make_ay():
    base = 0x8000
    var = 0x9000
    init = (z80_ay_write(0, 0xFC) + z80_ay_write(1, 0x00) + z80_ay_write(7, 0x3E) +
            z80_ay_write(8, 0x0F) +
            bytes([0x3E, 0xFC, 0x32, var + 1 & 0xFF, (var + 1) >> 8,   # LD A,$FC / LD (var+1),A
                   0xAF, 0x32, var & 0xFF, var >> 8, 0xC9]))            # XOR A / LD (var),A / RET
    play = bytes([
        0x3A, var & 0xFF, var >> 8, 0x3C, 0x32, var & 0xFF, var >> 8,   # counter++
        0xE6, 0x0F, 0xC0,                                                # AND $0F / RET NZ
        0x3A, (var + 1) & 0xFF, (var + 1) >> 8, 0xEE, 0x54,              # LD A,(var+1) / XOR $54
        0x32, (var + 1) & 0xFF, (var + 1) >> 8, 0x5F,                    # store / LD E,A
        0x01, 0xFD, 0xFF, 0x3E, 0x00, 0xED, 0x79, 0x06, 0xBF, 0x7B, 0xED, 0x79,  # reg0 = E
        0xC9,
    ])
    code = bytearray(0x100)
    code[0:len(init)] = init
    code[0x80:0x80 + len(play)] = play

    # Layout (all pointers are signed BE16 relative to the pointer's own position)
    f = bytearray()
    f += b"ZXAYEMUL"          # 0
    f += bytes([0, 0])        # 8 vers, player
    f += be16(0)              # 10 special player
    f += be16(0)              # 12 author ptr (patched)
    f += be16(0)              # 14 misc ptr (patched)
    f += bytes([0, 0])        # 16 max_track=0 first_track=0
    f += be16(0)              # 18 track table ptr (patched)
    tracks = len(f)           # 20: name ptr, data ptr
    f += be16(0) + be16(0)
    data = len(f)             # 24: song data (14 bytes)
    f += bytes([0, 1, 2, 3]) + be16(50 * 12) + be16(50 * 2) + bytes([0, 0]) + be16(0) + be16(0)
    points = len(f)           # 38: sp, init, interrupt
    f += be16(0xF000) + be16(base) + be16(base + 0x80)
    blocks = len(f)           # 44: addr, len, offset ; terminator
    f += be16(base) + be16(len(code)) + be16(0) + be16(0)
    strings = {}
    for key, s in (("author", b"AY Test Author\0"), ("misc", b"made by make_testfiles.py\0"),
                   ("name", b"gme AY test\0")):
        strings[key] = len(f); f += s
    code_pos = len(f)
    f += code

    def setp(at, target): f[at:at + 2] = be16(target - at)
    setp(12, strings["author"]); setp(14, strings["misc"]); setp(18, tracks)
    setp(tracks, strings["name"]); setp(tracks + 2, data)
    setp(data + 10, points); setp(data + 12, blocks)
    setp(blocks + 4, code_pos)
    write("test.ay", bytes(f))


# ---------------------------------------------------------------- KSS (MSX)
def make_kss():
    load = 0x4000
    var = 0xC000

    def w(reg, val): return bytes([0x3E, reg, 0xD3, 0xA0, 0x3E, val, 0xD3, 0xA1])
    init = (w(0, 0xFE) + w(1, 0x00) + w(7, 0x3E) + w(8, 0x0F) +
            bytes([0x3E, 0xFE, 0x32, (var + 1) & 0xFF, (var + 1) >> 8,
                   0xAF, 0x32, var & 0xFF, var >> 8, 0xC9]))
    play = bytes([
        0x3A, var & 0xFF, var >> 8, 0x3C, 0x32, var & 0xFF, var >> 8,
        0xE6, 0x0F, 0xC0,
        0x3A, (var + 1) & 0xFF, (var + 1) >> 8, 0xEE, 0x56,
        0x32, (var + 1) & 0xFF, (var + 1) >> 8, 0x5F,
        0x3E, 0x00, 0xD3, 0xA0, 0x7B, 0xD3, 0xA1,
        0xC9,
    ])
    code = bytearray(0x80)
    code[0:len(init)] = init
    code[0x40:0x40 + len(play)] = play
    h = b"KSCC" + struct.pack("<HHHH", load, len(code), load, load + 0x40) + bytes([0, 0, 0, 0])
    write("test.kss", h + bytes(code))


# ---------------------------------------------------------------- HES (PC Engine)
def make_hes():
    # MPR0=$FF (I/O), MPR1=$F8 (RAM), MPR2=$00 -> ROM bank 0 at logical $4000
    code = bytearray()

    def sta(val, addr): code.extend([0xA9, val, 0x8D, addr & 0xFF, addr >> 8])
    sta(0xFF, 0x0801)        # main volume
    sta(0x00, 0x0800)        # select channel 0
    sta(0x00, 0x0804)        # channel off, reset wave index
    for i in range(32):      # square waveform
        sta(0x1F if i < 16 else 0x00, 0x0806)
    sta(0xFE, 0x0802)        # frequency ~440 Hz
    sta(0x00, 0x0803)
    sta(0xFF, 0x0805)        # balance L/R
    sta(0x9F, 0x0804)        # enable, volume 31
    code.append(0x60)        # RTS
    h = bytearray(0x20)
    h[0:4] = b"HESM"
    h[4] = 0; h[5] = 0
    struct.pack_into("<H", h, 6, 0x4000)
    h[8:16] = bytes([0xFF, 0xF8, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
    h[16:20] = b"DATA"
    struct.pack_into("<III", h, 20, len(code), 0, 0)
    write("test.hes", bytes(h) + bytes(code))


# ---------------------------------------------------------------- SAP (Atari POKEY)
def make_sap():
    init_addr, play_addr = 0x2000, 0x2020
    code = bytearray(0x40)
    init = bytes([
        0xA9, 0x03, 0x8D, 0x0F, 0xD2,   # SKCTL = 3
        0xA9, 0x00, 0x8D, 0x08, 0xD2,   # AUDCTL = 0
        0xA9, 71, 0x8D, 0x00, 0xD2,     # AUDF1 = 71 (~440 Hz)
        0x85, 0x81,                     # STA $81
        0xA9, 0xAF, 0x8D, 0x01, 0xD2,   # AUDC1 = pure tone vol 15
        0xA9, 0x00, 0x85, 0x80,         # counter = 0
        0x60,
    ])
    play = bytes([
        0xE6, 0x80, 0xA5, 0x80, 0x29, 0x1F, 0xD0, 0x09,
        0xA5, 0x81, 0x49, 0x20, 0x85, 0x81, 0x8D, 0x00, 0xD2,
        0x60,
    ])
    code[0:len(init)] = init
    code[0x20:0x20 + len(play)] = play
    hdr = (b'SAP\r\nAUTHOR "SAP Test Author"\r\nNAME "gme SAP test"\r\nDATE "2026"\r\n'
           b'SONGS 2\r\nTYPE B\r\nINIT 2000\r\nPLAYER 2020\r\nTIME 00:10.000\r\nTIME 00:05.500\r\n')
    blk = b"\xff\xff" + le16(init_addr) + le16(init_addr + len(code) - 1) + bytes(code)
    write("test.sap", hdr + blk)


# ---------------------------------------------------------------- SPC (SNES)
def make_spc():
    ram = bytearray(0x10000)
    # SPC700 driver at $0200: FLG=$20, KON=1, loop forever
    ram[0x200:0x20E] = bytes([0x8F, 0x6C, 0xF2, 0x8F, 0x20, 0xF3,   # MOV $F2,#$6C / MOV $F3,#$20
                              0x8F, 0x4C, 0xF2, 0x8F, 0x01, 0xF3,   # MOV $F2,#$4C / MOV $F3,#$01
                              0x2F, 0xFE])                          # BRA -2
    # sample directory at $0300 -> BRR at $0400 (square wave, two looping blocks)
    ram[0x300:0x304] = le16(0x400) + le16(0x400)
    ram[0x400:0x409] = bytes([0xC0]) + bytes([0x77] * 8)
    ram[0x409:0x412] = bytes([0xC3]) + bytes([0x99] * 8)
    ram[0xF1] = 0x00
    dsp = bytearray(128)
    dsp[0x00] = 0x60; dsp[0x01] = 0x60          # V0 volume
    dsp[0x02:0x04] = le16(0x070A)               # pitch -> ~440 Hz with 32-sample period
    dsp[0x04] = 0                               # SRCN
    dsp[0x05] = 0x8F; dsp[0x06] = 0xE0; dsp[0x07] = 0x7F
    dsp[0x0C] = 0x7F; dsp[0x1C] = 0x7F          # main volume
    dsp[0x5D] = 0x03                            # DIR = $0300
    dsp[0x6C] = 0x20                            # echo writes off
    dsp[0x6D] = 0x80
    h = bytearray(0x100)
    h[0:33] = b"SNES-SPC700 Sound File Data v0.30"
    h[0x21] = 0x1A; h[0x22] = 0x1A; h[0x23] = 0x1A; h[0x24] = 30
    struct.pack_into("<H", h, 0x25, 0x0200)
    h[0x27] = 0; h[0x28] = 0; h[0x29] = 0; h[0x2A] = 0x02; h[0x2B] = 0xEF
    h[0x2E:0x4E] = pad("gme SPC test", 32)
    h[0x4E:0x6E] = pad("Test Game", 32)
    h[0x6E:0x7E] = pad("dumper", 16)
    h[0x7E:0x9E] = pad("comment with \\ backslash", 32)
    h[0x9E:0xA9] = pad("12/01/2026", 11)
    h[0xA9:0xAC] = pad("15", 3)
    h[0xAC:0xB1] = pad("3000", 5)
    h[0xB1:0xD1] = pad("SPC Test Artist", 32)
    spc = bytes(h) + bytes(ram) + bytes(dsp) + bytes(64) + bytes(64)
    write("test.spc", spc)


# ---------------------------------------------------------------- GYM (Mega Drive register log)
def make_gym():
    body = bytearray()

    def ym(a, d, port=0): body.extend([1 + port, a, d])
    def psg(v): body.extend([3, v])
    ym(0x22, 0); ym(0x27, 0); ym(0x2B, 0)
    for op in (0x00, 0x04, 0x08, 0x0C):
        ym(0x30 + op, 0x01); ym(0x40 + op, 0x18); ym(0x50 + op, 0x1F)
        ym(0x60 + op, 0); ym(0x70 + op, 0); ym(0x80 + op, 0x0F); ym(0x90 + op, 0)
    ym(0xB0, 0x07); ym(0xB4, 0xC0)
    psg(0x90); psg(0xBF); psg(0xDF); psg(0xFF)
    fs = 7670453 / 144
    for f, n in [(220, 254), (330, 170), (262, 213), (392, 142)] * 2:
        fnum = int(round(f * (1 << 20) / fs / 8))
        ym(0x28, 0x00); ym(0xA4, (4 << 3) | (fnum >> 8)); ym(0xA0, fnum & 0xFF); ym(0x28, 0xF0)
        psg(0x80 | (n & 0x0F)); psg((n >> 4) & 0x3F)
        body.extend([0] * 30)   # 30 frames = 0.5 s
    h = (b"GYMX" + pad("gme GYM test", 32) + pad("Test Game", 32) + pad("2026", 32) +
         pad("make_testfiles.py", 32) + pad("dumper", 32) + pad("generated", 256) +
         le32(0) + le32(0))
    write("test.gym", h + bytes(body))


make_vgm()
make_nsf()
make_nsfe()
make_gbs()
make_ay()
make_kss()
make_hes()
make_sap()
make_spc()
make_gym()
