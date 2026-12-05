#!/usr/bin/env python3
"""
Minimal 6502 assembler replacing `xa -R -G file.a65 -o file.o65` +
`od ... | sed ...` for the three .a65 sources shipped with libsidplayfp
(psiddrv.a65, sidtune/sidplayer1.a65, sidtune/sidplayer2.a65).

It writes the same o65 relocatable object (header, text segment, empty undef
list, text/data relocation tables, no exported globals) as a comma separated
list of hex bytes ready to be #included into a C array.

Supported syntax (all that these sources use): labels, `name = expr`,
`* = expr`, .byt/.byte/.word/.end, ; and /* */ comments, the complete
documented 6502 instruction set, expressions with $hex %bin dec, labels, *,
unary < > and binary + -.
"""
import re
import sys

OPS = {  # mnemonic: {mode: opcode}
    'adc': dict(imm=0x69, zp=0x65, zpx=0x75, abs=0x6d, absx=0x7d, absy=0x79, indx=0x61, indy=0x71),
    'and': dict(imm=0x29, zp=0x25, zpx=0x35, abs=0x2d, absx=0x3d, absy=0x39, indx=0x21, indy=0x31),
    'asl': dict(acc=0x0a, imp=0x0a, zp=0x06, zpx=0x16, abs=0x0e, absx=0x1e),
    'bit': dict(zp=0x24, abs=0x2c),
    'bpl': dict(rel=0x10), 'bmi': dict(rel=0x30), 'bvc': dict(rel=0x50), 'bvs': dict(rel=0x70),
    'bcc': dict(rel=0x90), 'bcs': dict(rel=0xb0), 'bne': dict(rel=0xd0), 'beq': dict(rel=0xf0),
    'brk': dict(imp=0x00),
    'cmp': dict(imm=0xc9, zp=0xc5, zpx=0xd5, abs=0xcd, absx=0xdd, absy=0xd9, indx=0xc1, indy=0xd1),
    'cpx': dict(imm=0xe0, zp=0xe4, abs=0xec),
    'cpy': dict(imm=0xc0, zp=0xc4, abs=0xcc),
    'dec': dict(zp=0xc6, zpx=0xd6, abs=0xce, absx=0xde),
    'eor': dict(imm=0x49, zp=0x45, zpx=0x55, abs=0x4d, absx=0x5d, absy=0x59, indx=0x41, indy=0x51),
    'clc': dict(imp=0x18), 'sec': dict(imp=0x38), 'cli': dict(imp=0x58), 'sei': dict(imp=0x78),
    'clv': dict(imp=0xb8), 'cld': dict(imp=0xd8), 'sed': dict(imp=0xf8),
    'inc': dict(zp=0xe6, zpx=0xf6, abs=0xee, absx=0xfe),
    'jmp': dict(abs=0x4c, ind=0x6c),
    'jsr': dict(abs=0x20),
    'lda': dict(imm=0xa9, zp=0xa5, zpx=0xb5, abs=0xad, absx=0xbd, absy=0xb9, indx=0xa1, indy=0xb1),
    'ldx': dict(imm=0xa2, zp=0xa6, zpy=0xb6, abs=0xae, absy=0xbe),
    'ldy': dict(imm=0xa0, zp=0xa4, zpx=0xb4, abs=0xac, absx=0xbc),
    'lsr': dict(acc=0x4a, imp=0x4a, zp=0x46, zpx=0x56, abs=0x4e, absx=0x5e),
    'nop': dict(imp=0xea),
    'ora': dict(imm=0x09, zp=0x05, zpx=0x15, abs=0x0d, absx=0x1d, absy=0x19, indx=0x01, indy=0x11),
    'tax': dict(imp=0xaa), 'txa': dict(imp=0x8a), 'dex': dict(imp=0xca), 'inx': dict(imp=0xe8),
    'tay': dict(imp=0xa8), 'tya': dict(imp=0x98), 'dey': dict(imp=0x88), 'iny': dict(imp=0xc8),
    'rol': dict(acc=0x2a, imp=0x2a, zp=0x26, zpx=0x36, abs=0x2e, absx=0x3e),
    'ror': dict(acc=0x6a, imp=0x6a, zp=0x66, zpx=0x76, abs=0x6e, absx=0x7e),
    'rti': dict(imp=0x40), 'rts': dict(imp=0x60),
    'sbc': dict(imm=0xe9, zp=0xe5, zpx=0xf5, abs=0xed, absx=0xfd, absy=0xf9, indx=0xe1, indy=0xf1),
    'sta': dict(zp=0x85, zpx=0x95, abs=0x8d, absx=0x9d, absy=0x99, indx=0x81, indy=0x91),
    'txs': dict(imp=0x9a), 'tsx': dict(imp=0xba), 'pha': dict(imp=0x48), 'pla': dict(imp=0x68),
    'php': dict(imp=0x08), 'plp': dict(imp=0x28),
    'stx': dict(zp=0x86, zpy=0x96, abs=0x8e),
    'sty': dict(zp=0x84, zpx=0x94, abs=0x8c),
}
SIZE = dict(imp=1, acc=1, imm=2, zp=2, zpx=2, zpy=2, indx=2, indy=2, rel=2, abs=3, absx=3, absy=3, ind=3)
ZP_OF = dict(abs='zp', absx='zpx', absy='zpy')


