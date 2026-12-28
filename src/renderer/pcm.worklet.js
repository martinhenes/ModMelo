/*
  Plays interleaved stereo float chunks produced by chip.worker.js.
  The worker and this processor talk over a MessageChannel ("feed" port):
    worker -> worklet: chunk {gen, data}, flush {gen, base}, eos {gen},
                       loop {gen}: the chunks from here on are the song from its start again
                       (repeat one: no gap between the passes)
    worklet -> worker: need {gen, frames}
  The main thread (node.port) sends play / pause / once (no more repeating: the song ends
  where a pass queued already would begin) and receives pos / loop / ended.
  pos carries t, the time in the song, and heard: the same without going back at a repeat.
  pos carries `under`: the times the queue ran dry while playing (the worker was late,
  heard as a dropout), counted since the worklet started.
*/
// Queue size: about `buffer` seconds are kept queued, more is asked for below half of it.
// Chip engines keep it short (mute and option changes are heard after the queue);
// decoded audio files (MP3) get more, the main thread sends { cmd: 'buffer', seconds }.
const DEFAULT_SECONDS = 1.0;
const LOOP = 'loop'; // in the queue: the song starts again here

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;      // frame offset into queue[0]
    this.queued = 0;      // frames queued
    this.gen = 0;
    this.base = 0;        // seconds at the start of this generation
    this.played = 0;      // frames played in this generation
    this.start = 0;       // seconds heard before this pass of the song
    this.playing = false;
    this.eos = false;
    this.requested = false;
    this.endedSent = false;
    this.feed = null;
    this.tick = 0;
    this.target = DEFAULT_SECONDS * sampleRate;
    this.primed = false;  // a chunk of this generation arrived (before it, silence is expected)
    this.dry = false;
    this.under = 0;
    this.port.onmessage = (e) => this.onMain(e.data);
  }

  onMain(d) {
    if (d.cmd === 'feed') {
      // another engine (a plugin's page instead of the worker): the old port goes quiet
      if (this.feed && this.feed !== d.port) this.feed.onmessage = null;
      this.feed = d.port;
      this.feed.onmessage = (e) => this.onFeed(e.data);
    } else if (d.cmd === 'play') {
      this.playing = true;
    } else if (d.cmd === 'pause') {
      this.playing = false;
    } else if (d.cmd === 'once') {
      const at = this.queue.indexOf(LOOP);
      if (at >= 0) {
        this.queue.length = at;
        this.queued = this.queue.reduce((sum, c) => sum + c.length / 2, 0) - this.offset;
        this.eos = true; // what still comes from the worker is not wanted
      }
    } else if (d.cmd === 'buffer') {
      this.target = Math.round((d.seconds || DEFAULT_SECONDS) * sampleRate);
    }
  }

  onFeed(d) {
    if (d.cmd === 'flush') {
      this.queue = [];
      this.offset = 0;
      this.queued = 0;
      this.gen = d.gen;
      this.base = d.base || 0;
      this.played = 0;
      this.start = 0;
      this.eos = false;
      this.requested = false;
      this.endedSent = false;
      this.primed = false;
      this.dry = false;
      this.request();
    } else if (d.gen !== this.gen) {
      // stale data from before a seek / subsong change
    } else if (this.eos) {
      // the song has ended (see once)
    } else if (d.cmd === 'loop') {
      this.queue.push(LOOP);
    } else if (d.cmd === 'chunk') {
      this.queue.push(d.data);
      this.queued += d.data.length / 2;
      this.requested = false;
      this.primed = true;
    } else if (d.cmd === 'eos') {
      this.eos = true;
      this.requested = false;
    }
  }

  request() {
    if (!this.feed || this.requested || this.eos) return;
    const want = this.target - this.queued;
    if (want <= 0) return;
    this.requested = true;
    this.feed.postMessage({ cmd: 'need', gen: this.gen, frames: want });
  }

  process(_inputs, outputs) {
    const [l, r] = outputs[0];
    const n = l.length;
    if (this.playing) {
      let i = 0;
      while (i < n && this.queue.length) {
        const chunk = this.queue[0];
        if (chunk === LOOP) {
          this.queue.shift();
          this.start += this.base + this.played / sampleRate;
          this.base = 0;
          this.played = 0;
          this.port.postMessage({ cmd: 'loop', gen: this.gen });
          continue;
        }
        const frames = chunk.length / 2;
        const take = Math.min(n - i, frames - this.offset);
        for (let k = 0; k < take; k++) {
          const s = (this.offset + k) * 2;
          l[i + k] = chunk[s];
          r[i + k] = chunk[s + 1];
        }
        i += take;
        this.offset += take;
        this.queued -= take;
        this.played += take;
        if (this.offset >= frames) {
          this.queue.shift();
          this.offset = 0;
        }
      }
      // Ran dry in the middle of the song: count each dropout once
      const dry = i < n && this.primed && !this.eos;
      if (dry && !this.dry) this.under++;
      this.dry = dry;
      if (this.queued < this.target / 2) this.request();
      if (this.eos && !this.queue.length && !this.endedSent) {
        this.endedSent = true;
        this.port.postMessage({ cmd: 'ended', gen: this.gen });
      }
      if (++this.tick % 8 === 0) {
        const t = this.base + this.played / sampleRate;
        this.port.postMessage({ cmd: 'pos', gen: this.gen, t, heard: this.start + t, under: this.under });
      }
    }
    return true;
  }
}

registerProcessor('sampl-pcm', PcmProcessor);
