//! VST3 plug-in host: the same binary started as `modmelo --vst-host <token>`.
//!
//! ModMelo plays in its web view; a VST3 plug-in is native code, and one that crashes must
//! not take the player with it. So plug-ins run in this separate process. The page talks to
//! it over a WebSocket on 127.0.0.1 (the port is printed on stdout, the token is the path):
//!
//!   text (JSON)  requests with a `req` number, answered with the same `req`:
//!                hello {sampleRate} · scan · load {slot, path, state?} · unload {slot}
//!                param {slot, id, v} · state {slot} · editor {slot, open}
//!                and events from the host: param {slot, id, v, text} (an edit in the
//!                plug-in's window) · params {slot, params} · editor {slot, open:false}
//!   binary       audio: u32 slot, u32 frames, f64 position, then frames × f32 left and
//!                frames × f32 right (little endian). The answer is the same block, processed.
//!
//! The process ends when ModMelo does (its stdin closes).

mod com;
mod plugin;
mod ui;

use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::rc::Rc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tungstenite::{Message, WebSocket};
use vst3::Steinberg::*;
use vst3::{ComPtr, ComRef, ComWrapper};

use com::{EventSink, Frame, HostEvent};
use plugin::Instance;

type Shared = Arc<Mutex<Instance>>;

fn instances() -> &'static Mutex<HashMap<u32, Shared>> {
    static I: OnceLock<Mutex<HashMap<u32, Shared>>> = OnceLock::new();
    I.get_or_init(|| Mutex::new(HashMap::new()))
}

fn instance(slot: u32) -> Option<Shared> {
    instances().lock().unwrap().get(&slot).cloned()
}

/// Messages for the page, sent by the connection's thread
fn outbox() -> &'static Mutex<Vec<String>> {
    static O: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
    O.get_or_init(|| Mutex::new(Vec::new()))
}

fn send(v: Value) {
    outbox().lock().unwrap().push(v.to_string());
}

fn sample_rate() -> &'static Mutex<f64> {
    static S: OnceLock<Mutex<f64>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(48000.0))
}

