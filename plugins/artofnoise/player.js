/* ==========================================================================
   Art of Noise (AON4 / AON8) replayer, a JavaScript port of the Art of Noise player of
   NostalgicPlayer by Thomas Neumann (MIT licence, see LICENSE.txt), with a Paula-like mixer.
   Art of Noise is the Amiga tracker by Bastian Spiegel (Twice/Lego), 4 or 8 voices, with
   samples and wave table synthesis.
   ========================================================================== */
const AON = (function () {
  'use strict';

  // ------------------------------------------------------------------ tables
  const PERIODS = [
    [3434, 3232, 3048, 2880, 2712, 2560, 2416, 2280, 2152, 2032, 1920, 1812, 1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 906, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113],
    [3400, 3208, 3028, 2860, 2696, 2548, 2404, 2268, 2140, 2020, 1908, 1800, 1700, 1604, 1514, 1430, 1348, 1274, 1202, 1134, 1070, 1010, 954, 900, 850, 802, 757, 715, 674, 637, 601, 567, 535, 505, 477, 450, 425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 239, 225, 213, 201, 189, 179, 169, 159, 150, 142, 134, 126, 119, 113],
    [3376, 3184, 3008, 2836, 2680, 2528, 2388, 2252, 2128, 2008, 1896, 1788, 1688, 1592, 1504, 1418, 1340, 1264, 1194, 1126, 1064, 1004, 948, 894, 844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474, 447, 422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237, 224, 211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118, 112],
    [3352, 3164, 2984, 2816, 2660, 2512, 2368, 2236, 2112, 1992, 1880, 1776, 1676, 1582, 1492, 1408, 1330, 1256, 1184, 1118, 1056, 996, 940, 888, 838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470, 444, 419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235, 222, 209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118, 111],
    [3328, 3140, 2964, 2796, 2640, 2492, 2352, 2220, 2096, 1980, 1868, 1764, 1664, 1570, 1482, 1398, 1320, 1246, 1176, 1110, 1048, 990, 934, 882, 832, 785, 741, 699, 660, 623, 588, 555, 524, 495, 467, 441, 416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233, 220, 208, 196, 185, 175, 165, 156, 147, 139, 131, 124, 117, 110],
    [3304, 3116, 2944, 2776, 2620, 2476, 2336, 2204, 2080, 1964, 1852, 1748, 1652, 1558, 1472, 1388, 1310, 1238, 1168, 1102, 1040, 982, 926, 874, 826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463, 437, 413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232, 219, 206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116, 109],
    [3280, 3096, 2920, 2756, 2604, 2456, 2320, 2188, 2064, 1948, 1840, 1736, 1640, 1548, 1460, 1378, 1302, 1228, 1160, 1094, 1032, 974, 920, 868, 820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460, 434, 410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230, 217, 205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115, 109],
    [3256, 3072, 2900, 2736, 2584, 2440, 2300, 2172, 2052, 1936, 1828, 1724, 1628, 1536, 1450, 1368, 1292, 1220, 1150, 1086, 1026, 968, 914, 862, 814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457, 431, 407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228, 216, 204, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114, 108],
    [3628, 3424, 3232, 3048, 2880, 2712, 2560, 2416, 2280, 2152, 2032, 1920, 1814, 1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120],
    [3600, 3400, 3208, 3028, 2860, 2700, 2544, 2404, 2268, 2140, 2020, 1908, 1800, 1700, 1604, 1514, 1430, 1350, 1272, 1202, 1134, 1070, 1010, 954, 900, 850, 802, 757, 715, 675, 636, 601, 567, 535, 505, 477, 450, 425, 401, 379, 357, 337, 318, 300, 284, 268, 253, 238, 225, 212, 200, 189, 179, 169, 159, 150, 142, 134, 126, 119],
    [3576, 3376, 3184, 3008, 2836, 2680, 2528, 2388, 2252, 2128, 2008, 1896, 1788, 1688, 1592, 1504, 1418, 1340, 1264, 1194, 1126, 1064, 1004, 948, 894, 844, 796, 752, 709, 670, 632, 597, 563, 532, 502, 474, 447, 422, 398, 376, 355, 335, 316, 298, 282, 266, 251, 237, 223, 211, 199, 188, 177, 167, 158, 149, 141, 133, 125, 118],
    [3548, 3352, 3164, 2984, 2816, 2660, 2512, 2368, 2236, 2112, 1992, 1880, 1774, 1676, 1582, 1492, 1408, 1330, 1256, 1184, 1118, 1056, 996, 940, 887, 838, 791, 746, 704, 665, 628, 592, 559, 528, 498, 470, 444, 419, 395, 373, 352, 332, 314, 296, 280, 264, 249, 235, 222, 209, 198, 187, 176, 166, 157, 148, 140, 132, 125, 118],
    [3524, 3328, 3140, 2964, 2796, 2640, 2492, 2352, 2220, 2096, 1976, 1868, 1762, 1664, 1570, 1482, 1398, 1320, 1246, 1176, 1110, 1048, 988, 934, 881, 832, 785, 741, 699, 660, 623, 588, 555, 524, 494, 467, 441, 416, 392, 370, 350, 330, 312, 294, 278, 262, 247, 233, 220, 208, 196, 185, 175, 165, 156, 147, 139, 131, 123, 117],
    [3500, 3304, 3116, 2944, 2776, 2620, 2476, 2336, 2204, 2080, 1964, 1852, 1750, 1652, 1558, 1472, 1388, 1310, 1238, 1168, 1102, 1040, 982, 926, 875, 826, 779, 736, 694, 655, 619, 584, 551, 520, 491, 463, 437, 413, 390, 368, 347, 328, 309, 292, 276, 260, 245, 232, 219, 206, 195, 184, 174, 164, 155, 146, 138, 130, 123, 116],
    [3472, 3280, 3096, 2920, 2756, 2604, 2456, 2320, 2188, 2064, 1948, 1840, 1736, 1640, 1548, 1460, 1378, 1302, 1228, 1160, 1094, 1032, 974, 920, 868, 820, 774, 730, 689, 651, 614, 580, 547, 516, 487, 460, 434, 410, 387, 365, 345, 325, 307, 290, 274, 258, 244, 230, 217, 205, 193, 183, 172, 163, 154, 145, 137, 129, 122, 115],
    [3448, 3256, 3072, 2900, 2736, 2584, 2440, 2300, 2172, 2052, 1936, 1828, 1724, 1628, 1536, 1450, 1368, 1292, 1220, 1150, 1086, 1026, 968, 914, 862, 814, 768, 725, 684, 646, 610, 575, 543, 513, 484, 457, 431, 407, 384, 363, 342, 323, 305, 288, 272, 256, 242, 228, 216, 203, 192, 181, 171, 161, 152, 144, 136, 128, 121, 114]
  ];

  const VIB_SINE = [0, 24, 49, 74, 97, 120, 141, 161, 180, 197, 212, 224, 235, 244, 250, 253, 255, 253, 250, 244, 235, 224, 212, 197, 180, 161, 141, 120, 97, 74, 49, 24];
  const VIB_RAMP = [255, 248, 240, 232, 224, 216, 208, 200, 192, 184, 176, 168, 160, 152, 144, 136, 128, 120, 112, 104, 96, 88, 80, 72, 64, 56, 48, 40, 32, 24, 16, 8];
  const VIB_SQUARE = new Array(32).fill(255);
  const NIBBLE = [0, 1, 2, 3, 4, 5, 6, 7, -8, -7, -6, -5, -4, -3, -2, -1];
  // 0 left, 1 right
  const PAN4 = [0, 1, 1, 0];
  const PAN8 = [0, 0, 1, 1, 1, 1, 0, 0];

  // effects
  const FX = {
    ARP: 0, SLIDE_UP: 1, SLIDE_DOWN: 2, TONE_PORTA: 3, VIBRATO: 4, TONE_VOL: 5, VIB_VOL: 6, SAMPLE_OFFSET: 9, VOL_SLIDE: 10,
    POS_JUMP: 11, SET_VOL: 12, PAT_BREAK: 13, EXTRA: 14, SPEED: 15, NEW_VOL: 16, SYNTH_CTRL: 17, WAVE_SPEED: 18, ARP_SPEED: 19,
    VOL_VIB: 20, FINE_PORTA_UP: 21, FINE_PORTA_DOWN: 22, AVOID_NOISE: 23, OVERSIZE: 24, FINE_VOL_VIB: 25, SYNTH_DRUMS: 26,
    VOL_TONE: 27, FINE_VOL_TONE: 28, TRACK_VOL: 29, WAVE_MODE: 30, EVENT: 33
  };
  const EX = { FILTER: 0x00, FINE_UP: 0x10, FINE_DOWN: 0x20, VIB_WAVE: 0x40, SET_LOOP: 0x50, PAT_LOOP: 0x60, RETRIG: 0x90, FINE_VOL_UP: 0xa0, FINE_VOL_DOWN: 0xb0, NOTE_CUT: 0xc0, NOTE_DELAY: 0xd0, PAT_DELAY: 0xe0 };
  const ENV_DONE = 0, ENV_ADD = 1, ENV_SUB = 2;
  const isTonePorta = (fx) => fx === FX.TONE_PORTA || fx === FX.TONE_VOL || fx === FX.VOL_TONE || fx === FX.FINE_VOL_TONE;

  const u8 = (v) => v & 0xff;
  const s8 = (v) => (v << 24) >> 24;
  const u16 = (v) => v & 0xffff;
  const s16 = (v) => (v << 16) >> 16;

  // ------------------------------------------------------------------ loading
  function amiga(bytes, a, n) {
    let s = '';
    for (let i = a; i < a + n && i < bytes.length; i++) {
      if (!bytes[i]) break;
      s += String.fromCharCode(bytes[i]);
    }
    return s.trim();
  }

  function parse(bytes) {
    if (bytes.length < 54) throw new Error('Not an Art of Noise module');
    const mark = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (mark !== 'AON4' && mark !== 'AON8') throw new Error('Not an Art of Noise module');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const song = {
      channels: mark === 'AON8' ? 8 : 4,
      name: '', author: '', comments: [], positions: 0, restart: 0, positionList: null,
      patterns: null, instruments: null, arpeggios: null, waveForms: null
    };
    let p = 46;
    const bad = () => new Error('The Art of Noise module is damaged');
    for (;;) {
      if (p + 8 > bytes.length) break;
      const name = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
      const size = dv.getInt32(p + 4);
      p += 8;
      if (p >= bytes.length) break;
      if (size < 0 || size > bytes.length - p) throw bad();
      const end = p + size;
      switch (name) {
        case 'NAME': song.name = amiga(bytes, p, size); break;
        case 'AUTH': song.author = amiga(bytes, p, size); break;
        case 'RMRK': {
          const t = amiga(bytes, p, size);
          song.comments = t ? t.split('\n') : [];
          break;
        }
        case 'INFO':
          song.positions = bytes[p + 1];
          song.restart = bytes[p + 2];
          if (song.restart >= song.positions) song.restart = 0;
          break;
        case 'ARPG':
          song.arpeggios = [];
          for (let i = 0; i < 16; i++) song.arpeggios.push([bytes[p + i * 4], bytes[p + i * 4 + 1], bytes[p + i * 4 + 2], bytes[p + i * 4 + 3]]);
          break;
        case 'PLST': song.positionList = bytes.slice(p, end); break;
        case 'PATT': {
          const n = Math.floor(size / (4 * song.channels * 64));
          song.patterns = [];
          let q = p;
          for (let i = 0; i < n; i++) {
            const rows = [];
            for (let r = 0; r < 64; r++) {
              const row = [];
              for (let c = 0; c < song.channels; c++) {
                const b1 = bytes[q], b2 = bytes[q + 1], b3 = bytes[q + 2], b4 = bytes[q + 3];
                q += 4;
                row.push({ instrument: b2 & 0x3f, note: b1 & 0x3f, arpeggio: ((b3 & 0xc0) >> 4) | ((b2 & 0xc0) >> 6), effect: b3 & 0x3f, arg: b4 });
              }
              rows.push(row);
            }
            song.patterns.push(rows);
          }
          break;
        }
        case 'INST': {
          const n = Math.floor(size / 32);
          song.instruments = [];
          for (let i = 0; i < n; i++) {
            const q = p + i * 32;
            const type = bytes[q];
            const ins = { name: '', volume: bytes[q + 1], fineTune: bytes[q + 2] & 15, waveForm: bytes[q + 3], synth: type === 1 };
            if (type === 0) {
              ins.startOffset = dv.getUint32(q + 4);
              ins.length = dv.getUint32(q + 8);
              ins.loopStart = dv.getUint32(q + 12);
              ins.loopLength = dv.getUint32(q + 16);
            } else if (type === 1) {
              ins.length = bytes[q + 4];
              ins.vibParam = bytes[q + 10];
              ins.vibDelay = bytes[q + 11];
              ins.vibWave = bytes[q + 12];
              ins.waveSpeed = bytes[q + 13];
              ins.waveLength = bytes[q + 14];
              ins.waveLoopStart = bytes[q + 15];
              ins.waveLoopLength = bytes[q + 16];
              ins.waveLoopControl = bytes[q + 17];
            } else throw bad();
            ins.envStart = bytes[q + 28];
            ins.envAdd = bytes[q + 29];
            ins.envEnd = bytes[q + 30];
            ins.envSub = bytes[q + 31];
            song.instruments.push(ins);
          }
          break;
        }
        case 'INAM':
          if (song.instruments) song.instruments.forEach((ins, i) => (ins.name = amiga(bytes, p + i * 32, 32)));
          break;
        case 'WLEN': {
          const n = Math.floor(size / 4);
          song.waveForms = [];
          for (let i = 0; i < n; i++) {
            const len = dv.getUint32(p + i * 4);
            song.waveForms.push(len ? new Int8Array(len) : null);
          }
          break;
        }
        case 'WAVE': {
          if (!song.waveForms) throw bad();
          let q = p;
          for (const w of song.waveForms) {
            if (!w) continue;
            const n = Math.min(w.length, bytes.length - q);
            w.set(new Int8Array(bytes.buffer, bytes.byteOffset + q, n));
            q += w.length;
          }
          break;
        }
        default:
      }
      p = end;
    }
    if (!song.positions || !song.arpeggios || !song.positionList || !song.patterns || !song.instruments || !song.waveForms) throw bad();
    return song;
  }

  // ------------------------------------------------------------------ Paula-like voice
  // What NostalgicPlayer's channel does for this player: PlaySample starts a sample now,
  // SetSample takes over when the current one comes to its end (as the Amiga's audio DMA
  // reloads its pointer), SetLoop is what repeats after that.
  class Voice {
    constructor() {
      this.data = null;
      this.pos = 0;
      this.end = 0;
      this.next = null;
      this.loopData = null;
      this.loopStart = 0;
      this.loopLen = 0;
      this.active = false;
      this.period = 428;
      this.volume = 0;
    }
    play(data, off, len) {
      if (!data || len <= 0) return;
      this.data = data;
      this.pos = off;
      this.end = Math.min(data.length, off + len);
      this.next = null;
      this.loopData = null;
      this.loopLen = 0;
      this.active = true;
    }
    setSample(data, off, len) {
      if (!data || len <= 0) return;
      if (!this.active) this.play(data, off, len);
      else this.next = { data, off, len };
    }
    setLoop(data, start, len) {
      this.loopData = data;
      this.loopStart = start;
      this.loopLen = len;
    }
    // at the end of the current part: the next sample, else the loop, else silence
    wrap() {
      while (this.pos >= this.end) {
        const over = this.pos - this.end;
        if (this.next) {
          const n = this.next;
          this.next = null;
          this.data = n.data;
          this.pos = n.off + over;
          this.end = Math.min(n.data.length, n.off + n.len);
        } else if (this.loopData && this.loopLen > 1) {
          this.data = this.loopData;
          this.pos = this.loopStart + (over % this.loopLen);
          this.end = Math.min(this.loopData.length, this.loopStart + this.loopLen);
          if (this.end <= this.loopStart) {
            this.active = false;
            return;
          }
        } else {
          this.active = false;
          return;
        }
      }
    }
  }

  // ------------------------------------------------------------------ the player
  class Player {
    constructor(song, rate, opts = {}) {
      this.song = song;
      this.rate = rate;
      this.interp = !!opts.interpolate;
      this.separation = opts.separation == null ? 1 : opts.separation;
      this.useFilter = !!opts.filter;
      this.n = song.channels;
      this.pan = this.n === 8 ? PAN8 : PAN4;
      this.out = Array.from({ length: this.n }, () => new Voice());
      this.amigaFilter = false;
      this.lpL = 0;
      this.lpR = 0;
      this.init(0);
    }

    init(start) {
      const s = this.song;
      this.g = {
        speed: 6, frameCnt: 0, patternBreak: false, patCnt: 0, patDelayCnt: 0, loopFlag: false, loopPoint: 0, loopCnt: 0,
        position: start, newPosition: 0, currentPattern: s.positionList[start], noiseAvoid: false, oversize: false
      };
      this.ticksPerSec = 50;
      this.v = [];
      for (let i = 0; i < this.n; i++) {
        this.v.push({
          chFlag: 0, lastNote: 0, waveForm: null, waveFormOffset: 0, waveLen: 0, oldWaveLen: 0,
          repeatStart: null, repeatOffset: 0, repeatLength: 0, instrument: null, instrumentNumber: 0, volume: 0,
          stepFxCnt: 0, chMode: 0, period: 0, perSlide: 0, arpOff: 0, arpFineTune: 0, arpTab: [0, 0, 0, 0, 0, 0, 0, 0], arpSpd: 0, arpCnt: 0,
          synthWaveAct: null, synthWaveActOffset: 0, synthWaveEndOffset: 0, synthWaveRep: null, synthWaveRepOffset: 0, synthWaveRepEndOffset: 0,
          synthWaveAddBytes: 0, synthWaveCnt: 0, synthWaveSpd: 0, synthWaveRepCtrl: 0, synthWaveCont: 0, synthWaveStop: 0,
          synthAdd: 0, synthSub: 0, synthEnd: 0, synthEnv: ENV_DONE, synthVol: 0,
          vibOn: 0, vibDone: false, vibCont: 0, vibSpd: 0, vibAmpl: 0, vibPos: 0, vibTrigDelay: 0,
          fxCom: FX.ARP, fxDat: 0, slideFlag: false, oldSampleOffset: 0, glissSpd: 0, trackVolume: 64
        });
      }
      this.visited = new Set([start]);
      this.endReached = false;
      this.finished = false;
      this.tickLeft = 0;
      this.out.forEach((o) => {
        o.active = false;
        o.next = null;
      });
    }

    // ---- one tick (a vertical blank at 125 BPM)
    tick() {
      const g = this.g;
      g.frameCnt = u8(g.frameCnt + 1);
      if (g.speed !== 0 && g.frameCnt >= g.speed) {
        g.frameCnt = 0;
        this.playNewStep();
      }
      this.playFx();
      for (let i = 0; i < this.n; i++) this.setupChannel(this.v[i], this.out[i]);
      if (this.endReached) {
        this.endReached = false;
        this.finished = true;
      }
    }

    playNewStep() {
      const g = this.g;
      const s = this.song;
      for (;;) {
        if (!g.patternBreak) {
          if (g.patDelayCnt > 0) {
            g.patDelayCnt--;
            return;
          }
          g.patDelayCnt = -1;
          const pattern = s.patterns[g.currentPattern];
          if (pattern) {
            const row = pattern[g.patCnt & 63];
            for (let i = 0; i < this.n; i++) this.getDaChannel(row[i], this.v[i]);
          }
          if (g.loopFlag) {
            g.loopFlag = false;
            g.patCnt = g.loopPoint;
            return;
          }
          g.patCnt = u8(g.patCnt + 1);
          if (g.patCnt < 64) return;
        } else g.position = g.newPosition;

        g.patCnt = 0;
        g.patDelayCnt = 0;
        g.loopPoint = 0;
        g.loopCnt = 0;
        g.position = u8(g.position + 1);
        if (g.position >= s.positions) {
          g.position = s.restart;
          this.endReached = true;
        } else if (this.visited.has(g.position)) this.endReached = true;
        this.visited.add(g.position);

        if (!g.patternBreak) return;
        g.patternBreak = false;
        g.currentPattern = s.positionList[g.position];
      }
    }

    getDaChannel(line, v) {
      const g = this.g;
      const s = this.song;
      v.fxCom = line.effect;
      v.fxDat = line.arg;
      if (v.fxCom === FX.PAT_BREAK && g.patCnt === 63) g.patCnt = 62;
      const argHi = v.fxDat & 0xf0;
      const argLow = v.fxDat & 0x0f;
      if (v.fxCom === FX.NEW_VOL) v.stepFxCnt = argLow;
      else if (v.fxCom === FX.EXTRA) {
        if (argHi === EX.NOTE_CUT) v.stepFxCnt = argLow;
        else if (argHi === EX.PAT_DELAY) {
          if (g.patDelayCnt < 0) g.patDelayCnt = s8(argLow);
        } else if (argHi === EX.PAT_LOOP) {
          if (g.loopCnt !== 0xf0 && argLow !== 0) {
            if (g.loopCnt === 0) g.loopCnt = argLow;
            g.loopCnt = u8(g.loopCnt - 1);
            if (g.loopCnt === 0) g.loopCnt = 0xf0;
            g.loopFlag = true;
          }
        }
      }

      let instr;
      const instrNum = line.instrument - 1;
      if (instrNum < 0) {
        instr = v.instrument;
        if (!instr) return;
        if (line.note !== 0 && !isTonePorta(v.fxCom)) this.useOldInstrument(line, v, instr);
      } else {
        if (instrNum >= s.instruments.length) return;
        instr = s.instruments[instrNum];
        if (line.note === 0) {
          if (!instr.synth && v.instrument !== instr) {
            v.instrument = instr;
            v.instrumentNumber = instrNum;
            v.chFlag = 1;
            this.startRepeat(line, v, instr);
          }
          v.volume = instr.volume;
        } else {
          v.oldSampleOffset = 0;
          if (v.instrument !== instr || !isTonePorta(v.fxCom)) {
            v.instrument = instr;
            v.instrumentNumber = instrNum;
            this.useOldInstrument(line, v, instr);
          }
          v.volume = instr.volume;
        }
      }

      let note = line.note;
      if (note === 0) {
        note = v.lastNote;
        if (note === 0 || note > 60) return;
      } else {
        v.slideFlag = false;
        v.lastNote = note;
        if (note > 60) return;
      }
      v.arpFineTune = instr.fineTune;
      note--;

      if (isTonePorta(v.fxCom) && line.note !== 0) {
        v.slideFlag = true;
        const period = PERIODS[v.arpFineTune][note];
        v.perSlide = s16(v.period + v.perSlide - period);
      }

      if (v.arpTab[1] === -1) {
        v.arpOff = 0;
        v.arpCnt = 0;
      }

      if (v.fxCom === FX.ARP && v.fxDat !== 0) {
        v.arpTab[0] = note;
        v.arpTab[1] = note + ((v.fxDat & 0xf0) >> 4);
        v.arpTab[2] = note + (v.fxDat & 0x0f);
        v.arpTab[3] = -1;
      } else {
        const arp = s.arpeggios[line.arpeggio];
        let r = 0;
        let w = 0;
        let b = arp[r++];
        let count = b >> 4;
        if (count !== 0) {
          v.arpTab[w++ & 7] = (b & 0x0f) + note;
          count--;
          while (count > 0) {
            b = arp[r];
            v.arpTab[w++ & 7] = ((b & 0xf0) >> 4) + note;
            count--;
            if (count === 0) break;
            v.arpTab[w++ & 7] = (b & 0x0f) + note;
            count--;
          }
        } else {
          v.arpOff = 0;
          v.arpCnt = u8(v.arpSpd - 1);
          v.arpTab[w++ & 7] = note;
        }
        v.arpTab[w & 7] = -1;
      }
    }

    useOldInstrument(line, v, instr) {
      v.vibCont = 0;
      this.initAdsr(v, instr);
      if (!instr.synth) this.startSample(line, v, instr);
      else this.initSynth(line, v, instr);
    }

    startSample(line, v, ins) {
      v.vibOn = 0x21;
      v.chMode = 0;
      if (v.fxCom === FX.EXTRA) {
        const ex = v.fxDat & 0xf0;
        const argLow = v.fxDat & 0x0f;
        if (ex === EX.NOTE_DELAY) v.stepFxCnt = argLow;
        else {
          if (ex === EX.RETRIG) v.stepFxCnt = argLow;
          v.chFlag = 3;
        }
      } else v.chFlag = 3;
      this.startRepeat(line, v, ins);
    }

    startRepeat(line, v, ins) {
      const g = this.g;
      if (line.note !== 0) v.perSlide = 0;
      const wave = this.song.waveForms[ins.waveForm] || null;
      v.oldWaveLen = v.waveLen;
      v.waveLen = u16(ins.length);
      if (ins.loopLength !== 0) {
        if (g.oversize || ins.loopStart !== 0) {
          v.repeatStart = wave;
          v.repeatOffset = ins.loopStart * 2;
          v.repeatLength = u16(ins.loopLength);
          if (!g.oversize) v.waveLen = u16(ins.loopLength + ins.loopStart);
        } else {
          v.repeatStart = wave;
          v.repeatOffset = 0;
          v.repeatLength = u16(ins.loopLength);
        }
      } else {
        v.repeatStart = null;
        v.repeatOffset = 0;
        v.repeatLength = 0;
      }
      const offset = ins.startOffset * 2;
      v.waveLen = u16(v.waveLen - Math.floor(v.oldSampleOffset / 2));
      if (v.fxCom === FX.SAMPLE_OFFSET) {
        const newOffset = v.fxDat * 256;
        const newWaveLen = s16(v.waveLen - newOffset / 2);
        if (newWaveLen < 0) {
          v.waveForm = v.repeatStart;
          v.waveFormOffset = v.repeatOffset;
          v.waveLen = u16(v.repeatOffset + v.repeatLength);
        } else {
          v.waveLen = newWaveLen;
          v.oldSampleOffset += newOffset;
          v.waveForm = wave;
          v.waveFormOffset = offset + v.oldSampleOffset;
        }
      } else {
        v.waveForm = wave;
        v.waveFormOffset = offset + v.oldSampleOffset;
      }
    }

    initAdsr(v, ins) {
      if (v.fxCom !== FX.SYNTH_CTRL || (v.fxDat & 0x01) === 0) {
        v.synthVol = ins.envStart;
        if (ins.envAdd !== 0) {
          v.synthAdd = ins.envAdd;
          v.synthSub = ins.envSub;
          v.synthEnd = ins.envEnd;
          v.synthEnv = ENV_ADD;
        } else {
          v.synthVol = 127;
          v.synthEnv = ENV_DONE;
        }
      }
    }

    initSynth(line, v, ins) {
      v.chMode = 1;
      const effect = v.fxCom;
      const ex = v.fxDat & 0xf0;
      if (effect === FX.EXTRA && ex === EX.RETRIG) v.stepFxCnt = v.fxDat & 0x0f;
      if (line.note === 0) return;
      v.perSlide = 0;
      const arg = effect === FX.SYNTH_CTRL ? v.fxDat : 0;
      if ((arg & 0x10) === 0) {
        if (effect === FX.EXTRA && ex === EX.NOTE_DELAY) v.stepFxCnt = v.fxDat & 0x0f;
        else v.chFlag = 3;
        const wave = this.song.waveForms[ins.waveForm] || null;
        let reset = true;
        if (v.waveForm === wave && v.waveFormOffset === 0) {
          v.chFlag = 0;
          reset = v.synthWaveCont === 0;
        }
        if (reset) {
          v.waveForm = wave;
          v.waveFormOffset = 0;
          let waveLength = ins.length;
          let offset = 0;
          if (effect === FX.SAMPLE_OFFSET) {
            offset = v.fxDat * waveLength;
            if (v.synthWaveStop !== 0) {
              v.synthWaveAct = wave;
              v.synthWaveActOffset = offset;
              v.repeatStart = wave;
              v.repeatOffset = offset;
            }
          }
          if (v.synthWaveStop === 0) {
            v.synthWaveAct = wave;
            v.synthWaveActOffset = offset;
            v.oldWaveLen = v.waveLen;
            v.waveLen = waveLength;
            v.repeatLength = waveLength;
            waveLength *= 2;
            v.synthWaveAddBytes = waveLength;
            v.repeatStart = wave;
            v.repeatOffset = ins.waveLoopStart * waveLength + offset;
            v.synthWaveEndOffset = ins.waveLength * waveLength + offset;
            v.synthWaveRep = wave;
            v.synthWaveRepOffset = ins.waveLoopStart * waveLength + offset;
            v.synthWaveRepEndOffset = (ins.waveLoopLength + ins.waveLoopStart) * waveLength + offset;
            v.synthWaveCnt = ins.waveSpeed;
            v.synthWaveSpd = ins.waveSpeed;
            v.synthWaveRepCtrl = ins.waveLoopControl;
          }
        }
      }
      // the vibrato of the synth instrument
      v.vibOn = 0;
      if (ins.vibWave !== 3) {
        v.vibTrigDelay = ins.vibDelay;
        if (ins.vibParam !== 0) {
          this.fxVibrato(v, ins.vibParam);
          v.vibAmpl &= 0b10011111;
          v.vibAmpl |= u8((ins.vibWave >> 3) | (ins.vibWave << 5));
          v.vibCont = 1;
        } else v.vibTrigDelay = -2;
      } else v.vibOn = 0x21;
    }

    playFx() {
      const g = this.g;
      const pattern = this.song.positionList[g.position];
      if (pattern !== g.currentPattern) g.currentPattern = pattern;
      for (let i = 0; i < this.n; i++) this.doFx(this.v[i]);
    }

    doFx(v) {
      const g = this.g;
      if (v.vibCont === 0) v.vibOn = 0x21;
      v.arpCnt = u8(v.arpCnt + 1);
      if (v.arpCnt >= v.arpSpd) v.arpCnt = 0;
      let po = v.arpTab[v.arpOff];
      if (po >= 0) {
        if (po >= 60) po = 59;
        v.period = PERIODS[v.arpFineTune][po];
        v.arpOff = (v.arpOff + 1) & 7;
      } else v.arpOff = 0;

      if (v.fxCom !== FX.ARP) {
        const arg = v.fxDat;
        if (g.frameCnt !== 0) {
          switch (v.fxCom) {
            case FX.SLIDE_UP: v.perSlide = s16(v.perSlide - arg); break;
            case FX.SLIDE_DOWN: v.perSlide = s16(v.perSlide + arg); break;
            case FX.TONE_PORTA:
              if (arg !== 0) v.glissSpd = arg;
              this.fxToneSlide(v);
              break;
            case FX.VIBRATO:
              v.vibOn = 1;
              this.fxVibrato(v, arg);
              break;
            case FX.TONE_VOL:
              this.fxToneSlide(v);
              this.fxVolSlide(v, arg);
              break;
            case FX.VIB_VOL:
              this.fxVibOldAmpl(v);
              this.fxVolSlide(v, arg);
              break;
            case FX.VOL_SLIDE: this.fxVolSlide(v, arg); break;
            default:
          }
        }
        switch (v.fxCom) {
          case FX.POS_JUMP:
            g.newPosition = u8(arg - 1);
            g.patCnt = 0;
            g.patternBreak = true;
            break;
          case FX.SET_VOL: v.volume = Math.min(64, arg); break;
          case FX.PAT_BREAK: {
            const t = (arg & 0xf0) >> 1;
            let pos = u8(t + (t >> 2) + (arg & 0x0f));
            if (pos >= 64) pos = 0;
            g.patCnt = pos;
            g.newPosition = g.position;
            g.patternBreak = true;
            break;
          }
          case FX.EXTRA: this.fxExtra(v, arg); break;
          case FX.SPEED:
            if (arg !== 0) {
              if (arg <= 32) g.speed = arg;
              else if (arg <= 200) this.ticksPerSec = arg / 2.5;
            } else {
              this.endReached = true;
            }
            break;
          case FX.NEW_VOL:
            if (v.stepFxCnt === 0) v.volume = ((arg & 0xf0) >> 4) * 4 + 4;
            else v.stepFxCnt--;
            break;
          case FX.WAVE_SPEED: v.synthWaveSpd = (arg & 0xf0) >> 4; break;
          case FX.ARP_SPEED:
            if (arg & 0x0f) v.arpSpd = arg & 0x0f;
            break;
          case FX.VOL_VIB:
            this.fxVibOldAmpl(v);
            v.volume = Math.min(64, arg);
            break;
          case FX.FINE_PORTA_UP:
          case FX.FINE_PORTA_DOWN: {
            const nib = NIBBLE[(arg & 0xf0) >> 4];
            if (nib < 0) this.fxFineVolDown(v, -nib);
            else this.fxFineVolUp(v, nib);
            if (g.frameCnt !== 0) v.perSlide = s16(v.perSlide + (v.fxCom === FX.FINE_PORTA_UP ? -(arg & 0x0f) : arg & 0x0f));
            break;
          }
          case FX.AVOID_NOISE: g.noiseAvoid = arg !== 0; break;
          case FX.OVERSIZE: g.oversize = arg !== 0; break;
          case FX.FINE_VOL_VIB:
            this.fxVibOldAmpl(v);
            this.fxFineVolUpDown(v, arg);
            break;
          case FX.SYNTH_DRUMS:
            v.perSlide = s16(v.perSlide + u8((arg >> 4) * 8));
            this.fxVolSlide(v, arg & 0x0f);
            break;
          case FX.VOL_TONE:
            this.fxToneSlide(v);
            v.volume = Math.min(64, arg);
            break;
          case FX.FINE_VOL_TONE:
            this.fxToneSlide(v);
            this.fxFineVolUpDown(v, arg);
            break;
          case FX.TRACK_VOL: v.trackVolume = Math.min(64, arg); break;
          case FX.WAVE_MODE:
            v.synthWaveCont = arg & 0x0f;
            v.synthWaveStop = (arg & 0xf0) >> 4;
            break;
          default:
        }
      }
      this.doSynth(v);
    }

    fxToneSlide(v) {
      if (v.slideFlag && v.perSlide !== 0) {
        if (v.perSlide < 0) {
          v.perSlide = s16(v.perSlide + v.glissSpd);
          if (v.perSlide >= 0) v.perSlide = 0;
        } else {
          v.perSlide = s16(v.perSlide - v.glissSpd);
          if (v.perSlide < 0) v.perSlide = 0;
        }
      }
    }

    fxVibrato(v, arg) {
      if (arg !== 0) {
        const spd = (arg & 0xf0) >> 4;
        if (spd !== 0) v.vibSpd = spd;
        const ampl = arg & 0x0f;
        if (ampl !== 0) v.vibAmpl = (v.vibAmpl & 0xf0) | ampl;
      }
    }

    fxVibOldAmpl(v) {
      if (v.vibDone) return;
      v.vibDone = true;
      const w = v.vibAmpl & 0x60;
      const table = w === 0 ? VIB_SINE : w === 32 ? VIB_RAMP : VIB_SQUARE;
      const add = ((v.vibAmpl & 0x0f) * table[v.vibPos & 31]) >> 7;
      v.period = u16(v.vibAmpl & 0x80 ? v.period - add : v.period + add);
      v.vibPos = u8(v.vibPos + v.vibSpd);
      if (v.vibPos >= 32) {
        v.vibPos &= 0x1f;
        v.vibAmpl ^= 0x80;
      }
    }

    fxVolSlide(v, arg) {
      const lo = arg & 0x0f;
      const hi = (arg & 0xf0) >> 4;
      let vol = s8(v.volume);
      if (hi === 0) vol = Math.max(0, s8(vol - lo));
      else vol = Math.min(64, s8(vol + hi));
      v.volume = u8(vol);
    }

    fxFineVolUp(v, arg) {
      if (this.g.frameCnt === 0) v.volume = Math.min(64, u8(v.volume + arg));
    }

    fxFineVolDown(v, arg) {
      if (this.g.frameCnt === 0) v.volume = Math.max(0, s8(v.volume - arg));
    }

    fxFineVolUpDown(v, arg) {
      const hi = (arg & 0xf0) >> 4;
      if (hi === 0) this.fxFineVolDown(v, arg & 0x0f);
      else this.fxFineVolUp(v, hi);
    }

    fxExtra(v, arg) {
      const g = this.g;
      const lo = arg & 0x0f;
      switch (arg & 0xf0) {
        case EX.FILTER: this.amigaFilter = lo === 0; break;
        case EX.FINE_UP:
          if (g.frameCnt === 0) v.perSlide = s16(v.perSlide - lo);
          break;
        case EX.FINE_DOWN:
          if (g.frameCnt === 0) v.perSlide = s16(v.perSlide + lo);
          break;
        case EX.VIB_WAVE: {
          const a = lo & 0x03;
          v.vibAmpl = (v.vibAmpl & 0b10011111) | u8((a >> 3) | (a << 5));
          break;
        }
        case EX.SET_LOOP: this.setLoopPoint(); break;
        case EX.PAT_LOOP:
          if (lo === 0) this.setLoopPoint();
          break;
        case EX.RETRIG:
        case EX.NOTE_DELAY:
          if (v.stepFxCnt === 0) {
            v.chFlag = 3;
            v.fxCom = 0xef;
          } else v.stepFxCnt--;
          break;
        case EX.FINE_VOL_UP: this.fxFineVolUp(v, lo); break;
        case EX.FINE_VOL_DOWN: this.fxFineVolDown(v, lo); break;
        case EX.NOTE_CUT:
          if (v.stepFxCnt === 0) v.volume = 0;
          else v.stepFxCnt--;
          break;
        default:
      }
    }

    setLoopPoint() {
      const g = this.g;
      const lp = u8(g.patCnt - 1);
      if (lp !== g.loopPoint) {
        g.loopPoint = lp;
        g.loopCnt = 0;
      }
    }

    doSynth(v) {
      v.vibDone = false;
      const resetLoop = () => {
        switch (v.synthWaveRepCtrl) {
          case 0:
            v.synthWaveAct = v.synthWaveRep;
            v.synthWaveActOffset = v.synthWaveRepOffset;
            v.synthWaveEndOffset = v.synthWaveRepEndOffset;
            break;
          case 1: {
            v.synthWaveAct = v.synthWaveRep;
            v.synthWaveActOffset = v.synthWaveEndOffset;
            let off = v.synthWaveAddBytes;
            if (off >= 0) off = -off;
            if (v.synthWaveStop !== 0) return;
            v.synthWaveActOffset += off;
            v.synthWaveAddBytes = off;
            break;
          }
          default:
            v.synthWaveAct = v.synthWaveRep;
            v.synthWaveEndOffset = v.synthWaveRepEndOffset;
            v.synthWaveActOffset -= v.synthWaveAddBytes;
            v.synthWaveAddBytes = -v.synthWaveAddBytes;
        }
      };
      if (v.chFlag === 0) {
        if (v.chMode !== 0 && v.waveForm && v.synthWaveStop === 0) {
          v.synthWaveCnt = u8(v.synthWaveCnt + 1);
          if (v.synthWaveCnt >= v.synthWaveSpd) {
            v.synthWaveCnt = 0;
            const add = v.synthWaveAddBytes;
            v.synthWaveActOffset += add;
            if (add < 0) {
              if (v.synthWaveActOffset < v.synthWaveRepOffset) resetLoop();
            } else if (v.synthWaveActOffset >= v.synthWaveEndOffset) resetLoop();
            v.chFlag = 1;
            v.repeatStart = v.synthWaveAct;
            v.repeatOffset = v.synthWaveActOffset;
          }
        }
        if (v.waveForm) {
          let vol = v.synthVol;
          if (v.synthEnv === ENV_ADD) {
            vol += v.synthAdd;
            if (vol > 127) {
              vol = 127;
              v.synthEnv = ENV_SUB;
            }
          } else if (v.synthEnv === ENV_SUB) {
            vol -= v.synthSub;
            if (vol <= v.synthEnd) {
              vol = v.synthEnd;
              v.synthEnv = ENV_DONE;
            }
          }
          v.synthVol = u8(vol);
          if (v.vibOn !== 0x21) {
            if (v.vibTrigDelay === -1) v.vibOn = 1;
            else v.vibTrigDelay = s16(v.vibTrigDelay - 1);
          }
        }
      }
      if (v.vibOn === 1) this.fxVibOldAmpl(v);
    }

    // what the voice plays from now on
    setupChannel(v, ch) {
      const g = this.g;
      if (v.fxCom === FX.EXTRA && (v.fxDat & 0xf0) === EX.NOTE_DELAY) return;
      const rep = () => {
        if (!v.repeatStart || v.repeatLength <= 1) return 0;
        let len = v.repeatLength * 2;
        if (v.repeatOffset + len > v.repeatStart.length) len = v.repeatStart.length - v.repeatOffset;
        return len > 0 && v.repeatOffset < v.repeatStart.length && v.repeatOffset >= 0 ? len : 0;
      };
      if ((v.chFlag & 0x02) !== 0 && v.waveForm) {
        const len = Math.max(0, Math.min(v.waveForm.length - v.waveFormOffset, v.waveLen * 2));
        if (g.noiseAvoid && !(v.oldWaveLen > 255 || v.oldWaveLen === 0 || v.waveLen > 255)) ch.setSample(v.waveForm, v.waveFormOffset, len);
        else ch.play(v.waveForm, v.waveFormOffset, len);
        const rl = rep();
        if (rl) ch.setLoop(v.repeatStart, v.repeatOffset, rl);
      } else {
        const rl = rep();
        if (rl) {
          ch.setSample(v.repeatStart, v.repeatOffset, rl);
          ch.setLoop(v.repeatStart, v.repeatOffset, rl);
        }
      }
      let period = v.period + v.perSlide;
      if (period < 0) period = 0x100000000 + period; // as the original's unsigned value: next to silent
      else if (period < 103) period = 103;
      ch.period = period;
      ch.volume = Math.floor((Math.floor((v.volume * v.synthVol) / 128) * v.trackVolume) / 64);
      v.chFlag = 0;
    }

    // ---- sound
    // n frames into L and R; fewer when the song has come to its end
    render(L, R, n) {
      const PAULA = 3546895;
      let done = 0;
      const sep = this.separation;
      const gain = this.n === 8 ? 0.32 : 0.5;
      const filt = this.useFilter && this.amigaFilter;
      const k = 1 - Math.exp((-2 * Math.PI * 3275) / this.rate);
      while (done < n) {
        if (this.tickLeft <= 0) {
          if (this.finished) break;
          this.tick();
          if (this.finished) break;
          this.tickLeft += this.rate / this.ticksPerSec;
        }
        const m = Math.min(n - done, Math.ceil(this.tickLeft));
        for (let i = done; i < done + m; i++) {
          L[i] = 0;
          R[i] = 0;
        }
        for (let c = 0; c < this.n; c++) {
          const ch = this.out[c];
          if (!ch.active || ch.volume <= 0) continue;
          const step = PAULA / ch.period / this.rate;
          const vol = ch.volume / 64 / 128;
          const dst = this.pan[c] ? R : L;
          for (let i = done; i < done + m; i++) {
            if (ch.pos >= ch.end) {
              ch.wrap();
              if (!ch.active) break;
            }
            const d = ch.data;
            const ip = ch.pos | 0;
            let sm = d[ip];
            if (this.interp) {
              const nx = ip + 1 < ch.end ? d[ip + 1] : ch.next ? ch.next.data[ch.next.off] : ch.loopData && ch.loopLen > 1 ? ch.loopData[ch.loopStart] : 0;
              sm += (nx - sm) * (ch.pos - ip);
            }
            dst[i] += sm * vol;
            ch.pos += step;
          }
          if (ch.active && ch.pos >= ch.end) ch.wrap();
        }
        // stereo separation, gain, and the Amiga's LED filter when the song turns it on
        for (let i = done; i < done + m; i++) {
          let l = L[i] * gain;
          let r = R[i] * gain;
          const ml = l * (0.5 + sep / 2) + r * (0.5 - sep / 2);
          const mr = r * (0.5 + sep / 2) + l * (0.5 - sep / 2);
          l = ml;
          r = mr;
          if (filt) {
            this.lpL += (l - this.lpL) * k;
            this.lpR += (r - this.lpR) * k;
            l = this.lpL;
            r = this.lpR;
          }
          L[i] = l;
          R[i] = r;
        }
        done += m;
        this.tickLeft -= m;
      }
      return done;
    }

    // ---- time without sound: the length, and seeking
    skipTicks(seconds) {
      let t = 0;
      while (t < seconds && !this.finished) {
        this.tick();
        t += 1 / this.ticksPerSec;
      }
      this.tickLeft = 0;
      return t;
    }
  }

  // The song's length in seconds (to the point where it comes back to a position it played)
  function duration(song) {
    const p = new Player(song, 48000);
    let t = 0;
    while (!p.finished && t < 3600) {
      p.tick();
      t += 1 / p.ticksPerSec;
    }
    return t;
  }

  return { parse, Player, duration };
})();
