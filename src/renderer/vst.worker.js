/*
  The WebSocket to the VST3 host process (src-tauri/src/vsthost). Audio never passes through
  the main thread: each plug-in's AudioWorkletNode ('mm-vst' in fx.worklet.js) has a
  MessagePort straight to this worker.

  From the page:  connect {url} · send {text} · port {slot, port} · unport {slot}
  To the page:    open · msg {text} · closed
  Audio blocks:   worklet → {pos, l, r} → binary to the host → back to the same worklet
*/
let ws = null;
const ports = new Map(); // slot -> MessagePort of its worklet

function sendAudio(slot, d) {
  if (!ws || ws.readyState !== 1) return;
  // the host fell behind: drop the block (the worklet plays it unprocessed) rather than queue up
  if (ws.bufferedAmount > 1 << 20) return;
  const n = d.l.length;
  const buf = new ArrayBuffer(16 + n * 8);
  const dv = new DataView(buf);
  dv.setUint32(0, slot, true);
  dv.setUint32(4, n, true);
  dv.setFloat64(8, d.pos, true);
  new Float32Array(buf, 16, n).set(d.l);
  new Float32Array(buf, 16 + n * 4, n).set(d.r);
  ws.send(buf);
}

function onAudio(buf) {
  if (buf.byteLength < 16) return;
  const dv = new DataView(buf);
  const slot = dv.getUint32(0, true);
  const n = dv.getUint32(4, true);
  const pos = dv.getFloat64(8, true);
  const port = ports.get(slot);
  if (!port || buf.byteLength < 16 + n * 8) return;
  const l = new Float32Array(buf.slice(16, 16 + n * 4));
  const r = new Float32Array(buf.slice(16 + n * 4, 16 + n * 8));
  port.postMessage({ pos, l, r }, [l.buffer, r.buffer]);
}

self.onmessage = (e) => {
  const d = e.data;
  if (d.cmd === 'connect') {
    if (ws) ws.close();
    ws = new WebSocket(d.url);
    ws.binaryType = 'arraybuffer';
    const me = ws;
    ws.onopen = () => self.postMessage({ type: 'open' });
    ws.onmessage = (m) => {
      if (typeof m.data === 'string') self.postMessage({ type: 'msg', text: m.data });
      else onAudio(m.data);
    };
    ws.onclose = () => {
      if (ws === me) {
        ws = null;
        self.postMessage({ type: 'closed' });
      }
    };
  } else if (d.cmd === 'send') {
    if (ws && ws.readyState === 1) ws.send(d.text);
  } else if (d.cmd === 'port') {
    ports.set(d.slot, d.port);
    d.port.onmessage = (m) => sendAudio(d.slot, m.data);
  } else if (d.cmd === 'unport') {
    const p = ports.get(d.slot);
    if (p) p.close();
    ports.delete(d.slot);
  }
};
