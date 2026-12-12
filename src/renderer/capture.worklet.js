/*
  Hands the audio that is playing to the instrument detection worker.
  The input is sent in blocks, left and right (where a module puts its channels
  in the stereo field tells its instruments apart), over the port the main thread
  gives with { cmd: 'port' }; each block carries the AudioContext time of its
  first sample, which the worker maps to a position in the song.
  Its output is silence (it only has to be pulled by the graph).

  Messages out (on the given port): { ct, rate, data: Float32Array, right?: Float32Array }
  (data: left, or mono when the input has one channel)
  Messages in: { cmd: 'port', port } | { cmd: 'on', on }
*/
const BLOCK = 2048;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.out = null;
    this.on = false;
    this.buf = new Float32Array(BLOCK);
    this.right = new Float32Array(BLOCK);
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
    const stereo = chans.length > 1;
    const l = chans[0];
    const r = stereo ? chans[1] : null;
    for (let i = 0; i < len; i++) {
      if (this.n === 0) this.ct = currentTime + i / sampleRate;
      this.buf[this.n] = l[i];
      if (stereo) this.right[this.n] = r[i];
      if (++this.n === BLOCK) {
        const msg = { ct: this.ct, rate: sampleRate, data: this.buf };
        const move = [this.buf.buffer];
        if (stereo) {
          msg.right = this.right;
          move.push(this.right.buffer);
          this.right = new Float32Array(BLOCK);
        }
        this.out.postMessage(msg, move);
        this.buf = new Float32Array(BLOCK);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor('sampl-capture', CaptureProcessor);