// ---------------------------------------------------------------------------
// Base64 (plug-in state in the page's settings)
// ---------------------------------------------------------------------------
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn b64_encode(data: &[u8]) -> String {
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(B64[(n >> 18) as usize & 63] as char);
        s.push(B64[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    s
}

fn b64_decode(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let mut buf = 0u32;
    let mut bits = 0;
    for ch in s.bytes() {
        let v = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => continue,
        } as u32;
        buf = buf << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Editors (main thread only)
// ---------------------------------------------------------------------------
struct Editor {
    window: Rc<ui::Window>,
    /// Where the page last heard it was
    told: std::cell::Cell<(f64, f64)>,
    view: ComPtr<IPlugView>,
    _frame: ComWrapper<Frame>,
}

thread_local! {
    static EDITORS: RefCell<HashMap<u32, Editor>> = RefCell::new(HashMap::new());
}

/// Opens the plug-in's own window, its top left corner at `at` (screen coordinates, y down)
fn open_editor(slot: u32, at: Option<(f64, f64)>) -> Result<(), String> {
    if !ui::EDITOR_SUPPORTED {
        return Err("no plug-in windows on this system".into());
    }
    if let Some(shown) = EDITORS.with(|e| e.borrow().get(&slot).map(|ed| ed.window.clone())) {
        shown.show();
        return Ok(());
    }
    let inst = instance(slot).ok_or("no such plug-in")?;
    let (view, title) = {
        let g = inst.lock().unwrap();
        (g.create_view().ok_or("the plug-in has no window")?, g.name.clone())
    };
    unsafe {
        if view.isPlatformTypeSupported(ui::PLATFORM.as_ptr() as *const _) != kResultOk {
            return Err("the plug-in's window does not work on this system".into());
        }
        let mut r = ViewRect { left: 0, top: 0, right: 400, bottom: 300 };
        view.getSize(&mut r);
        let window = Rc::new(ui::Window::new(&title, r.right - r.left, r.bottom - r.top).ok_or("no window")?);
        window.set_floating();
        if let Some((x, y)) = at {
            window.set_top_left(x, y);
        }
        let w2 = window.clone();
        let frame = ComWrapper::new(Frame {
            resize: Box::new(move |v, w, h| {
                w2.resize(w, h);
                if let Some(v) = ComRef::from_raw(v) {
                    let mut r = ViewRect { left: 0, top: 0, right: w, bottom: h };
                    v.onSize(&mut r);
                }
                true
            }),
        });
        view.setFrame(frame.as_com_ref::<IPlugFrame>().map(|f| f.as_ptr()).unwrap_or(std::ptr::null_mut()));
        if let Some(cs) = view.cast::<IPlugViewContentScaleSupport>() {
            cs.setContentScaleFactor(window.scale() as f32);
        }
        if view.attached(window.handle(), ui::PLATFORM.as_ptr() as *const _) != kResultOk {
            window.close();
            return Err("the plug-in's window could not open".into());
        }
        window.show();
        let told = std::cell::Cell::new(window.top_left());
        EDITORS.with(|e| e.borrow_mut().insert(slot, Editor { window, told, view, _frame: frame }));
    }
    Ok(())
}

/// Closes the plug-in's window; where it was (to open it there next time)
fn close_editor(slot: u32, notify: bool) -> Option<(f64, f64)> {
    let ed = EDITORS.with(|e| e.borrow_mut().remove(&slot))?;
    let at = ed.window.top_left();
    unsafe {
        ed.view.removed();
        ed.view.setFrame(std::ptr::null_mut());
    }
    ed.window.close();
    if notify {
        send(json!({ "op": "editor", "slot": slot, "open": false, "x": at.0, "y": at.1 }));
    }
    Some(at)
}

/// Windows the user closed: detach their plug-in views. Windows moved: tell the page.
fn check_editors() {
    EDITORS.with(|e| {
        for (slot, ed) in e.borrow().iter() {
            let at = ed.window.top_left();
            let was = ed.told.get();
            if ed.window.is_open() && ((at.0 - was.0).abs() > 0.5 || (at.1 - was.1).abs() > 0.5) {
                ed.told.set(at);
                send(json!({ "op": "editorPos", "slot": slot, "x": at.0, "y": at.1 }));
            }
        }
    });
    let closed: Vec<u32> = EDITORS.with(|e| e.borrow().iter().filter(|(_, ed)| !ed.window.is_open()).map(|(s, _)| *s).collect());
    for s in closed {
        close_editor(s, true);
    }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------
fn params_json(inst: &Instance) -> Value {
    Value::Array(
        inst.params()
            .into_iter()
            .map(|(p, v, text)| json!({ "id": p.id, "name": p.name, "units": p.units, "steps": p.steps, "def": p.def, "flags": p.flags, "v": v, "text": text }))
            .collect(),
    )
}

fn event_sink() -> EventSink {
    Arc::new(|ev| match ev {
        // Called by the plug-in on the main thread, maybe while it is busy: answer later
        HostEvent::Param { slot, id, value } => ui::post(Box::new(move || {
            let text = instance(slot).map(|i| i.lock().unwrap().param_text(id, value)).unwrap_or_default();
            send(json!({ "op": "param", "slot": slot, "id": id, "v": value, "text": text }));
        })),
        HostEvent::Restart { slot, .. } => ui::post(Box::new(move || {
            if let Some(i) = instance(slot) {
                let p = params_json(&i.lock().unwrap());
                send(json!({ "op": "params", "slot": slot, "params": p }));
            }
        })),
    })
}

fn load(slot: u32, path: String, state: Option<(Vec<u8>, Vec<u8>)>) -> Result<Value, String> {
    let sr = *sample_rate().lock().unwrap();
    let path2 = path.clone();
    ui::on_main(move || {
        close_editor(slot, false);
        if let Some(old) = instances().lock().unwrap().remove(&slot) {
            if let Ok(m) = Arc::try_unwrap(old) {
                m.into_inner().unwrap().terminate();
            }
        }
        let inst = Instance::create(std::path::Path::new(&path2), slot, event_sink(), sr)?;
        if let Some((c, e)) = state {
            inst.set_state(c, e);
        }
        let info = json!({
            "name": inst.name,
            "vendor": inst.vendor,
            "params": params_json(&inst),
            "editor": ui::EDITOR_SUPPORTED && inst.ctrl.is_some(),
        });
        instances().lock().unwrap().insert(slot, Arc::new(Mutex::new(inst)));
        Ok(info)
    })
    .map(|mut v| {
        v["path"] = Value::String(path);
        v
    })
}

fn unload(slot: u32) {
    ui::on_main(move || {
        close_editor(slot, false);
        if let Some(old) = instances().lock().unwrap().remove(&slot) {
            // the connection's thread may still hold it for one block
            let m = match Arc::try_unwrap(old) {
                Ok(m) => Some(m),
                Err(a) => {
                    std::thread::sleep(Duration::from_millis(30));
                    Arc::try_unwrap(a).ok()
                }
            };
            if let Some(m) = m {
                m.into_inner().unwrap().terminate();
            }
        }
    });
}

fn handle_text(text: &str) {
    let Ok(msg) = serde_json::from_str::<Value>(text) else { return };
    let op = msg["op"].as_str().unwrap_or("").to_string();
    let req = msg["req"].clone();
    let slot = msg["slot"].as_u64().unwrap_or(0) as u32;
    let reply = |mut v: Value| {
        v["req"] = req.clone();
        v["op"] = Value::String(op.clone());
        send(v);
    };
    match op.as_str() {
        "hello" => {
            if let Some(sr) = msg["sampleRate"].as_f64() {
                *sample_rate().lock().unwrap() = sr;
                for (_, i) in instances().lock().unwrap().iter() {
                    let _ = i.lock().unwrap().set_sample_rate(sr);
                }
            }
            reply(json!({ "editor": ui::EDITOR_SUPPORTED, "os": std::env::consts::OS }));
        }
        "scan" => {
            let list: Vec<Value> = plugin::scan().into_iter().map(|(p, n)| json!({ "path": p, "name": n })).collect();
            reply(json!({ "list": list }));
        }
        "load" => {
            let path = msg["path"].as_str().unwrap_or("").to_string();
            let state = msg["state"].as_object().map(|s| {
                (b64_decode(s.get("c").and_then(|x| x.as_str()).unwrap_or("")), b64_decode(s.get("e").and_then(|x| x.as_str()).unwrap_or("")))
            });
            match load(slot, path, state) {
                Ok(mut v) => {
                    v["slot"] = json!(slot);
                    reply(v);
                }
                Err(e) => reply(json!({ "slot": slot, "error": e })),
            }
        }
        "unload" => {
            unload(slot);
            reply(json!({ "slot": slot }));
        }
        "param" => {
            let id = msg["id"].as_u64().unwrap_or(0) as u32;
            let v = msg["v"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0);
            let text = ui::on_main(move || {
                instance(slot).map(|i| {
                    let g = i.lock().unwrap();
                    g.set_param(id, v);
                    g.param_text(id, v)
                })
            });
            reply(json!({ "slot": slot, "id": id, "v": v, "text": text.unwrap_or_default() }));
        }
        "state" => {
            let st = ui::on_main(move || instance(slot).map(|i| i.lock().unwrap().get_state()));
            match st {
                Some((c, e)) => reply(json!({ "slot": slot, "c": b64_encode(&c), "e": b64_encode(&e) })),
                None => reply(json!({ "slot": slot, "error": "no such plug-in" })),
            }
        }
        "editor" => {
            let open = msg["open"].as_bool().unwrap_or(true);
            let at = msg["x"].as_f64().zip(msg["y"].as_f64());
            let r = ui::on_main(move || {
                if open {
                    open_editor(slot, at).map(|_| None)
                } else {
                    Ok(close_editor(slot, false))
                }
            });
            match r {
                Ok(Some((x, y))) => reply(json!({ "slot": slot, "open": false, "x": x, "y": y })),
                Ok(None) => reply(json!({ "slot": slot, "open": open })),
                Err(e) => reply(json!({ "slot": slot, "open": false, "error": e })),
            }
        }
        _ => reply(json!({ "error": "unknown request" })),
    }
}

/// One block of audio through a plug-in; None when the slot has no plug-in
fn handle_audio(data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 16 {
        return None;
    }
    let slot = u32::from_le_bytes(data[0..4].try_into().ok()?);
    let n = u32::from_le_bytes(data[4..8].try_into().ok()?) as usize;
    if data.len() < 16 + n * 8 || n > 16384 {
        return None;
    }
    let inst = instance(slot)?;
    let mut l: Vec<f32> = data[16..16 + n * 4].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    let mut r: Vec<f32> = data[16 + n * 4..16 + n * 8].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    {
        let mut g = inst.lock().ok()?;
        let mut off = 0;
        while off < n {
            let end = (off + plugin::MAX_BLOCK).min(n);
            g.process(&mut l[off..end], &mut r[off..end]);
            off = end;
        }
    }
    let mut out = Vec::with_capacity(16 + n * 8);
    out.extend_from_slice(&data[..16]);
    for x in l.iter().chain(r.iter()) {
        // a plug-in that goes wild must not deafen anyone
        let x = if x.is_finite() { x.clamp(-4.0, 4.0) } else { 0.0 };
        out.extend_from_slice(&x.to_le_bytes());
    }
    Some(out)
}

fn serve(mut ws: WebSocket<TcpStream>) {
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => handle_text(t.as_str()),
            Ok(Message::Binary(b)) => {
                if let Some(out) = handle_audio(&b) {
                    if ws.send(Message::Binary(out.into())).is_err() {
                        break;
                    }
                }
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
        let pending: Vec<String> = std::mem::take(&mut *outbox().lock().unwrap());
        for m in pending {
            if ws.send(Message::Text(m.into())).is_err() {
                return;
            }
        }
    }
    // The page went away (reload, or the player closed): close the plug-ins too
    let slots: Vec<u32> = instances().lock().unwrap().keys().copied().collect();
    for s in slots {
        unload(s);
    }
    outbox().lock().unwrap().clear();
}

pub fn run(token: String) -> ! {
    let listener = match TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => std::process::exit(2),
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    {
        let mut so = std::io::stdout();
        let _ = writeln!(so, "MODMELO_VST_PORT {port}");
        let _ = so.flush();
    }
    // ModMelo closed (or crashed): its end of stdin closes
    std::thread::spawn(|| {
        let mut sink = [0u8; 64];
        let mut stdin = std::io::stdin().lock();
        while matches!(stdin.read(&mut sink), Ok(n) if n > 0) {}
        std::process::exit(0);
    });
    // Editors the user closed are noticed here
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_millis(300));
        ui::post(Box::new(check_editors));
    });
    let path = format!("/{token}");
    ui::run(move || {
        for stream in listener.incoming().flatten() {
            let _ = stream.set_nodelay(true);
            let p = path.clone();
            let ws = tungstenite::accept_hdr(stream, move |req: &tungstenite::handshake::server::Request, resp| {
                if req.uri().path() == p {
                    Ok(resp)
                } else {
                    let mut e = tungstenite::handshake::server::ErrorResponse::new(None);
                    *e.status_mut() = tungstenite::http::StatusCode::FORBIDDEN;
                    Err(e)
                }
            });
            if let Ok(ws) = ws {
                let _ = ws.get_ref().set_read_timeout(Some(Duration::from_millis(3)));
                serve(ws);
            }
        }
    })
}

/// `modmelo --vst-host <token>`: run as the plug-in host instead of the player
pub fn from_args() {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() == Some("--vst-host") {
        run(args.next().unwrap_or_default());
    }
}

// ---------------------------------------------------------------------------
// In the player: start the host once and tell the page where it listens
// ---------------------------------------------------------------------------
struct Child(std::process::Child, u16, String);

fn child() -> &'static Mutex<Option<Child>> {
    static C: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(None))
}

