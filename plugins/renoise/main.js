
/* ==========================================================================
   ModMelo input plugin: Renoise
   Plays Renoise songs (.xrns) with xrns-player (above, WebAssembly). It reads songs of Renoise
   2.7 and newer. Older ones (Renoise 1.5–2.6) can be brought to that form (upgradeXml), but the
   player does not take all of them yet (UPGRADE_OLD): for now they are refused with a message.
   ========================================================================== */
(function () {
  'use strict';
  const L = (en, cs) => ({ en, cs });
  const UPGRADE_OLD = false;
  let modP = null;
  const wasm = () => (modP ||= createXrns());

  // ------------------------------------------------------------------ zip
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

  function zipEntries(b) {
    let e = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (u32(b, i) === 0x06054b50) {
        e = i;
        break;
      }
    }
    if (e < 0) throw new Error('Not a Renoise song (no zip)');
    const n = u16(b, e + 10);
    let p = u32(b, e + 16);
    const out = [];
    for (let i = 0; i < n && u32(b, p) === 0x02014b50; i++) {
      const nameLen = u16(b, p + 28);
      const extraLen = u16(b, p + 30);
      const commentLen = u16(b, p + 32);
      const local = u32(b, p + 42);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
      const lName = u16(b, local + 26);
      const lExtra = u16(b, local + 28);
      out.push({
        name,
        method: u16(b, p + 10),
        crc: u32(b, p + 16),
        csize: u32(b, p + 20),
        usize: u32(b, p + 24),
        data: local + 30 + lName + lExtra
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  async function inflate(data) {
    const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  async function deflate(data) {
    const s = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  let crcTable = null;
  function crc32(d) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    let c = 0xffffffff;
    for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // a zip of { name, method, crc, usize, body }; the local headers are what the player reads
  function zipWrite(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const h = new Uint8Array(30 + name.length);
      const dv = new DataView(h.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(8, f.method, true);
      dv.setUint32(14, f.crc, true);
      dv.setUint32(18, f.body.length, true);
      dv.setUint32(22, f.usize, true);
      dv.setUint16(26, name.length, true);
      h.set(name, 30);
      const c = new Uint8Array(46 + name.length);
      const cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, f.method, true);
      cv.setUint32(16, f.crc, true);
      cv.setUint32(20, f.body.length, true);
      cv.setUint32(24, f.usize, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, off, true);
      c.set(name, 46);
      parts.push(h, f.body);
      central.push(c);
      off += h.length + f.body.length;
    }
    const cdSize = central.reduce((a, c) => a + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, off, true);
    const out = new Uint8Array(off + cdSize + 22);
    let p = 0;
    for (const x of [...parts, ...central, end]) {
      out.set(x, p);
      p += x.length;
    }
    return out;
  }

  // ------------------------------------------------------------------ older songs
  // Renoise 1.5–2.6 (doc_version < 37) in the form of 2.7: the sequence as entries, the split map
  // as note-on mappings, the envelopes as sample envelopes, the tempo as BPM and 4 lines per
  // beat. Their effect commands (numbered, before the letters of 2.7) are left out, and the
  // track effects, whose parameters were laid out differently.
  const TRACK_DEVICES = /^(Sequencer(Group|Send|Master)?TrackDevice)$/;

  // the element children (childNodes: also with a DOM that has no .children)
  const kids = (el) => (el ? Array.prototype.filter.call(el.childNodes, (n) => n.nodeType === 1) : []);
  function child(el, name) {
    for (const c of kids(el)) if (c.tagName === name) return c;
    return null;
  }
  function add(doc, parent, name, text) {
    const e = doc.createElement(name);
    if (text != null) e.textContent = String(text);
    parent.appendChild(e);
    return e;
  }

  function upgradeXml(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (!root || root.tagName !== 'RenoiseSong') throw new Error('Not a Renoise song');
    root.setAttribute('doc_version', '37');

    // tempo: a line was TPL ticks of 2.5/BPM s; now 4 lines a beat
    const g = child(root, 'GlobalSongData');
    if (g) {
      const bpmEl = child(g, 'BeatsPerMin');
      const tplEl = child(g, 'TicksPerLine');
      const bpm = bpmEl ? parseFloat(bpmEl.textContent) || 125 : 125;
      const tpl = tplEl ? parseInt(tplEl.textContent, 10) || 6 : 6;
      if (!child(g, 'LinesPerBeat')) {
        if (bpmEl) bpmEl.textContent = String(Math.round(((bpm * 6) / tpl) * 1000) / 1000);
        add(doc, g, 'LinesPerBeat', 4);
      }
    }

    // the sequence
    const ps = child(root, 'PatternSequence');
    if (ps) {
      const old = child(ps, 'PatternSequence');
      if (old && !child(ps, 'SequenceEntries')) {
        const entries = doc.createElement('SequenceEntries');
        for (const p of kids(old)) {
          if (p.tagName !== 'Pattern') continue;
          const se = add(doc, entries, 'SequenceEntry');
          add(doc, se, 'IsSectionStart', 'false');
          add(doc, se, 'SectionName', '');
          add(doc, se, 'Pattern', p.textContent.trim());
        }
        ps.replaceChild(entries, old);
      }
    }

    // instruments
    const insts = child(root, 'Instruments');
    for (const ins of kids(insts)) {
      const split = child(ins, 'SplitMap');
      const samplesEl = child(ins, 'Samples');
      const samples = kids(samplesEl).filter((x) => x.tagName === 'Sample');
      if (split && !child(ins, 'SampleSplitMap')) {
        const map = kids(split).map((x) => parseInt(x.textContent, 10) || 0);
        const ssm = doc.createElement('SampleSplitMap');
        const on = add(doc, ssm, 'NoteOnMappings');
        add(doc, ssm, 'NoteOffMappings');
        let start = 0;
        for (let n = 1; n <= map.length; n++) {
          if (n < map.length && map[n] === map[start]) continue;
          const idx = map[start];
          if (idx >= 0 && idx < samples.length) {
            const bn = child(samples[idx], 'BaseNote');
            const m = add(doc, on, 'NoteOnMapping');
            add(doc, m, 'SampleIndex', idx);
            add(doc, m, 'UseEnvelopes', 'true');
            add(doc, m, 'MapVelocityToVolume', 'true');
            add(doc, m, 'BaseNote', bn ? bn.textContent.trim() : 48);
            add(doc, m, 'NoteStart', start);
            add(doc, m, 'NoteEnd', n - 1);
            add(doc, m, 'VelocityStart', 0);
            add(doc, m, 'VelocityEnd', 127);
          }
          start = n;
        }
        ins.replaceChild(ssm, split);
      }
      const env = child(ins, 'Envelopes');
      if (env && !child(ins, 'SampleEnvelopes')) {
        const se = doc.createElement('SampleEnvelopes');
        while (env.firstChild) se.appendChild(env.firstChild);
        ins.replaceChild(se, env);
      }
    }

    // patterns: volume and panning as numbers 00–80 only, no old effect commands
    const okLevel = /^([0-7][0-9A-Fa-f]|80)$/;
    for (const col of Array.from(doc.getElementsByTagName('NoteColumn'))) {
      for (const tag of ['Volume', 'Panning']) {
        const e = child(col, tag);
        if (e && !okLevel.test(e.textContent.trim())) col.removeChild(e);
      }
    }
    for (const ec of Array.from(doc.getElementsByTagName('EffectColumns'))) {
      while (ec.firstChild) ec.removeChild(ec.firstChild);
    }

    // automation: it points at the track effects by their number, which are gone
    for (const a of Array.from(doc.getElementsByTagName('Automations'))) a.parentNode.removeChild(a);

    // track effects: the mixer device of each track stays
    for (const devs of Array.from(doc.getElementsByTagName('Devices'))) {
      for (const d of kids(devs)) if (!TRACK_DEVICES.test(d.getAttribute('type') || d.tagName)) devs.removeChild(d);
    }
    return new XMLSerializer().serializeToString(doc);
  }

  // The song's version, and the song in the form the player reads
  async function prepare(bytes) {
    const entries = zipEntries(bytes);
    const song = entries.find((e) => e.name === 'Song.xml');
    if (!song) throw new Error('Not a Renoise song (no Song.xml)');
    const raw = bytes.subarray(song.data, song.data + song.csize);
    const xmlBytes = song.method === 8 ? await inflate(raw) : raw;
    const head = new TextDecoder().decode(xmlBytes.subarray(0, 400));
    const m = /doc_version="(\d+)"/.exec(head);
    const version = m ? parseInt(m[1], 10) : 0;
    const text = () => new TextDecoder().decode(xmlBytes);
    if (version >= 37) return { bytes, version, upgraded: false, xml: text };
    if (!UPGRADE_OLD) throw new Error(OLD_SONG);
    const xml = upgradeXml(text());
    const body = new TextEncoder().encode(xml);
    const files = [{ name: 'Song.xml', method: 8, crc: crc32(body), usize: body.length, body: await deflate(body) }];
    for (const e of entries) {
      if (e === song || !/^SampleData\//.test(e.name) || e.name.endsWith('/')) continue;
      files.push({ name: e.name, method: e.method, crc: e.crc, usize: e.usize, body: bytes.subarray(e.data, e.data + e.csize) });
    }
    return { bytes: zipWrite(files), version, upgraded: true, xml: () => xml };
  }

  const OLD_SONG = 'This song comes from Renoise 2.6 or older; the plugin plays songs of Renoise 2.7 and newer so far.';

  // title and artist from the song
  function songInfo(xml) {
    const head = xml.slice(0, 20000);
    const tag = (t) => {
      const m = new RegExp(`<${t}>([^<]*)</${t}>`).exec(head);
      return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim() : '';
    };
    return { title: tag('SongName'), artist: tag('Artist').replace(/^by\s+/i, '') };
  }

  // ------------------------------------------------------------------ the player
  ModMelo.register({
    defaults: { headroom: 0.7, limiter: true },

    input: {
      async open(bytes, o) {
        const M = await wasm();
        const song = await prepare(bytes);
        const rate = o.sampleRate;
        let S = o.settings;
        const broken = (err) => {
          modP = null; // its memory may be in pieces: the next song starts a new one
          return err;
        };
        const make = () => {
          let st = 0;
          try {
            const p = M._malloc(song.bytes.length);
            M.HEAPU8.set(song.bytes, p);
            st = M._xw_create(p, song.bytes.length, rate);
            M._free(p);
          } catch (err) {
            throw broken(new Error('This Renoise song cannot be played'));
          }
          if (!st) throw new Error('This Renoise song cannot be played');
          return st;
        };
        let st = make();
        const BLOCK = 4096;
        const out = M._malloc(BLOCK * 8);
        let alive = true;

        // the length and where each sequence entry starts: worked out in the background, a
        // little at a time between the blocks of sound
        const starts = [];
        let length = 0;
        (function measure() {
          let ms;
          try {
            ms = make();
          } catch {
            return;
          }
          const buf = M._malloc(BLOCK * 8);
          // the next slice as a message, not a timer: a hidden page's timers are slowed down
          const mc = new MessageChannel();
          const next = () => mc.port2.postMessage(0);
          let frames = 0;
          let lastSeq = -1;
          const step = () => {
            if (!alive) {
              M._xw_free(ms);
              M._free(buf);
              return;
            }
            const t0 = performance.now();
            while (performance.now() - t0 < 40) {
              const pos = M._xw_pos(ms);
              const seq = pos >> 16;
              if (seq !== lastSeq && (pos & 0xffff) === 0 && starts[seq] == null) starts[seq] = frames / rate;
              lastSeq = seq;
              let got;
              try {
                got = M._xw_render(ms, BLOCK, buf);
              } catch {
                broken();
                return; // no length then: the player's limit stays
              }
              if (got <= 0 || frames > rate * 3600) {
                length = frames / rate;
                M._xw_free(ms);
                M._free(buf);
                o.report({ duration: length });
                return;
              }
              frames += got;
            }
            next();
          };
          mc.port1.onmessage = step;
          setTimeout(next, 50);
        })();

        // a rough length until then: the whole song is there in seconds of lines
        const info = songInfo(song.xml());
        const shape = (L, R, n) => {
          const h = S.headroom;
          for (let i = 0; i < n; i++) {
            let l = L[i] * h;
            let r = R[i] * h;
            if (S.limiter) {
              // a soft knee above 0.8: songs mixed hot do not crack
              l = l > 0.8 ? 0.8 + 0.2 * Math.tanh((l - 0.8) / 0.2) : l < -0.8 ? -0.8 - 0.2 * Math.tanh((-l - 0.8) / 0.2) : l;
              r = r > 0.8 ? 0.8 + 0.2 * Math.tanh((r - 0.8) / 0.2) : r < -0.8 ? -0.8 - 0.2 * Math.tanh((-r - 0.8) / 0.2) : r;
            }
            L[i] = l;
            R[i] = r;
          }
        };

        return {
          subs: 1,
          duration: 0,
          info: {
            title: info.title,
            artist: info.artist,
            format: song.upgraded ? `Renoise (doc ${song.version}, older song)` : `Renoise (doc ${song.version})`,
            channels: 2
          },
          start() {
            M._xw_free(st);
            st = make();
          },
          render(left, right, frames) {
            let done = 0;
            while (done < frames) {
              const n = Math.min(BLOCK, frames - done);
              let got;
              try {
                got = M._xw_render(st, n, out);
              } catch (err) {
                throw broken(new Error('The Renoise player stopped with an error'));
              }
              if (got <= 0) break;
              const d = M.HEAPF32.subarray(out >> 2, (out >> 2) + got * 2);
              for (let i = 0; i < got; i++) {
                left[done + i] = d[i * 2];
                right[done + i] = d[i * 2 + 1];
              }
              done += got;
              if (got < n) break;
            }
            shape(left, right, done);
            return done;
          },
          // to the start of the sequence entry before t (from the measured starts), then the
          // rest made and dropped; before they are known: from the beginning
          async seek(t) {
            let seq = 0;
            let from = 0;
            for (let i = 0; i < starts.length; i++) {
              if (starts[i] != null && starts[i] <= t) {
                seq = i;
                from = starts[i];
              }
            }
            M._xw_free(st);
            st = make();
            if (seq > 0) M._xw_jump(st, seq);
            let skip = Math.round((t - from) * rate);
            while (skip > 0) {
              const t0 = performance.now();
              while (skip > 0 && performance.now() - t0 < 30) {
                const got = M._xw_render(st, Math.min(BLOCK, skip), out);
                if (got <= 0) return;
                skip -= got;
              }
              await new Promise((r) => setTimeout(r, 0));
            }
          },
          settings(ns) {
            S = ns;
          },
          close() {
            alive = false;
            M._xw_free(st);
            M._free(out);
          }
        };
      }
    },

    settings: [
      { type: 'heading', label: L('Sound', 'Zvuk') },
      {
        key: 'headroom', type: 'select', label: L('Level', 'Úroveň'),
        hint: L('Renoise songs are often mixed loud', 'Skladby z Renoise bývají namíchané nahlas'),
        options: [
          { value: 1, label: L('As mixed (100 %)', 'Jak je namíchaná (100 %)') },
          { value: 0.7, label: '70 %' },
          { value: 0.5, label: '50 %' }
        ]
      },
      {
        key: 'limiter', type: 'toggle', label: L('Soft limiter', 'Měkký limiter'),
        hint: L('Rounds off peaks instead of clipping them', 'Zaobluje špičky, místo aby se ořezávaly')
      }
    ]
  });
})();
