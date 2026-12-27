#!/usr/bin/env python3
"""Draws plugins/c64/C64Extra2Y.ttf: the letters Pet Me 64 2Y does not have (Czech, Slovak,
Polish, Hungarian, Romanian, Turkish, Greek), for the C64 theme. Drawn here from scratch in the
8 by 8 style of home computers and stretched to double height like the 2Y font (cell 8 x 16
pixels, 1600 units per em); nothing is taken from Pet Me, whose licence allows no changes.
Needs fontTools:  python3 scripts/make-c64-extra-font.py plugins/c64/C64Extra2Y.ttf"""
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

def rows(s):
    return [r.replace('.', '0').replace('#', '1') for r in s.split()]

# capitals: 7 rows; small letters: 5 rows of the x-height
B = {k: rows(v) for k, v in {
 'A': '...##... ..####.. .##..##. .######. .##..##. .##..##. .##..##.',
 'B': '.#####.. .##..##. .##..##. .#####.. .##..##. .##..##. .#####..',
 'C': '..####.. .##..##. .##..... .##..... .##..... .##..##. ..####..',
 'D': '.####... .##.##.. .##..##. .##..##. .##..##. .##.##.. .####...',
 'E': '.######. .##..... .##..... .####... .##..... .##..... .######.',
 'G': '..####.. .##..##. .##..... .##.###. .##..##. .##..##. ..####..',
 'H': '.##..##. .##..##. .##..##. .######. .##..##. .##..##. .##..##.',
 'I': '..####.. ...##... ...##... ...##... ...##... ...##... ..####..',
 'K': '.##..##. .##.##.. .####... .###.... .####... .##.##.. .##..##.',
 'L': '.##..... .##..... .##..... .##..... .##..... .##..... .######.',
 'M': '.##...## .###.### .####### .##.#.## .##...## .##...## .##...##',
 'N': '.##..##. .###.##. .######. .######. .##.###. .##..##. .##..##.',
 'O': '..####.. .##..##. .##..##. .##..##. .##..##. .##..##. ..####..',
 'P': '.#####.. .##..##. .##..##. .#####.. .##..... .##..... .##.....',
 'R': '.#####.. .##..##. .##..##. .#####.. .####... .##.##.. .##..##.',
 'S': '..####.. .##..##. .##..... ..####.. .....##. .##..##. ..####..',
 'T': '.######. ...##... ...##... ...##... ...##... ...##... ...##...',
 'U': '.##..##. .##..##. .##..##. .##..##. .##..##. .##..##. ..####..',
 'X': '.##..##. .##..##. ..####.. ...##... ..####.. .##..##. .##..##.',
 'Y': '.##..##. .##..##. .##..##. ..####.. ...##... ...##... ...##...',
 'Z': '.######. .....##. ....##.. ...##... ..##.... .##..... .######.',
 'Gamma': '.######. .##..... .##..... .##..... .##..... .##..... .##.....',
 'Delta': '...##... ..####.. ..####.. .##..##. .##..##. .##..##. .######.',
 'Theta': '..####.. .##..##. .##..##. .######. .##..##. .##..##. ..####..',
 'Lambda': '...##... ..####.. ..####.. .##..##. .##..##. .##..##. .##..##.',
 'Xi': '.######. ........ ........ ..####.. ........ ........ .######.',
 'Pi': '.######. .##..##. .##..##. .##..##. .##..##. .##..##. .##..##.',
 'Sigma': '.######. .##..... ..##.... ...##... ..##.... .##..... .######.',
 'Phi': '...##... ..####.. .##.#.## .##.#.## .##.#.## ..####.. ...##...',
 'Psi': '.##.#.## .##.#.## .##.#.## ..#####. ...##... ...##... ...##...',
 'Omega': '..####.. .##..##. .##..##. .##..##. .##..##. ..#..#.. .##..##.',
 'a': '..####.. .....##. ..#####. .##..##. ..#####.',
 'c': '..####.. .##..... .##..... .##..... ..####..',
 'e': '..####.. .##..##. .######. .##..... ..####..',
 'g': '..#####. .##..##. .##..##. ..#####. .....##.',
 'i': '..###... ...##... ...##... ...##... ..####..',
 'n': '.#####.. .##..##. .##..##. .##..##. .##..##.',
 'o': '..####.. .##..##. .##..##. .##..##. ..####..',
 'r': '.#####.. .##..##. .##..... .##..... .##.....',
 's': '..#####. .##..... ..####.. .....##. .#####..',
 'u': '.##..##. .##..##. .##..##. .##..##. ..#####.',
 'z': '.######. ....##.. ...##... ..##.... .######.',
 'alpha': '..###.## .##.###. .##..##. .##.###. ..###.##',
 'epsilon': '..####.. .##..... ..###... .##..... ..####..',
 'eta': '.#####.. .##..##. .##..##. .##..##. .##..##.',
 'iota': '..##.... ..##.... ..##.... ..##.##. ...###..',
 'kappa': '.##..##. .##.##.. .####... .##.##.. .##..##.',
 'mu': '.##..##. .##..##. .##..##. .##..##. .######.',
 'nu': '.##..##. .##..##. .##..##. ..####.. ...##...',
 'pi': '.####### ..##.##. ..##.##. ..##.##. ..##.##.',
 'rho': '..####.. .##..##. .##..##. .##..##. .#####..',
 'sigma': '..###### .##.##.. .##..##. .##..##. ..####..',
 'sigmaf': '..####.. .##..... .##..... ..####.. .....##.',
 'tau': '.######. ...##... ...##... ...##.##. ....###.',
 'upsilon': '.##..##. .##..##. .##..##. .##..##. ..####..',
 'chi': '.##..##. ..####.. ...##... ..####.. .##..##.',
 'psi': '.##.#.## .##.#.## .##.#.## ..#####. ...##...',
 'phi': '..#.##.. .##.#.## .##.#.## ..#####. ...##...',
 'omega': '..#...#. .##...## .##.#.## .##.#.## ..##.##.',
}.items()}
# small letters taller than the x-height: 7 rows; with a tail: 8 rows (the last is under the line)
T = {k: rows(v) for k, v in {
 'd': '.....##. .....##. ..#####. .##..##. .##..##. .##..##. ..#####.',
 'd1': '....##.# ....##.# .#####.. ##..##.. ##..##.. ##..##.. .#####..',
 'l1': '..###..# ...##..# ...##... ...##... ...##... ...##... ..####..',
 'l': '..###... ...##... ...##... ...##... ...##... ...##... ..####..',
 't1': '..##...# ..##...# .#####.. ..##.... ..##.... ..##.... ...###..',
 't': '...##... ...##... .######. ...##... ...##... ...##... ....###.',
 'beta': '..####.. .##..##. .##.##.. .##..##. .##..##. .##..##. .##.##.. .##.....',
 'gamma': '........ ........ .##..##. .##..##. ..####.. ..####.. ...##... ...##...',
 'delta': '..#####. ..##.... ...##... ..####.. .##..##. .##..##. ..####..',
 'zeta': '.######. ....##.. ...##... ..##.... .##..... ..####.. .....##. ....##..',
 'theta': '..####.. .##..##. .##..##. .######. .##..##. .##..##. ..####..',
 'lambda': '.##..... ..##.... ...##... ..####.. .##..##. .##..##. .##..##.',
 'xi': '..#####. .##..... ..####.. .##..... .##..... ..####.. .....##. ....##..',
 'plus': '........ ...##... ...##... .######. ...##... ...##...',
}.items()}
# marks: 3 rows of single height at the top of the 16-row cell
M = {k: rows(v) for k, v in {
 'acute': '....##.. ...##... ........', 'caron': '.##..##. ..####.. ...##...', 'dot': '...##... ...##... ........',
 'ring': '...##... ..#..#.. ...##...', 'dacute': '..##.##. .##.##.. ........', 'breve': '.##..##. ..####.. ........',
 'diaer': '.##..##. .##..##. ........', 'tonos': '...##... ...##... ........', 'diaertonos': '##.##.## ##.##.## ........',
}.items()}
EMPTY = '0' * 8