#[tauri::command]
pub fn vst_host() -> Result<Value, String> {
    if crate::sandbox::sandboxed() {
        return Err("not in the App Store version".into());
    }
    let mut g = child().lock().unwrap();
    if let Some(c) = g.as_mut() {
        if matches!(c.0.try_wait(), Ok(None)) {
            return Ok(json!({ "port": c.1, "token": c.2 }));
        }
    }
    let token = {
        let mut b = [0u8; 16];
        let _ = getrandom::getrandom(&mut b);
        b.iter().map(|x| format!("{x:02x}")).collect::<String>()
    };
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut c = std::process::Command::new(exe)
        .arg("--vst-host")
        .arg(&token)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::inherit())
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = c.stdout.take().ok_or("no stdout")?;
    let mut line = String::new();
    std::io::BufReader::new(out).read_line(&mut line).map_err(|e| e.to_string())?;
    let port: u16 = line.trim().strip_prefix("MODMELO_VST_PORT ").and_then(|p| p.parse().ok()).ok_or("the plug-in host did not start")?;
    *g = Some(Child(c, port, token.clone()));
    Ok(json!({ "port": port, "token": token }))
}

/// Ends the host (the output plugin that uses it went off)
#[tauri::command]
pub fn vst_stop() {
    if let Some(mut c) = child().lock().unwrap().take() {
        let _ = c.0.kill();
        let _ = c.0.wait();
    }
}

