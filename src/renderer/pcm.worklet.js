/*
  Plays interleaved stereo float chunks produced by chip.worker.js.
  The worker and this processor talk over a MessageChannel ("feed" port):
    worker -> worklet: chunk {gen, data}, flush {gen, base}, eos {gen}
    worklet -> worker: need {gen, frames}
  The main thread (node.port) sends play / pause and receives pos / ended.
*/
const TARGET_SECONDS = 1.0; // keep about this much audio queued
const LOW_SECONDS = 0.5;    // ask for more below this

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;      // frame offset into queue[0]
    this.queued = 0;      // frames queued
    this.gen = 0;
    this.base = 0;        // seconds at the start of this generation
    this.played = 0;      // frames played in this generation
    this.playing = false;
    this.eos = false;
    this.requested = false;
    this.endedSent = false;
    this.feed = null;
    this.tick = 0;
    this.port.onmessage = (e) => this.onMain(e.data);
  }

  onMain(d) {
    if (d.cmd === 'feed') {
      this.feed = d.port;
      this.feed.onmessage = (e) => this.onFeed(e.data);
    } else if (d.cmd === 'play') {
      this.playing = true;
    } else if (d.cmd === 'pause') {
      this.playing = false;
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
      this.eos = false;
      this.requested = false;
      this.endedSent = false;
      this.request();
    } else if (d.gen !== this.gen) {
      // stale data from before a seek / subsong change
    } else if (d.cmd === 'chunk') {
      this.queue.push(d.data);
      this.queued += d.data.length / 2;
      this.requested = false;
    } else if (d.cmd === 'eos') {
      this.eos = true;
      this.requested = false;
    }
  }

  request() {
    if (!this.feed || this.requested || this.eos) return;
    const want = Math.round(TARGET_SECONDS * sampleRate) - this.queued;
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
      if (this.queued < LOW_SECONDS * sampleRate) this.request();
      if (this.eos && !this.queue.length && !this.endedSent) {
        this.endedSent = true;
        this.port.postMessage({ cmd: 'ended', gen: this.gen });
      }
      if (++this.tick % 8 === 0) {
        this.port.postMessage({ cmd: 'pos', gen: this.gen, t: this.base + this.played / sampleRate });
      }
    }
    return true;
  }
}

registerProcessor('sampl-pcm', PcmProcessor);