def cell(base=None, tall=None, mark=None, below=None, side=None):
    g = [EMPTY] * 16
    if tall:
        for i, r in enumerate(T[tall]): g[2 * i] = g[2 * i + 1] = r
    elif base:
        b = B[base]
        if len(b) == 5:
            for i, r in enumerate(b): g[4 + 2 * i] = g[5 + 2 * i] = r
        elif mark or side:
            y = 0 if side else 4
            for n, r in zip((2, 2, 2, 2, 2, 2, 2) if side else (2, 1, 1, 2, 1, 1, 2), b):
                for _ in range(n): g[y] = r; y += 1
        else:
            for i, r in enumerate(b): g[2 * i] = g[2 * i + 1] = r
    if mark:
        for i, r in enumerate(M[mark]): g[i] = r
    if below == 'ogonek': g[14], g[15] = '00001100', '00000111'
    if below in ('cedilla', 'comma'): g[14], g[15] = '00001100', '00011000'
    if side:  # the Greek accent before a capital: the letter one pixel to the right
        g = [('0' + r)[:8] for r in g]
        for i in range(4): g[i] = '11' + g[i][2:]
    return g

C = {}
def put(chars, **k): C[chars] = cell(**k)
for ch, b in zip('ĆŃŚŹĹŔ', 'CNSZLR'): put(ch, base=b, mark='acute')
for ch, b in zip('ÁÉÍÓÚÝ', 'AEIOUY'): put(ch, base=b, mark='acute')  # in Pet Me too, but its Í reads as f
for ch, b in zip('ćńśźŕ', 'cnszr'): put(ch, base=b, mark='acute')
for ch, b in zip('ČĎĚŇŘŠŤŽ', 'CDENRSTZ'): put(ch, base=b, mark='caron')
for ch, b in zip('čěňřšž', 'cenrsz'): put(ch, base=b, mark='caron')
put('ď', tall='d1'); put('ť', tall='t1'); put('ľ', tall='l1'); put('Ľ', base='L')
C['Ľ'] = [r if i > 4 else r[:5] + '11' + r[7:] for i, r in enumerate(C['Ľ'])]
C['ĺ'] = [M['acute'][i] if i < 3 else (EMPTY if i == 3 else r) for i, r in enumerate(cell(tall='l'))]
put('Ů', base='U', mark='ring'); put('ů', base='u', mark='ring')
for ch, b in zip('ŐŰőű', 'OUou'): put(ch, base=b, mark='dacute')
for ch, b in zip('ŻżİĂăĞğ', 'ZzIAaGg'): put(ch, base=b, mark='breve' if ch in 'ĂăĞğ' else 'dot')
put('ı', base='i')
for ch, b in zip('ĄĘąę', 'AEae'): put(ch, base=b, below='ogonek')
for ch, b in zip('ŞşȘș', 'SsSs'): put(ch, base=b, below='cedilla')
put('Ț', base='T', below='comma'); put('ț', tall='t', below='comma')
for ch, b in zip('ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ', 'A B Gamma Delta E Z H Theta I K Lambda M N Xi O Pi P Sigma T Y Phi X Psi Omega'.split()): put(ch, base=b)
for ch, b in zip('ΆΈΉΊΌΎΏ', 'A E H I O Y Omega'.split()): put(ch, base=b, side=True)
for ch, b in zip('ΪΫ', 'IY'): put(ch, base=b, mark='diaer')
for ch, b in zip('αεηικμνοπρσςτυφχψω', 'alpha epsilon eta iota kappa mu nu o pi rho sigma sigmaf tau upsilon phi chi psi omega'.split()): put(ch, base=b)
for ch in 'βγδζθλξ': put(ch, tall={'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ζ': 'zeta', 'θ': 'theta', 'λ': 'lambda', 'ξ': 'xi'}[ch])
for ch, b in zip('άέήίόύώ', 'alpha epsilon eta iota o upsilon omega'.split()): put(ch, base=b, mark='tonos')
for ch, b in zip('ϊϋ', ['iota', 'upsilon']): put(ch, base=b, mark='diaer')
for ch, b in zip('ΐΰ', ['iota', 'upsilon']): put(ch, base=b, mark='diaertonos')
put('＋', tall='plus')
# tails under the line
for ch, (a, b) in {'μ': ('01100000', '01100000'), 'η': ('00000110', '00000110'), 'ρ': ('01100000', '01100000'), 'φ': ('00011000', '00011000'), 'ψ': ('00011000', '00011000'), 'ς': ('00001100', '00001100'), 'ή': ('00000110', '00000110'), 'ğ': ('01111100', '00000000')}.items():
    C[ch][14], C[ch][15] = a, b

