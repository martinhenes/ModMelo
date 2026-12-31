'use strict';
/*
  The hidden part of the VST3 output plugin (plugins/vst3): the way to the native plug-in host,
  which an external plugin, JavaScript in a sandboxed page, cannot be. Nothing here starts by
  itself or shows anything: extOutput (extplugins.js) uses it for an output plugin that is on
  and has the permission "vst" (host.output); without one the host process never runs.

  The VST3 plug-ins are units of the chain of the built-in effects (effects.js). They run in a host process of their own (src-tauri/src/vsthost, the same binary started as
  `modmelo --vst-host`), started the first time a plug-in is needed: a plug-in that crashes
  takes only that process with it, and the music goes on unprocessed. vst.worker.js keeps the
  WebSocket to it; each plug-in in the chain is an 'mm-vst' AudioWorkletNode (fx.worklet.js)
  with a port to that worker, and adds a fixed delay (LATENCY_S) for the round trip.

  Settings (synced): fx.vst = [{ key, path, name, vendor }]; on / order as for the built-in
  ones (fx.on, fx.order, as "vst:<key>"). The plug-in's own state (its preset) stays on this
  device, in IndexedDB.

  Only in the desktop app outside the Mac App Store: api.vst.
*/

const VST = (() => {
  const available = !!(window.api && api.vst);
  const LATENCY_S = 0.064;
  let worker = null;
  let connecting = null;
  let reqN = 0;
  const waits = new Map(); // req -> { resolve, timer }
  const slots = new Map(); // key -> { slot, status, error, info, node, editor, link }
  let nextSlot = 1;
  let stopping = null; // stop() at work: a new start waits for it
  let onChange = () => {};
  let onParam = () => {};
  let onEditor = () => {};

  const slotOf = (key) => {
    let s = slots.get(key);
    if (!s) {
      s = { slot: nextSlot++, status: 'idle', error: '', info: null, node: null, editor: false };
      slots.set(key, s);
    }
    return s;
  };

  // ---------------------------------------------------------------------------
  // The host
  // ---------------------------------------------------------------------------
  function connect() {
    if (!available) return Promise.reject(new Error('VST3 not available'));
    connecting ||= (async () => {
      if (stopping) await stopping;
      const { port, token } = await api.vst.host();
      if (!worker) {
        worker = new Worker('vst.worker.js');
        worker.onmessage = (e) => onWorker(e.data);
      }
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the plug-in host does not answer')), 8000);
        opened = () => {
          clearTimeout(t);
          resolve();
        };
        worker.postMessage({ cmd: 'connect', url: `ws://127.0.0.1:${port}/${token}` });
      });
      vizEnsure();
      await ask('hello', { sampleRate: viz.ctx.sampleRate });
      // worklets made before (a reconnect): give them their way to the host again
      for (const s of slots.values()) if (s.node) link(s);
    })().catch((err) => {
      connecting = null;
      throw err;
    });
    return connecting;
  }

  let opened = () => {};

  function onWorker(d) {
    if (d.type === 'open') opened();
    else if (d.type === 'msg') onMessage(JSON.parse(d.text));
    else if (d.type === 'closed') onClosed();
  }

  function onMessage(m) {
    if (m.req != null && waits.has(m.req)) {
      const w = waits.get(m.req);
      waits.delete(m.req);
      clearTimeout(w.timer);
      w.resolve(m);
      return;
    }
    const key = keyOfSlot(m.slot);
    const s = key && slots.get(key);
    if (!s) return;
    if (m.op === 'param' && s.info) {
      // an edit in the plug-in's own window
      const p = s.info.params.find((x) => x.id === m.id);
      if (p) {
        p.v = m.v;
        p.text = m.text;
      }
      onParam(key, m.id);
      saveSoon(key);
    } else if (m.op === 'params' && s.info) {
      s.info.params = m.params;
      onChange(key);
    } else if (m.op === 'editor') {
      // the user closed the plug-in's window
      s.editor = false;
      onEditor(key, { open: false, x: m.x, y: m.y });
      onChange(key);
      saveSoon(key);
    } else if (m.op === 'editorPos') {
      onEditor(key, { open: true, x: m.x, y: m.y });
    }
  }

  // The host process ended (a plug-in crashed it): the music goes on without the plug-ins
  function onClosed() {
    connecting = null;
    for (const [, w] of waits) {
      clearTimeout(w.timer);
      w.resolve({ error: 'closed' });
    }
    waits.clear();
    for (const [key, s] of slots) {
      if (s.status === 'ready' || s.status === 'loading') {
        s.status = 'crashed';
        s.editor = false;
        onChange(key);
      }
    }
  }

  const keyOfSlot = (slot) => {
    for (const [k, s] of slots) if (s.slot === slot) return k;
    return null;
  };

  function ask(op, o = {}, timeout = 20000) {
    return new Promise((resolve) => {
      const req = ++reqN;
      const timer = setTimeout(() => {
        waits.delete(req);
        resolve({ error: 'timeout' });
      }, timeout);
      waits.set(req, { resolve, timer });
      worker.postMessage({ cmd: 'send', text: JSON.stringify({ ...o, op, req }) });
    });
  }

  // ---------------------------------------------------------------------------
  // Plug-in state (this device only)
  // ---------------------------------------------------------------------------
  const idb = () =>
    new Promise((resolve, reject) => {
      const r = indexedDB.open('modmelo-vst', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('state');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  async function stateDo(mode, fn) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('state', mode);
      const req = fn(tx.objectStore('state'));
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
    });
  }

  const saveTimers = new Map();
  function saveSoon(key) {
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(() => saveState(key), 1200));
  }

  async function saveState(key) {
    const s = slots.get(key);
    if (!s || s.status !== 'ready') return;
    const r = await ask('state', { slot: s.slot });
    if (r.error) return;
    await stateDo('readwrite', (st) => st.put({ c: r.c, e: r.e }, key)).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Plug-ins
  // ---------------------------------------------------------------------------
  async function load(entry) {
    const s = slotOf(entry.key);
    if (s.status === 'loading') return s;
    s.status = 'loading';
    s.error = '';
    onChange(entry.key);
    try {
      await connect();
      const state = await stateDo('readonly', (st) => st.get(entry.key)).catch(() => null);
      const r = await ask('load', { slot: s.slot, path: entry.path, state: state || undefined }, 60000);
      if (r.error) throw new Error(r.error);
      s.info = { name: r.name, vendor: r.vendor, params: r.params || [], editor: !!r.editor };
      s.status = 'ready';
    } catch (err) {
      s.status = s.status === 'crashed' ? 'crashed' : 'error';
      s.error = String((err && err.message) || err);
    }
    onChange(entry.key);
    return s;
  }

  async function unload(key) {
    const s = slots.get(key);
    if (!s) return;
    clearTimeout(saveTimers.get(key));
    if (s.status === 'ready') {
      await saveState(key);
      await ask('unload', { slot: s.slot });
    }
    if (worker) worker.postMessage({ cmd: 'unport', slot: s.slot });
    if (s.node) {
      s.node.disconnect();
      s.node.port.postMessage({ stop: true });
    }
    slots.delete(key);
  }

  // The output plugin went off: every plug-in saved and unloaded, and the host process ends
  function stop() {
    if (!worker && !connecting) return stopping || Promise.resolve();
    stopping ||= (async () => {
      if (connecting) await connecting.catch(() => {});
      for (const key of [...slots.keys()]) await unload(key);
      if (worker) worker.terminate();
      worker = null;
      connecting = null;
      await api.vst.stop();
    })()
      .catch(() => {})
      .finally(() => {
        stopping = null;
      });
    return stopping;
  }

  function link(s) {
    if (!worker || !s.node) return;
    const ch = new MessageChannel();
    s.node.port.postMessage({ link: ch.port1 }, [ch.port1]);
    worker.postMessage({ cmd: 'port', slot: s.slot, port: ch.port2 }, [ch.port2]);
  }

  // The AudioWorkletNode of a plug-in (fx.worklet.js must be loaded)
  function node(key, ctx) {
    const s = slotOf(key);
    if (!s.node) {
      s.node = new AudioWorkletNode(ctx, 'mm-vst', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: { latency: Math.round(ctx.sampleRate * LATENCY_S) }
      });
      link(s);
    }
    return s.node;
  }

  async function setParam(key, id, v) {
    const s = slots.get(key);
    if (!s || s.status !== 'ready') return;
    const p = s.info.params.find((x) => x.id === id);
    if (p) p.v = v;
    const r = await ask('param', { slot: s.slot, id, v });
    if (!r.error && p) {
      p.text = r.text;
      onParam(key, id);
    }
    saveSoon(key);
  }

  // Opens (at `at`: { x, y } on the screen) or closes the plug-in's own window
  async function editor(key, open = true, at = null) {
    const s = slots.get(key);
    if (!s || s.status !== 'ready') return null;
    const r = await ask('editor', { slot: s.slot, open, ...(open && at ? { x: at.x, y: at.y } : {}) });
    s.editor = !r.error && open;
    if (!r.error) onEditor(key, { open, x: r.x, y: r.y });
    onChange(key);
    if (!open) saveSoon(key);
    return r.error || null;
  }

  async function scan() {
    await connect();
    const r = await ask('scan');
    return r.list || [];
  }

  return {
    available,
    latencyMs: Math.round(LATENCY_S * 1000),
    get: (key) => slots.get(key) || null,
    ready: (key) => (slots.get(key) || {}).status === 'ready',
    load,
    unload,
    node,
    setParam,
    editor,
    scan,
    stop,
    pick: (title) => (available ? api.vst.pick(title) : Promise.resolve(null)),
    anchor: () => (available && api.vst.anchor ? api.vst.anchor().catch(() => null) : Promise.resolve(null)),
    // effects.js: a slot changed (status, parameters, editor) · one parameter changed
    listen(change, param, editorState) {
      onChange = change;
      onParam = param;
      onEditor = editorState;
    }
  };
})();
