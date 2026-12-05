/*
  Feeds the analyzer with a live stream that WebKit plays in an <audio> element
  (WebKit gives Web Audio only silence for live streams). The main thread decodes
  a copy of the same bytes (stream tap) and sends the PCM here; this processor
  outputs it at the position the element is playing, so the analyzer shows what
  is heard. Its output goes to the analysers only, never to the speakers.

  Messages in: pcm {start, rate, l, r}   decoded audio from frame `start` (of the stream)
               sync {t, ct, playing}     the element was at `t` s at AudioContext time `ct`
               reset                     a new stream
*/
// Keep what is behind the play position only briefly; ahead of it (servers often send
// a long burst on connect) keep up to MAX_SECONDS
const BEHIND_SECONDS = 5;
const MAX_SECONDS = 180;

class TapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = []; // { start, l, r } in stream frames, ordered
    this.rate = 0;
    this.t = 0;
    this.ct = 0;
    this.playing = false;
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  onMessage(d) {
    if (d.cmd === 'pcm') {
      if (this.rate && d.rate !== this.rate) this.chunks = [];
      this.rate = d.rate;
      this.chunks.push({ start: d.start, l: d.l, r: d.r });
      this.trim();
    } else if (d.cmd === 'sync') {
      this.t = d.t;
      this.ct = d.ct;
      this.playing = d.playing;
    } else if (d.cmd === 'reset') {
      this.chunks = [];
      this.rate = 0;
      this.ct = 0;
      this.playing = false;
    }
  }

  trim() {
    const cs = this.chunks;
    const newest = cs[cs.length - 1];
    let keepFrom = newest.start + newest.l.length - MAX_SECONDS * this.rate;
    if (this.ct) keepFrom = Math.max(keepFrom, (this.t + (currentTime - this.ct) - BEHIND_SECONDS) * this.rate);
    let drop = 0;
    while (drop < cs.length - 1 && cs[drop].start + cs[drop].l.length < keepFrom) drop++;
    if (drop) {
      cs.splice(0, drop);
      this.ci = 0;
    }
  }

  // Sample of channel `ch` at stream frame `f` (integer), 0 when not decoded (yet).
  // Reads move forward through the chunks, so start from the last chunk used.
  sample(f, ch) {
    const cs = this.chunks;
    let i = Math.min(this.ci || 0, cs.length - 1);
    while (i > 0 && f < cs[i].start) i--;
    while (i < cs.length - 1 && f >= cs[i + 1].start) i++;
    this.ci = i;
    const c = cs[i];
    const k = f - c.start;
    return k >= 0 && k < c.l.length ? (ch ? c.r : c.l)[k] : 0;
  }

  process(_inputs, outputs) {
    const [L, R] = outputs[0];
    if (!this.playing || !this.rate || !this.chunks.length) return true;
    // Position of the first output frame in stream frames (fractional), linear interpolation
    const step = this.rate / sampleRate;
    let pos = (this.t + (currentTime - this.ct)) * this.rate;
    for (let i = 0; i < L.length; i++, pos += step) {
      const f = Math.floor(pos);
      const a = pos - f;
      L[i] = this.sample(f, 0) * (1 - a) + this.sample(f + 1, 0) * a;
      R[i] = this.sample(f, 1) * (1 - a) + this.sample(f + 1, 1) * a;
    }
    return true;
  }
}

registerProcessor('sampl-stream-tap', TapProcessor);