/// macOS: a .vst3 bundle may look like a file or like a folder in the open panel, depending
/// on what the system knows about the type; this panel takes either
#[tauri::command]
pub async fn vst_pick(app: tauri::AppHandle, title: String) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = app.run_on_main_thread(move || {
            use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
            use objc2_foundation::NSString;
            let Some(mtm) = objc2::MainThreadMarker::new() else {
                let _ = tx.send(None);
                return;
            };
            let panel = NSOpenPanel::openPanel(mtm);
            panel.setCanChooseFiles(true);
            panel.setCanChooseDirectories(true);
            panel.setAllowsMultipleSelection(false);
            panel.setTreatsFilePackagesAsDirectories(false);
            panel.setMessage(Some(&NSString::from_str(&title)));
            let mut dir = std::path::PathBuf::from("/Library/Audio/Plug-Ins/VST3");
            if !dir.is_dir() {
                dir = std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default();
            }
            panel.setDirectoryURL(Some(&objc2_foundation::NSURL::fileURLWithPath(&NSString::from_str(&dir.to_string_lossy()))));
            let r = if panel.runModal() == NSModalResponseOK { panel.URL().and_then(|u| u.path()).map(|p| p.to_string()) } else { None };
            let _ = tx.send(r);
        });
        tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.ok().flatten()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, title);
        None
    }
}