names, cmap, glyphs, metrics = ['.notdef', 'space'], {32: 'space'}, {}, {}
for n in names: glyphs[n] = TTGlyphPen(None).glyph()
for ch, g in C.items():
    n = 'uni%04X' % ord(ch); names.append(n); cmap[ord(ch)] = n
    pen = TTGlyphPen(None)
    # runs of a row, joined downwards while the same: rectangles
    open_, rects = {}, []
    for y, r in enumerate(g + [EMPTY]):
        runs, x = set(), 0
        while x < 8:
            if r[x] == '1':
                s = x
                while x < 8 and r[x] == '1': x += 1
                runs.add((s, x))
            else: x += 1
        for k in [k for k in open_ if k not in runs]: rects.append((*k, open_.pop(k), y))
        for k in runs: open_.setdefault(k, y)
    for x0, x1, y0, y1 in rects:
        l, r_, t, b = x0 * 100, x1 * 100, 1400 - y0 * 100, 1400 - y1 * 100
        pen.moveTo((l, b)); pen.lineTo((l, t)); pen.lineTo((r_, t)); pen.lineTo((r_, b)); pen.closePath()
    glyphs[n] = pen.glyph()
fb = FontBuilder(1600, isTTF=True)
fb.setupGlyphOrder(names); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({n: (800, getattr(glyphs[n], 'xMin', 0) or 0) for n in names})
fb.setupHorizontalHeader(ascent=1400, descent=-200)
fb.setupNameTable({'familyName': 'C64 Extra 2Y', 'styleName': 'Regular', 'copyright': 'ModMelo, GPL-2.0-or-later with the font exception'})
fb.setupOS2(sTypoAscender=1400, sTypoDescender=-200, usWinAscent=1400, usWinDescent=200); fb.setupPost(isFixedPitch=1)
fb.save(sys.argv[1]); print(len(C), 'letters')