class Val:
    """Value plus relocation kind: None (constant) or 'text'."""
    def __init__(self, v, rel=None, known=True):
        self.v, self.rel, self.known = v, rel, known


class Asm:
    def __init__(self, text):
        text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
        self.lines = [l.split(';', 1)[0].rstrip() for l in text.splitlines()]
        self.syms = {}
        self.TBASE = 0x0400

    # ---- expressions ----
    def expr(self, s):
        toks = re.findall(r'\$[0-9a-fA-F]+|%[01]+|\d+|[A-Za-z_][A-Za-z0-9_]*|[*+\-<>]', s.replace(' ', ''))
        if ''.join(toks) != s.replace(' ', ''):
            raise SyntaxError('bad expression: ' + s)
        pos = 0

        def term():
            nonlocal pos
            t = toks[pos]; pos += 1
            if t in '<>':
                x = term()
                if t == '<':
                    return Val(x.v & 0xff, ('low', x.rel) if x.rel else None, x.known)
                return Val((x.v >> 8) & 0xff, ('high', x.rel, x.v & 0xff) if x.rel else None, x.known)
            if t == '-':
                x = term(); return Val(-x.v, None, x.known)
            if t == '*':
                return Val(self.pc, 'text' if self.reloc else None)
            if t[0] == '$': return Val(int(t[1:], 16))
            if t[0] == '%': return Val(int(t[1:], 2))
            if t[0].isdigit(): return Val(int(t))
            if t in self.syms:
                v, r = self.syms[t]; return Val(v, r)
            if self.final:
                raise NameError('undefined symbol ' + t)
            return Val(0xffff, None, False)

        x = term()
        while pos < len(toks):
            op = toks[pos]; pos += 1
            y = term()
            if op == '+':
                x = Val(x.v + y.v, x.rel or y.rel, x.known and y.known)
            elif op == '-':
                rel = None if (x.rel and y.rel) else x.rel
                x = Val(x.v - y.v, rel, x.known and y.known)
            else:
                raise SyntaxError(s)
        return x

    def operand(self, mn, arg):
        arg = arg.strip()
        if not arg:
            return ('imp', None)
        if arg.lower() == 'a' and 'acc' in OPS[mn]:
            return ('acc', None)
        if arg[0] == '#':
            return ('imm', self.expr(arg[1:]))
        m = re.match(r'^\((.*),\s*[xX]\s*\)$', arg)
        if m: return ('indx', self.expr(m.group(1)))
        m = re.match(r'^\((.*)\)\s*,\s*[yY]$', arg)
        if m: return ('indy', self.expr(m.group(1)))
        m = re.match(r'^\((.*)\)$', arg)
        if m: return ('ind', self.expr(m.group(1)))
        if 'rel' in OPS[mn]:
            return ('rel', self.expr(arg))
        mode = 'abs'
        m = re.match(r'^(.*),\s*([xXyY])$', arg)
        if m:
            arg, mode = m.group(1), 'abs' + m.group(2).lower()
        v = self.expr(arg)
        # constant known < 256 -> zero page, like xa does
        if v.known and v.rel is None and 0 <= v.v < 256 and ZP_OF[mode] in OPS[mn]:
            mode = ZP_OF[mode]
        return (mode, v)

    # ---- passes ----
    def run_pass(self, final):
        self.final = final
        self.pc = self.TBASE
        self.reloc = True
        self.out = bytearray()
        self.relocs = []  # (offset, kind, lowbyte)
        for n, line in enumerate(self.lines, 1):
            try:
                self.line(line)
            except Exception as e:
                raise SystemExit(f'line {n}: {line!r}: {e}')
            if line.strip().lower() == '.end':
                break

    def emit_val(self, v, size):
        if size == 1:
            if self.final and isinstance(v.rel, tuple):
                kind = v.rel[0]
                self.relocs.append((len(self.out), kind, v.rel[2] if kind == 'high' else 0))
            elif self.final and v.rel == 'text':
                raise SystemExit('byte relocation of full address')
            self.out.append(v.v & 0xff)
        else:
            if self.final and v.rel == 'text':
                self.relocs.append((len(self.out), 'word', 0))
            self.out += bytes([v.v & 0xff, (v.v >> 8) & 0xff])
        self.pc += size

    def define(self, name, v):
        if self.final and name in self.syms and self.syms[name][0] != v.v:
            raise SystemExit(f'phase error on {name}: {self.syms[name][0]:04x} -> {v.v:04x}')
        self.syms[name] = (v.v, v.rel)

    def line(self, line):
        if not line.strip():
            return
        # leading label (column 0)
        m = re.match(r'^([A-Za-z_][A-Za-z0-9_]*)\b(.*)$', line)
        rest = line
        if m and not line[0].isspace() and m.group(1).lower() not in OPS:
            after = m.group(2)
            if re.match(r'^\s*=', after):  # name = expr at column 0
                self.define(m.group(1), self.expr(after.split('=', 1)[1]))
                return
            self.define(m.group(1), Val(self.pc, 'text' if self.reloc else None))
            rest = after
        rest = rest.strip()
        if not rest:
            return
        m = re.match(r'^\*\s*=\s*(.*)$', rest)
        if m:
            v = self.expr(m.group(1))
            pad = v.v - self.pc
            # xa: "*=" inside relocatable code switches to absolute addressing
            self.pc = v.v
            self.reloc = False
            return
        m = re.match(r'^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$', rest)
        if m:
            self.define(m.group(1), self.expr(m.group(2)))
            return
        low = rest.lower()
        if low == '.end':
            return
        m = re.match(r'^\.(byt|byte|word)\s+(.*)$', rest, re.I)
        if m:
            size = 2 if m.group(1).lower() == 'word' else 1
            for part in m.group(2).split(','):
                self.emit_val(self.expr(part), size)
            return
        parts = rest.split(None, 1)
        mn = parts[0].lower()
        if mn not in OPS:
            raise SyntaxError('unknown mnemonic ' + mn)
        mode, v = self.operand(mn, parts[1] if len(parts) > 1 else '')
        if mode not in OPS[mn]:
            raise SyntaxError(f'mode {mode} invalid for {mn}')
        start = self.pc
        self.out.append(OPS[mn][mode]); self.pc += 1
        if mode == 'rel':
            d = v.v - (start + 2)
            if self.final and not -128 <= d <= 127:
                raise SystemExit('branch out of range')
            self.out.append(d & 0xff); self.pc += 1
        elif SIZE[mode] == 2:
            self.emit_val(v, 1)
        elif SIZE[mode] == 3:
            self.emit_val(v, 2)

    def assemble(self):
        self.run_pass(False)
        self.run_pass(False)
        self.run_pass(True)
        return self.o65()

    def o65(self):
        w = lambda x: bytes([x & 0xff, (x >> 8) & 0xff])
        hdr = bytes([1, 0]) + b'o65' + bytes([0]) + w(0)
        hdr += w(self.TBASE) + w(len(self.out)) + w(0) + w(0) + w(0) + w(0) + w(0) + w(0) + w(0)
        hdr += bytes([0])            # no header options
        body = bytes(self.out)
        tail = w(0)                  # no undefined references
        rt = bytearray()
        last = -1
        for off, kind, lowb in self.relocs:
            d = off - last
            while d > 254:
                rt.append(255); d -= 254
            rt.append(d)
            if kind == 'word': rt.append(0x80 | 2)
            elif kind == 'high': rt += bytes([0x40 | 2, lowb])
            else: rt.append(0x20 | 2)
            last = off
        tail += bytes(rt) + bytes([0])   # text relocation table
        tail += bytes([0])               # data relocation table
        tail += w(0)                     # exported globals (-G: none)
        return hdr + body + tail


def main():
    src, dst = sys.argv[1], sys.argv[2]
    a = Asm(open(src, encoding='latin-1').read())
    data = a.assemble()
    # self check: dxa-style labels lXXXX must sit at address $XXXX
    for name, (v, _) in a.syms.items():
        m = re.match(r'^l([0-9a-f]{4})$', name)
        if m and int(m.group(1), 16) != v:
            raise SystemExit(f'label {name} assembled at {v:04x}')
    with open(dst, 'w') as f:
        for i in range(0, len(data), 8):
            f.write(', '.join(f'0x{b:02x}' for b in data[i:i + 8]) + ',\n')
    print(f'{src} -> {dst}: {len(data)} bytes, {len(a.relocs)} relocations')


if __name__ == '__main__':
    main()
