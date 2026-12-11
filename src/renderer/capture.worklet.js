/*
  Hands the audio that is playing to the instrument detection worker.
  The input is mixed to mono and sent in blocks over the port the main thread
  gives with { cmd: 'port' }; each block carries the AudioContext time of its
  first sample, which the worker maps to a position in the song.
  Its output is silence (it only has to be pulled by the graph).

  Messages out (on the given port): { ct, rate, data: Float32Array }
  Messages in: { cmd: 'port', port } | { cmd: 'on', on }
*/
const BLOCK = 2048;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.out = null;
    this.on = false;
    this.buf = new Float32Array(BLOCK);
    this.n = 0;
    this.ct = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.cmd === 'port') this.out = d.port;
      else if (d.cmd === 'on') {
        this.on = d.on;
        this.n = 0;
      }
    };
  }

  process(inputs) {
    const chans = inputs[0];
    if (!this.on || !this.out || !chans || !chans.length) return true;
    const len = chans[0].length;
    const k = 1 / chans.length;
    for (let i = 0; i < len; i++) {
      if (this.n === 0) this.ct = currentTime + i / sampleRate;
      let v = 0;
      for (let c = 0; c < chans.length; c++) v += chans[c][i];
      this.buf[this.n++] = v * k;
      if (this.n === BLOCK) {
        this.out.postMessage({ ct: this.ct, rate: sampleRate, data: this.buf }, [this.buf.buffer]);
        this.buf = new Float32Array(BLOCK);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor('sampl-capture', CaptureProcessor);
