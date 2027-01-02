// ModMelo desktop shell (Tauri). The UI is the same web app as before; this file only does
// what a webview cannot do on its own:
//   * a loopback HTTP server: local files with byte ranges (seeking) and CD-DA .bin images
//     as WAV, and internet radio streams; both with CORS headers so the analyzer may read them
//   * fast file helpers (folder scan, file heads) for the playlist
// Everything else (radio and archive providers, tags, state) runs in the web layer,
// see src/tauri/tauri-api.js.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod datadir;
mod sandbox;
mod update;
mod vsthost;

use percent_encoding::percent_decode_str;
use std::cmp::Ordering;
use std::fs;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::Manager;

const USER_AGENT: &str = concat!("ModMelo/", env!("CARGO_PKG_VERSION"));
const MAX_SCAN_FILES: usize = 20_000;

// ---------------------------------------------------------------------------
// Local files over the loopback server (see below): byte ranges for seeking, CD-DA .bin
// images as WAV. WebKit does not allow CORS reads from custom URL schemes, so local media
// goes over http://127.0.0.1 like the radio streams; that keeps the analyzer working.
// ---------------------------------------------------------------------------
fn mime_for(ext: &str) -> &'static str {
    match ext {
        "mp3" => "audio/mpeg",
        "m4a" | "mp4" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "webm" | "weba" => "audio/webm",
        _ => "application/octet-stream",
    }
}

// A raw CD-DA image (44.1 kHz, 16-bit, stereo, little endian) is played as a WAV file
fn wav_header(data: u64) -> [u8; 44] {
    let mut h = [0u8; 44];
    let d = data.min(u32::MAX as u64) as u32;
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&d.saturating_add(36).to_le_bytes());
    h[8..16].copy_from_slice(b"WAVEfmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&2u16.to_le_bytes());
    h[24..28].copy_from_slice(&44100u32.to_le_bytes());
    h[28..32].copy_from_slice(&(44100u32 * 4).to_le_bytes());
    h[32..34].copy_from_slice(&4u16.to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&d.to_le_bytes());
    h
}

enum Range {
    None,
    Bytes(u64, Option<u64>),
    Suffix(u64),
}

fn parse_range(v: Option<&str>) -> Range {
    let Some(v) = v.and_then(|v| v.trim().strip_prefix("bytes=")) else { return Range::None };
    let first = v.split(',').next().unwrap_or("");
    let (a, b) = first.split_once('-').unwrap_or((first, ""));
    match (a.trim().parse::<u64>().ok(), b.trim().parse::<u64>().ok()) {
        (Some(s), e) => Range::Bytes(s, e),
        (None, Some(n)) => Range::Suffix(n),
        _ => Range::None,
    }
}

fn query_param<'a>(query: &'a str, name: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        (k == name).then(|| percent_decode_str(&v.replace('+', " ")).decode_utf8_lossy().into_owned())
    })
}

fn serve_file(s: &mut TcpStream, query: &str, range: Option<&str>, head_only: bool) -> io::Result<()> {
    let path = PathBuf::from(query_param(query, "path").unwrap_or_default());
    let cdda = query_param(query, "cdda").as_deref() == Some("1");
    let meta = match fs::metadata(&path) {
        Ok(m) if path.is_absolute() && m.is_file() => m,
        _ => {
            write!(s, "HTTP/1.1 404 Not Found\r\n{CORS}Content-Length: 0\r\nConnection: close\r\n\r\n")?;
            return Ok(());
        }
    };
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let head: u64 = if cdda { 44 } else { 0 };
    let size = meta.len() + head;
    let (start, end, partial) = match parse_range(range) {
        _ if size == 0 => (0, 0, false),
        Range::Bytes(a, _) if a >= size => {
            write!(s, "HTTP/1.1 416 Range Not Satisfiable\r\n{CORS}Content-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
            return Ok(());
        }
        Range::Bytes(a, b) => (a, b.unwrap_or(size - 1).min(size - 1).max(a), true),
        Range::Suffix(n) => (size.saturating_sub(n.max(1)), size - 1, true),
        Range::None => (0, size.saturating_sub(1), false),
    };
    let len = if size == 0 { 0 } else { end - start + 1 };
    let mut out = format!(
        "HTTP/1.1 {}\r\n{CORS}Content-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {len}\r\nConnection: close\r\n",
        if partial { "206 Partial Content" } else { "200 OK" },
        if cdda { "audio/wav" } else { mime_for(&ext) }
    );
    if partial {
        out.push_str(&format!("Content-Range: bytes {start}-{end}/{size}\r\n"));
    }
    out.push_str("\r\n");
    s.write_all(out.as_bytes())?;
    if head_only || len == 0 {
        return Ok(());
    }
    if start < head {
        let h = wav_header(meta.len());
        s.write_all(&h[start as usize..=(end.min(head - 1)) as usize])?;
    }
    if end >= head {
        let mut f = fs::File::open(&path)?;
        f.seek(SeekFrom::Start(start.max(head) - head))?;
        io::copy(&mut f.take(end + 1 - start.max(head)), s)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Loopback HTTP server on 127.0.0.1 (random port, secret token):
//   /f/<token>?path=<file>[&cdda=1]   local media
//   /p/<token>?url=<http(s) url>      internet streams, passed through with CORS headers
// ---------------------------------------------------------------------------
struct Local {
    port: u16,
    token: String,
}
static LOCAL: OnceLock<Option<Local>> = OnceLock::new();

fn local() -> Option<&'static Local> {
    LOCAL
        .get_or_init(|| {
            let listener = TcpListener::bind("127.0.0.1:0").ok()?;
            let port = listener.local_addr().ok()?.port();
            let mut raw = [0u8; 16];
            getrandom::getrandom(&mut raw).ok()?;
            let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
            let t = token.clone();
            thread::spawn(move || {
                for conn in listener.incoming().flatten() {
                    let t = t.clone();
                    thread::spawn(move || {
                        let _ = serve(conn, &t);
                    });
                }
            });
            Some(Local { port, token })
        })
        .as_ref()
}

fn read_head_lines(s: &mut TcpStream) -> io::Result<String> {
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while buf.len() < 16 * 1024 {
        if s.read(&mut byte)? == 0 {
            break;
        }
        buf.push(byte[0]);
        if buf.ends_with(b"\r\n\r\n") {
            break;
        }
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

const CORS: &str = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: *\r\n";

fn serve(mut s: TcpStream, token: &str) -> io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(15)))?;
    // Every chunk to the player at once: with Nagle's algorithm Windows held a small write
    // back until the webview acknowledged the one before (which it delays up to 200 ms), and
    // a radio that sends a burst on connect took ages to fill the player's buffer
    let _ = s.set_nodelay(true);
    let head = read_head_lines(&mut s)?;
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method == "OPTIONS" {
        write!(s, "HTTP/1.1 204 No Content\r\n{CORS}Access-Control-Allow-Methods: GET, HEAD\r\nAccess-Control-Max-Age: 86400\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    }
    let range = lines.find_map(|l| {
        let (k, v) = l.split_once(':')?;
        k.trim().eq_ignore_ascii_case("range").then(|| v.trim().to_string())
    });
    let (route, query) = target.split_once('?').unwrap_or((target, ""));
    if route == format!("/f/{token}") {
        return serve_file(&mut s, query, range.as_deref(), method == "HEAD");
    }
    if route == format!("/p/{token}") {
        return proxy_stream(&mut s, query, range.as_deref());
    }
    if route == format!("/t/{token}") {
        return serve_tap(&mut s, query);
    }
    if route == format!("/oauth/{token}") {
        return oauth_callback(&mut s, query);
    }
    write!(s, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
}

// ---------------------------------------------------------------------------
// Connecting to a server with several addresses (IPv6 and IPv4): ureq tries them one after
// the other and waits half its connect timeout on each. Where IPv6 is there but goes nowhere
// (many home networks) every connection of a stream waited 5 s before IPv4, and a radio
// stream that redirects once or twice took 10-20 s to start. Here all the addresses are tried
// at once and the one that answers first goes first (as browsers do, "Happy Eyeballs").
// ---------------------------------------------------------------------------
struct FastestFirst;

impl ureq::Resolver for FastestFirst {
    fn resolve(&self, netloc: &str) -> io::Result<Vec<SocketAddr>> {
        let mut addrs: Vec<SocketAddr> = netloc.to_socket_addrs()?.collect();
        if addrs.len() < 2 {
            return Ok(addrs);
        }
        Ok(match race_connect(&addrs, Duration::from_secs(5)) {
            Some(first) => {
                addrs.retain(|a| *a != first);
                addrs.insert(0, first);
                addrs
            }
            None => addrs,
        })
    }
}

// The address that accepts a TCP connection first (the trial connections are closed)
fn race_connect(addrs: &[SocketAddr], wait: Duration) -> Option<SocketAddr> {
    let (tx, rx) = std::sync::mpsc::channel();
    for a in addrs.iter().copied() {
        let tx = tx.clone();
        thread::spawn(move || {
            if TcpStream::connect_timeout(&a, wait).is_ok() {
                let _ = tx.send(a);
            }
        });
    }
    drop(tx);
    rx.recv_timeout(wait).ok()
}

fn http_agent(connect_secs: u64, read_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .resolver(FastestFirst)
        .timeout_connect(Duration::from_secs(connect_secs))
        .timeout_read(Duration::from_secs(read_secs))
        .redirects(8)
        .build()
}

fn proxy_stream(s: &mut TcpStream, query: &str, range: Option<&str>) -> io::Result<()> {
    let url = query_param(query, "url").unwrap_or_default();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        write!(s, "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    }
    let agent = http_agent(10, 30);
    let mut req = agent.get(&url).set("User-Agent", USER_AGENT);
    if let Some(r) = range {
        req = req.set("Range", r);
    }
    let resp = match req.call() {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r,
        Err(_) => {
            write!(s, "HTTP/1.1 502 Bad Gateway\r\n{CORS}Content-Length: 0\r\nConnection: close\r\n\r\n")?;
            return Ok(());
        }
    };
    let mut out = format!("HTTP/1.1 {} {}\r\n{CORS}Cache-Control: no-cache\r\nConnection: close\r\n", resp.status(), resp.status_text());
    for name in ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"] {
        if let Some(v) = resp.header(name) {
            out.push_str(&format!("{name}: {v}\r\n"));
        }
    }
    out.push_str("\r\n");
    s.write_all(out.as_bytes())?;
    // A tap copies the bytes for the analyzer (WebKit cannot analyse a live stream element);
    // only a request from the start (not a range probe) feeds it
    let tap = query_param(query, "tap")
        .filter(|id| !id.is_empty() && range.map_or(true, |r| r.trim() == "bytes=0-"))
        .map(|id| tap_open(&id, resp.header("Content-Type").unwrap_or("")));
    let mut reader = resp.into_reader();
    let mut buf = [0u8; 16 * 1024];
    let result = loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break Ok(()),
            Ok(n) => n,
            Err(e) => break Err(e),
        };
        if let Err(e) = s.write_all(&buf[..n]) {
            break Err(e);
        }
        if let Some(t) = &tap {
            tap_push(t, &buf[..n]);
        }
    };
    if let Some(t) = &tap {
        tap_close(t);
    }
    result
}

// ---------------------------------------------------------------------------
// Stream taps: /t/<token>?id=… streams the same bytes the player received through
// /p/…&tap=<id>, from the first byte, so the analyzer can line them up with playback
// ---------------------------------------------------------------------------
const TAP_MAX_BACKLOG: usize = 8 * 1024 * 1024;

struct TapState {
    buf: Vec<u8>,
    content_type: String,
    closed: bool,
}
type Tap = Arc<(Mutex<TapState>, Condvar)>;
static TAPS: OnceLock<Mutex<HashMap<String, Tap>>> = OnceLock::new();
fn taps() -> &'static Mutex<HashMap<String, Tap>> {
    TAPS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn tap_open(id: &str, content_type: &str) -> Tap {
    let tap: Tap = Arc::new((Mutex::new(TapState { buf: Vec::new(), content_type: content_type.to_string(), closed: false }), Condvar::new()));
    // A newer request for the same id replaces the old one (whose reader then ends)
    if let Some(old) = taps().lock().unwrap().insert(id.to_string(), tap.clone()) {
        tap_close(&old);
    }
    tap
}

fn tap_push(tap: &Tap, data: &[u8]) {
    let (m, cv) = &**tap;
    let mut st = m.lock().unwrap();
    if st.closed {
        return;
    }
    if st.buf.len() + data.len() > TAP_MAX_BACKLOG {
        // Nobody is reading: give up instead of growing without end
        st.closed = true;
        st.buf.clear();
    } else {
        st.buf.extend_from_slice(data);
    }
    cv.notify_all();
}

fn tap_close(tap: &Tap) {
    let (m, cv) = &**tap;
    m.lock().unwrap().closed = true;
    cv.notify_all();
    taps().lock().unwrap().retain(|_, t| !Arc::ptr_eq(t, tap));
}

fn serve_tap(s: &mut TcpStream, query: &str) -> io::Result<()> {
    let id = query_param(query, "id").unwrap_or_default();
    // The player usually opens its request a moment after the analyzer asks
    let mut tap = None;
    for _ in 0..100 {
        if let Some(t) = taps().lock().unwrap().get(&id).cloned() {
            tap = Some(t);
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let Some(tap) = tap else {
        write!(s, "HTTP/1.1 404 Not Found\r\n{CORS}Content-Length: 0\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    };
    let ct = tap.0.lock().unwrap().content_type.clone();
    write!(s, "HTTP/1.1 200 OK\r\n{CORS}Cache-Control: no-cache\r\nContent-Type: {ct}\r\nConnection: close\r\n\r\n")?;
    s.set_write_timeout(Some(Duration::from_secs(10)))?;
    let (m, cv) = &*tap;
    loop {
        let chunk = {
            let mut st = m.lock().unwrap();
            while st.buf.is_empty() && !st.closed {
                st = cv.wait_timeout(st, Duration::from_secs(30)).unwrap().0;
            }
            if st.buf.is_empty() {
                return Ok(());
            }
            std::mem::take(&mut st.buf)
        };
        if s.write_all(&chunk).is_err() {
            // The analyzer went away: stop collecting for it
            tap_close(&tap);
            return Ok(());
        }
    }
}

// ---------------------------------------------------------------------------
// Google sign-in: the browser comes back to /oauth/<token>?code=…&state=…; the code
// waits here (by state) until the window asks for it with oauth_result
// ---------------------------------------------------------------------------
// Downloads into the archive cache (streamed to disk, off the page). A download can be
// cancelled by its id: the page cancels it when something else is played meanwhile.
static DOWNLOADS: OnceLock<Mutex<HashMap<String, Arc<std::sync::atomic::AtomicBool>>>> = OnceLock::new();
fn downloads() -> &'static Mutex<HashMap<String, Arc<std::sync::atomic::AtomicBool>>> {
    DOWNLOADS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Downloads `url` to `path` (through `path.part`); errors: "cancelled", "too-large",
/// "HTTP <status>" or the I/O error. Returns the size in bytes.
#[tauri::command]
async fn download_file(id: String, url: String, path: String, max: u64) -> Result<u64, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("not a web address".into());
    }
    let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
    downloads().lock().unwrap().insert(id.clone(), cancel.clone());
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<u64, String> {
        use std::sync::atomic::Ordering::Relaxed;
        let agent = http_agent(15, 60);
        let resp = match agent.get(&url).set("User-Agent", USER_AGENT).call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, _)) => return Err(format!("HTTP {code}")),
            Err(e) => return Err(e.to_string()),
        };
        if resp.header("Content-Length").and_then(|v| v.parse::<u64>().ok()).map_or(false, |n| n > max) {
            return Err("too-large".into());
        }
        // A web page instead of the file: the archive does not have it (Remix.Kwed.Org answers a
        // missing file with 200 and "Non-existant file"). Saved, it would stay in the cache as a
        // song that never plays.
        if resp.content_type().eq_ignore_ascii_case("text/html") {
            return Err("missing".into());
        }
        let part = format!("{path}.part");
        if let Some(dir) = Path::new(&path).parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut reader = resp.into_reader();
        let mut buf = vec![0u8; 64 * 1024];
        let mut total: u64 = 0;
        let fail = |msg: String| {
            let _ = fs::remove_file(&part);
            Err(msg)
        };
        loop {
            if cancel.load(Relaxed) {
                return fail("cancelled".into());
            }
            let n = match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) => return fail(e.to_string()),
            };
            total += n as u64;
            if total > max {
                return fail("too-large".into());
            }
            if let Err(e) = out.write_all(&buf[..n]) {
                return fail(e.to_string());
            }
        }
        drop(out);
        fs::rename(&part, &path).map_err(|e| e.to_string())?;
        Ok(total)
    })
    .await
    .map_err(|e| e.to_string())?;
    downloads().lock().unwrap().remove(&id);
    result
}

#[tauri::command]
fn cancel_download(id: String) {
    if let Some(flag) = downloads().lock().unwrap().get(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

static OAUTH: OnceLock<Mutex<HashMap<String, (String, String)>>> = OnceLock::new();
fn oauth_codes() -> &'static Mutex<HashMap<String, (String, String)>> {
    OAUTH.get_or_init(|| Mutex::new(HashMap::new()))
}

fn oauth_callback(s: &mut TcpStream, query: &str) -> io::Result<()> {
    let state = query_param(query, "state").unwrap_or_default();
    let code = query_param(query, "code").unwrap_or_default();
    let error = query_param(query, "error").unwrap_or_default();
    if !state.is_empty() {
        let mut codes = oauth_codes().lock().unwrap();
        if codes.len() > 16 {
            codes.clear();
        }
        codes.insert(state, (code.clone(), error.clone()));
    }
    let (title, text) = if !code.is_empty() {
        ("Signed in", "You are signed in to ModMelo. You can close this tab and return to the app.")
    } else {
        ("Sign-in cancelled", "ModMelo was not signed in. You can close this tab and try again in the app.")
    };
    let body = format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>ModMelo – {title}</title>\
         <style>body{{font:16px -apple-system,Segoe UI,sans-serif;background:#0f1115;color:#e6ece9;display:grid;place-items:center;height:100vh;margin:0}}\
         main{{text-align:center;max-width:420px}}h1{{font-size:22px}}</style></head>\
         <body><main><h1>{title}</h1><p>{text}</p></main></body></html>"
    );
    write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

// The code (or error) the browser brought back for this sign-in, once it has arrived
#[tauri::command]
fn oauth_result(state: String) -> Option<serde_json::Value> {
    oauth_codes()
        .lock()
        .unwrap()
        .remove(&state)
        .map(|(code, error)| serde_json::json!({ "code": code, "error": error }))
}

#[tauri::command]
fn local_server() -> Option<serde_json::Value> {
    local().map(|p| serde_json::json!({ "port": p.port, "token": p.token }))
}

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------
#[tauri::command]
fn read_head(path: String, len: u64) -> Result<tauri::ipc::Response, String> {
    let mut buf = Vec::new();
    fs::File::open(&path)
        .and_then(|f| f.take(len).read_to_end(&mut buf))
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(buf))
}

#[tauri::command]
fn read_file_bytes(path: String, max: Option<u64>) -> Result<tauri::ipc::Response, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if let Some(m) = max {
        if meta.len() > m {
            return Err("too-large".into());
        }
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
fn file_size(path: String) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

// "track2" before "track10", case-insensitive, like localeCompare(..., { numeric: true })
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
                let mut n1 = String::new();
                while let Some(c) = x.peek().copied().filter(|c| c.is_ascii_digit()) {
                    n1.push(c);
                    x.next();
                }
                let mut n2 = String::new();
                while let Some(d) = y.peek().copied().filter(|d| d.is_ascii_digit()) {
                    n2.push(d);
                    y.next();
                }
                let (t1, t2) = (n1.trim_start_matches('0'), n2.trim_start_matches('0'));
                let o = t1.len().cmp(&t2.len()).then_with(|| t1.cmp(t2));
                if o != Ordering::Equal {
                    return o;
                }
            }
            (Some(c), Some(d)) => {
                let o = c.to_lowercase().cmp(d.to_lowercase());
                if o != Ordering::Equal {
                    return o;
                }
                x.next();
                y.next();
            }
        }
    }
}

fn walk(p: &Path, depth: usize, exts: &[String], out: &mut Vec<String>) {
    if out.len() >= MAX_SCAN_FILES || depth > 25 {
        return;
    }
    let Ok(meta) = fs::metadata(p) else { return };
    if meta.is_dir() {
        let Ok(rd) = fs::read_dir(p) else { return };
        let mut names: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort_by(|a, b| natural_cmp(a, b));
        for n in names {
            if !n.starts_with('.') {
                walk(&p.join(&n), depth + 1, exts, out);
            }
        }
    } else if meta.is_file() {
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        // "xm." in `exts` stands for Amiga-style names that start with the format ("XM.song")
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
        let prefix = name.find('.').map(|i| &name[..=i]).unwrap_or("");
        if exts.iter().any(|e| *e == ext || (!prefix.is_empty() && *e == prefix)) {
            out.push(p.to_string_lossy().into_owned());
        }
    }
}

// All files with one of the given extensions in the given files and folders (recursive)
#[tauri::command]
async fn scan_files(paths: Vec<String>, exts: Vec<String>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let exts: Vec<String> = exts.into_iter().map(|e| e.trim_start_matches('.').to_ascii_lowercase()).collect();
        let mut out = Vec::new();
        for p in paths {
            walk(Path::new(&p), 0, &exts, &mut out);
        }
        out
    })
    .await
    .unwrap_or_default()
}

// Names of the files in a folder (for AdLib companion files)
#[tauri::command]
fn list_dir(path: String) -> Vec<String> {
    fs::read_dir(path)
        .map(|rd| rd.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().into_owned()).collect())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// macOS: hide the traffic lights in the mini player (they would cover it)
// ---------------------------------------------------------------------------
#[tauri::command]
fn set_window_buttons(window: tauri::WebviewWindow, visible: bool) {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSWindow, NSWindowButton};
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(ptr) = w.ns_window() {
                let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
                for kind in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
                    if let Some(btn) = ns.standardWindowButton(kind) {
                        btn.setHidden(!visible);
                    }
                }
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, visible);
    }
}

// Development only: MODMELO_EVAL=<file.js> runs a test script in the window after start-up;
// it reports back through test_log (printed to stdout)
// MODMELO_USER_DIR=<folder> keeps a test run away from the real playlists and settings
#[tauri::command]
fn user_dir_override() -> Option<String> {
    datadir::user_dir().map(|d| d.to_string_lossy().into_owned())
}

#[tauri::command]
fn test_log(msg: String) {
    println!("[test] {msg}");
}

// The player's window, from tauri.conf.json ("create": false there): built here to answer
// the page's window.open. The Analyzer's spectrum and oscilloscope open in a window of
// their own (vizPop in renderer.js): an empty page of the player's origin that the player
// draws into, so it must be a window the opener can reach. Only about:blank is let through.
// Closes the windows opened by window.open (see main_window) with this title: the page's own
// window.close() leaves a window built by Tauri on the screen
#[tauri::command]
fn close_view(app: tauri::AppHandle, title: String) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("view-") && w.title().map(|t| t == title).unwrap_or(false) {
            let _ = w.destroy();
        }
    }
}

// Such a window's own title bar (macOS) moves it: the page asks while the mouse is down
#[tauri::command]
fn drag_view(app: tauri::AppHandle, title: String) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("view-") && w.title().map(|t| t == title).unwrap_or(false) {
            let _ = w.start_dragging();
        }
    }
}

// The pin in such a window: always on top of other windows. False while no window has that
// title yet (it gets it a moment after it opens)
#[tauri::command]
fn set_view_on_top(app: tauri::AppHandle, title: String, on: bool) -> bool {
    let mut found = false;
    for (label, w) in app.webview_windows() {
        if label.starts_with("view-") && w.title().map(|t| t == title).unwrap_or(false) {
            found = true;
            let _ = w.set_always_on_top(on);
        }
    }
    found
}

// Such a window always over the player's window (every window of the player: settings, the
// engine's, the Visualizer's and the plugins' views): macOS a
// child window of it (it goes with it when it moves) while on the same screen (tie_view), Windows owned by it (above it, minimised
// with it). False while no window has that title yet (it gets it a moment after it opens).
// Linux: not yet (the window stays a window of its own).
#[tauri::command]
fn set_view_owner(app: tauri::AppHandle, title: String) -> bool {
    let Some(w) = view_by_title(&app, &title) else { return false };
    let Some(main) = app.get_webview_window("main") else { return false };
    #[cfg(target_os = "macos")]
    {
        let mut owned = OWNED_VIEWS.lock().unwrap_or_else(|e| e.into_inner());
        if !owned.iter().any(|l| l == w.label()) {
            owned.push(w.label().to_string());
        }
        drop(owned);
        let (c, m) = (w.clone(), main.clone());
        let _ = main.run_on_main_thread(move || tie_view(&c, &m, true));
    }
    #[cfg(all(target_os = "windows", target_pointer_width = "64"))]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowLongPtrW, GWLP_HWNDPARENT};
        let (c, m) = (w.clone(), main.clone());
        let _ = main.run_on_main_thread(move || {
            if let (Ok(ch), Ok(mh)) = (c.hwnd(), m.hwnd()) {
                unsafe { SetWindowLongPtrW(ch.0 as _, GWLP_HWNDPARENT, mh.0 as isize) };
            }
        });
    }
    #[cfg(not(any(target_os = "macos", all(target_os = "windows", target_pointer_width = "64"))))]
    let _ = (w, main);
    true
}

// macOS: the windows that go over the player's (set_view_owner), by label
#[cfg(target_os = "macos")]
static OWNED_VIEWS: Mutex<Vec<String>> = Mutex::new(Vec::new());

// Such a window is the player's child only while both are on one screen. On another screen it
// stands by itself: a child's full screen (its green button) opens on its parent's screen, and
// the player's own full screen would take the child away from its screen. `part`: may let go of
// it, not only take it. On the main thread
#[cfg(target_os = "macos")]
fn tie_view(view: &tauri::WebviewWindow, main: &tauri::WebviewWindow, part: bool) {
    use objc2_app_kit::{NSWindow, NSWindowOrderingMode, NSWindowStyleMask};
    if full_view(view.label()) {
        return;
    }
    let (Ok(cp), Ok(mp)) = (view.ns_window(), main.ns_window()) else { return };
    let child: &NSWindow = unsafe { &*(cp as *const NSWindow) };
    let parent: &NSWindow = unsafe { &*(mp as *const NSWindow) };
    let (Some(cs), Some(ps)) = (child.screen(), parent.screen()) else { return };
    let tied = child.parentWindow().is_some();
    if cs != ps {
        if tied && part {
            parent.removeChildWindow(child);
        }
    } else if !tied && child.isVisible() && parent.isVisible() && !child.styleMask().contains(NSWindowStyleMask::FullScreen) {
        unsafe { parent.addChildWindow_ordered(child, NSWindowOrderingMode::Above) };
    }
}

// A window moved or came to the front: which of the owned ones are still the player's children
#[cfg(target_os = "macos")]
fn retie_views(window: &tauri::Window) {
    let app = window.app_handle();
    let Some(main) = app.get_webview_window("main") else { return };
    let owned = OWNED_VIEWS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let moved = window.label();
    for label in owned.iter().filter(|l| moved == "main" || *l == moved) {
        let Some(view) = app.get_webview_window(label) else { continue };
        // children that go along as the player moves get to the next screen a little sooner or
        // later than it does: only a window the user moves itself is let go
        let part = moved != "main" && window.is_focused().unwrap_or(false);
        tie_view(&view, &main, part);
    }
}

// Places and sizes of windows in one measure over all the screens. macOS puts windows in points,
// the same everywhere, but Tauri tells pixels of the scale of the screen each one is on (a TV
// beside a Retina display: the same numbers for two places). So on macOS they are counted in
// pixels of the main screen's scale; elsewhere the system's pixels are such a measure already
struct Desk(f64);

impl Desk {
    fn of(w: &tauri::WebviewWindow) -> Desk {
        if cfg!(target_os = "macos") {
            Desk(w.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0))
        } else {
            Desk(1.0)
        }
    }
    fn from(&self, v: f64, scale: f64) -> i64 {
        if cfg!(target_os = "macos") { (v / scale * self.0).round() as i64 } else { v as i64 }
    }
    // a screen without the menu bar, the Dock or the taskbar: x, y, width, height
    fn area(&self, m: &tauri::Monitor) -> (i64, i64, i64, i64) {
        let (a, s) = (m.work_area(), m.scale_factor());
        (self.from(a.position.x as f64, s), self.from(a.position.y as f64, s), self.from(a.size.width as f64, s), self.from(a.size.height as f64, s))
    }
    fn pos(&self, w: &tauri::WebviewWindow) -> Option<(i64, i64)> {
        let (p, s) = (w.outer_position().ok()?, w.scale_factor().ok()?);
        Some((self.from(p.x as f64, s), self.from(p.y as f64, s)))
    }
    fn outer(&self, w: &tauri::WebviewWindow) -> Option<(i64, i64)> {
        let (z, s) = (w.outer_size().ok()?, w.scale_factor().ok()?);
        Some((self.from(z.width as f64, s), self.from(z.height as f64, s)))
    }
    fn inner(&self, w: &tauri::WebviewWindow) -> Option<(i64, i64)> {
        let (z, s) = (w.inner_size().ok()?, w.scale_factor().ok()?);
        Some((self.from(z.width as f64, s), self.from(z.height as f64, s)))
    }
    fn put(&self, w: &tauri::WebviewWindow, x: i64, y: i64) {
        let _ = if cfg!(target_os = "macos") {
            w.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x as f64 / self.0, y as f64 / self.0)))
        } else {
            w.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(x as i32, y as i32)))
        };
    }
    // the inner size
    fn size(&self, w: &tauri::WebviewWindow, width: i64, height: i64) {
        let (width, height) = (width.max(1), height.max(1));
        let _ = if cfg!(target_os = "macos") {
            w.set_size(tauri::Size::Logical(tauri::LogicalSize::new(width as f64 / self.0, height as f64 / self.0)))
        } else {
            w.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(width as u32, height as u32)))
        };
    }
}

fn view_by_title(app: &tauri::AppHandle, title: &str) -> Option<tauri::WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .find(|(label, w)| label.starts_with("view-") && w.title().map(|t| t == title).unwrap_or(false))
        .map(|(_, w)| w)
}

// The windows in their own full screen (view_fullscreen), by label: no ones to tie, their places
// not to keep, also while the system's animation runs
static FULL_VIEWS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn full_view(label: &str) -> bool {
    FULL_VIEWS.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|l| l == label)
}

// Such a window over the whole of the screen it is on (`on`), or back; without `on` it only
// tells. macOS: not as the player's child, or its full screen would be the player's
#[tauri::command]
fn view_fullscreen(app: tauri::AppHandle, title: String, on: Option<bool>) -> bool {
    let Some(w) = view_by_title(&app, &title) else { return false };
    let label = w.label().to_string();
    match on {
        None => return w.is_fullscreen().unwrap_or(false),
        Some(true) => {
            if !full_view(&label) {
                FULL_VIEWS.lock().unwrap_or_else(|e| e.into_inner()).push(label);
            }
            #[cfg(target_os = "macos")]
            {
                let c = w.clone();
                let _ = w.run_on_main_thread(move || {
                    use objc2_app_kit::NSWindow;
                    if let Ok(cp) = c.ns_window() {
                        let child: &NSWindow = unsafe { &*(cp as *const NSWindow) };
                        if let Some(parent) = child.parentWindow() {
                            parent.removeChildWindow(child);
                        }
                    }
                });
            }
            let _ = w.set_fullscreen(true);
        }
        Some(false) => {
            let _ = w.set_fullscreen(false);
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(1500));
                FULL_VIEWS.lock().unwrap_or_else(|e| e.into_inner()).retain(|l| *l != label);
                #[cfg(target_os = "macos")]
                if let Some(main) = app.get_webview_window("main") {
                    let m = main.clone();
                    let _ = main.run_on_main_thread(move || tie_view(&w, &m, false));
                }
            });
        }
    }
    on.unwrap_or(false)
}

// The player's window (no title) or one of its own ones
fn window_of(app: &tauri::AppHandle, title: &Option<String>) -> Option<tauri::WebviewWindow> {
    match title {
        Some(t) => view_by_title(app, t),
        None => app.get_webview_window("main"),
    }
}

// The screens: [width, height, 1 = the window is on it], for moving a full screen to another one
#[tauri::command]
fn screens(app: tauri::AppHandle, title: Option<String>) -> Vec<[u32; 3]> {
    let Some(w) = window_of(&app, &title) else { return Vec::new() };
    let here = w.current_monitor().ok().flatten().map(|m| *m.position());
    let all = w.available_monitors().unwrap_or_default();
    all.iter().map(|m| [m.size().width, m.size().height, (Some(*m.position()) == here) as u32]).collect()
}

// Until the system's animation into or out of the full screen is over; whether it got there
fn wait_full(w: &tauri::WebviewWindow, on: bool) -> bool {
    #[cfg(target_os = "macos")]
    for _ in 0..40 {
        thread::sleep(Duration::from_millis(100));
        let (tx, rx) = std::sync::mpsc::channel();
        let c = w.clone();
        let _ = w.run_on_main_thread(move || {
            use objc2_app_kit::{NSWindow, NSWindowStyleMask};
            let full = c.ns_window().map(|p| unsafe { &*(p as *const NSWindow) }.styleMask().contains(NSWindowStyleMask::FullScreen));
            let _ = tx.send(full.unwrap_or(on));
        });
        if rx.recv_timeout(Duration::from_secs(1)).unwrap_or(!on) == on {
            thread::sleep(Duration::from_millis(700)); // the mark changes before the animation ends
            return true;
        }
    }
    #[cfg(not(target_os = "macos"))]
    thread::sleep(Duration::from_millis(250));
    w.is_fullscreen().unwrap_or(false) == on
}

// A window in full screen goes to another screen (its place in `screens`) and is in full screen
// there: the system moves no full screen, so the window comes back from it, moves (to the middle
// of that screen, where it also stays afterwards) and goes into it again
#[tauri::command(async)]
fn fullscreen_to(app: tauri::AppHandle, title: Option<String>, screen: usize) -> bool {
    let Some(w) = window_of(&app, &title) else { return false };
    let Some(mon) = w.available_monitors().unwrap_or_default().into_iter().nth(screen) else { return false };
    let _ = w.set_fullscreen(false);
    wait_full(&w, false);
    let desk = Desk::of(&w);
    let (ax, ay, aw, ah) = desk.area(&mon);
    // onto that screen first: the window's scale changes there
    desk.put(&w, ax, ay);
    thread::sleep(Duration::from_millis(150));
    if let (Some((mut ow, mut oh)), Some((iw, ih))) = (desk.outer(&w), desk.inner(&w)) {
        if ow > aw || oh > ah {
            let (fw, fh) = (ow - iw, oh - ih); // the frame
            ow = ow.min(aw);
            oh = oh.min(ah);
            desk.size(&w, ow - fw, oh - fh);
        }
        desk.put(&w, ax + (aw - ow) / 2, ay + (ah - oh) / 2);
    }
    thread::sleep(Duration::from_millis(150));
    let _ = w.set_fullscreen(true);
    wait_full(&w, true)
}

// Where such a window is and how big (in the measure of Desk: its outer position, its inner size), to
// open it there next time. None while no window has that title.
#[tauri::command]
fn view_bounds(app: tauri::AppHandle, title: String) -> Option<[i32; 4]> {
    let w = view_by_title(&app, &title)?;
    if full_view(w.label()) || w.is_fullscreen().unwrap_or(false) {
        return None; // its place as a window stays
    }
    let desk = Desk::of(&w);
    let ((x, y), (width, height)) = (desk.pos(&w)?, desk.inner(&w)?);
    Some([x as i32, y as i32, width as i32, height as i32])
}

// Shows a window that opened hidden, where it was last time when `bounds` is given and still
// on a screen (enough of it on one of them, no bigger than that screen); else it stays where
// place_view put it. False while no window has that title yet.
// `below`: right under the player's window (above it when the screen has no room below), at
// the size in bounds; for a window that belongs with the mini player (its settings)
#[tauri::command]
fn show_view(app: tauri::AppHandle, title: String, bounds: Option<[i32; 4]>, below: Option<bool>) -> bool {
    let Some(w) = view_by_title(&app, &title) else { return false };
    let desk = Desk::of(&w);
    if below.unwrap_or(false) {
        if let (Some([_, _, bw, bh]), Some(main)) = (bounds, app.get_webview_window("main")) {
            if let (Some((px, py)), Some((_, ph)), Ok(Some(mon))) = (desk.pos(&main), desk.outer(&main), main.current_monitor()) {
                let (ax, ay, aw, ah) = desk.area(&mon);
                let (bw, bh) = ((bw as i64).min(aw), (bh as i64).min(ah));
                let gap = if cfg!(target_os = "macos") { (8.0 * desk.0) as i64 } else { (8.0 * mon.scale_factor()) as i64 };
                let x = px.clamp(ax, ax + aw - bw);
                let under = py + ph + gap;
                let y = if under + bh <= ay + ah { under } else { (py - gap - bh).max(ay) };
                desk.size(&w, bw, bh);
                desk.put(&w, x, y);
                let _ = w.show();
                let _ = w.set_focus();
                return true;
            }
        }
    }
    if let Some([x, y, bw, bh]) = bounds {
        let (x, y, bw, bh) = (x as i64, y as i64, (bw as i64).max(200), (bh as i64).max(120));
        let monitors = w.available_monitors().unwrap_or_default();
        let fits = monitors.iter().find(|m| {
            let (ax, ay, aw, ah) = desk.area(m);
            let ox = (x + bw).min(ax + aw) - x.max(ax);
            let oy = (y + 40).min(ay + ah) - y.max(ay); // its top edge (the title bar) on that screen
            ox >= 120 && oy >= 30
        });
        if let Some(m) = fits {
            let (_, _, aw, ah) = desk.area(m);
            // there first: on Windows the size goes with the scale of the screen the window is on
            desk.put(&w, x, y);
            desk.size(&w, bw.min(aw), bh.min(ah));
            desk.put(&w, x, y);
        } else {
            // its screen is gone: as big as it was, over the player
            desk.size(&w, bw, bh);
            place_view(&app, &w);
        }
    }
    let _ = w.show();
    let _ = w.set_focus();
    true
}

// A window opened by window.open goes over the middle of the player's window, all of it on
// the screen the player is on: the position the page asks for is in the page's coordinates,
// which do not always match the system's (it landed off screen)
fn place_view(app: &tauri::AppHandle, w: &tauri::WebviewWindow) {
    let Some(main) = app.get_webview_window("main") else { return };
    let Some(mon) = main.current_monitor().ok().flatten().or_else(|| main.primary_monitor().ok().flatten()) else {
        return;
    };
    let desk = Desk::of(w);
    let (ax, ay, aw, ah) = desk.area(&mon);
    let Some((mut vw, mut vh)) = desk.outer(w) else { return };
    if vw > aw || vh > ah {
        vw = vw.min(aw);
        vh = vh.min(ah);
        desk.size(w, vw, vh);
    }
    let (mx, my, mw, mh) = match (desk.pos(&main), desk.outer(&main)) {
        (Some((x, y)), Some((width, height))) => (x, y, width, height),
        _ => (ax, ay, aw, ah),
    };
    let x = (mx + (mw - vw) / 2).clamp(ax, ax + aw - vw);
    let y = (my + (mh - vh) / 2).clamp(ay, ay + ah - vh);
    desk.put(w, x, y);
}

fn main_window(app: &tauri::App) -> tauri::Result<()> {
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else {
        return Ok(());
    };
    let handle = app.handle().clone();
    let count = std::sync::atomic::AtomicUsize::new(0);
    let mut win = tauri::WebviewWindowBuilder::from_config(app, &config)?;
    // a data folder of the user's choice has the webview's storage too (datadir.rs)
    let web = datadir::place().and_then(|p| p.web.clone());
    if let Some(d) = &web {
        win = win.data_directory(d.clone());
    }
    let win = win
        // The Visualizer's Source: a microphone or another audio input, asked for by the page
        // only when the user chooses it (the system asks once more: Info.plist on macOS, the
        // privacy settings on Windows)
        .on_permission_request(|_, kind| match kind {
            tauri::webview::PermissionKind::Microphone => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        .on_new_window(move |url, features| {
            if url.as_str() != "about:blank" {
                eprintln!("[window] refused: {url}");
                return tauri::webview::NewWindowResponse::Deny;
            }
            let n = count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let built = tauri::WebviewWindowBuilder::new(
                &handle,
                format!("view-{n}"),
                tauri::WebviewUrl::External("about:blank".parse().expect("about:blank")),
            )
            .window_features(features)
            .title("ModMelo")
            // shown by the page once it is where it was last time (show_view); by itself a
            // moment later if the page never asks
            .visible(false)
            .background_color(tauri::window::Color(13, 14, 18, 255))
            .on_document_title_changed(|w, title| {
                let _ = w.set_title(&title);
            });
            let built = match &web {
                Some(d) => built.data_directory(d.clone()), // as the window that opens it
                None => built,
            };
            // the player's kind of title bar: the system's buttons over the page, which draws
            // a bar of its own (title, pin) and moves the window by it (drag_view)
            #[cfg(target_os = "macos")]
            let built = built
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(13.0, 18.0));
            match built.build() {
                Ok(window) => {
                    place_view(&handle, &window);
                    let later = window.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(1500));
                        if !later.is_visible().unwrap_or(true) {
                            let _ = later.show();
                        }
                    });
                    tauri::webview::NewWindowResponse::Create { window }
                }
                Err(e) => {
                    eprintln!("[window] could not open: {e}");
                    tauri::webview::NewWindowResponse::Deny
                }
            }
        })
        .build()?;
    // WebKit on macOS lets a page open a window only in the click that asked for it, and
    // not always then: the handler above decides instead
    #[cfg(target_os = "macos")]
    {
        let _ = win.with_webview(|wv| unsafe {
            use objc2::{msg_send, runtime::AnyObject};
            let view = wv.inner() as *mut AnyObject;
            let config: *mut AnyObject = msg_send![view, configuration];
            let prefs: *mut AnyObject = msg_send![config, preferences];
            let _: () = msg_send![prefs, setJavaScriptCanOpenWindowsAutomatically: true];
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = win;
    Ok(())
}

fn main() {
    // `modmelo --vst-host <token>`: the VST3 plug-in host (src/vsthost), not the player
    vsthost::from_args();
    // Mac App Store build: open the kept access to the user's files and folders first
    sandbox::restore();
    // The system for the page (the webview's user agent is no reliable guide: WebKitGTK may
    // present itself as a Mac) and the loopback server's address
    let mut init = format!("window.__MODMELO_OS__=\"{}\";", std::env::consts::OS);
    if let Some(l) = local() {
        init.push_str(&format!("window.__MODMELO_LOCAL__={{port:{},token:\"{}\"}};", l.port, l.token));
    }
    if sandbox::sandboxed() {
        init.push_str("window.__MODMELO_SANDBOX__=true;");
    }
    let mut builder = tauri::Builder::default();
    // One running copy; a second start focuses it. A test run with its own data folder
    // (MODMELO_USER_DIR) may run next to the installed app. In the sandbox (Mac App Store)
    // the plugin's socket in /tmp is out of reach, and macOS keeps a single copy by itself.
    if std::env::var_os("MODMELO_USER_DIR").is_none() && datadir::test_home().is_none() && !sandbox::sandboxed() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("modmelo-local").js_init_script(init).build())
        // Closing never waits on the page: the window's close handler (tauri-api.js) saves
        // the window state first, but if the page does not answer, the window goes anyway
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Focused(true)) {
                retie_views(window);
            }
            // The player's window is gone: the windows it opened (the Analyzer's views in a
            // window of their own, see vizPop in renderer.js) go with it
            if let tauri::WindowEvent::Destroyed = event {
                if window.label() == "main" {
                    for (label, w) in window.app_handle().webview_windows() {
                        if label != "main" {
                            let _ = w.destroy();
                        }
                    }
                }
            }
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let w = window.clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(2));
                    let _ = w.destroy();
                });
            }
        })
        .setup(|_app| {
            main_window(_app)?;
            // The app's data folder (playlists, settings, archive cache) may be written by the
            // page. The fs scope's "**" does not reach into hidden folders on Linux and macOS
            // (~/.config/ModMelo has a ".config"), so that folder is allowed by its exact path.
            {
                use tauri_plugin_fs::FsExt;
                let dir = datadir::user_dir()
                    .or_else(|| _app.path().config_dir().ok().map(|d| d.join("ModMelo")));
                if let Some(d) = dir {
                    let _ = _app.fs_scope().allow_directory(&d, true);
                }
            }
            // The window starts hidden and the page shows it at its saved size and place;
            // should that not happen (or leave it too small to see), show it here
            if let Some(w) = _app.get_webview_window("main") {
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(4));
                    let hidden = !w.is_visible().unwrap_or(true);
                    let tiny = w
                        .inner_size()
                        .ok()
                        .zip(w.scale_factor().ok())
                        .map(|(s, f)| (s.width as f64) / f < 300.0 || (s.height as f64) / f < 100.0)
                        .unwrap_or(false);
                    let minimized = w.is_minimized().unwrap_or(false);
                    if hidden || (tiny && !minimized) {
                        if tiny {
                            let _ = w.set_size(tauri::LogicalSize::new(880.0, 560.0));
                        }
                        let _ = w.center();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                });
            }
            #[cfg(debug_assertions)]
            if let Ok(file) = std::env::var("MODMELO_EVAL") {
                if let (Some(w), Ok(script)) = (_app.get_webview_window("main"), fs::read_to_string(file)) {
                    thread::spawn(move || {
                        thread::sleep(Duration::from_secs(3));
                        let _ = w.eval(&script);
                    });
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .invoke_handler(tauri::generate_handler![
            local_server,
            oauth_result,
            read_head,
            read_file_bytes,
            file_size,
            scan_files,
            list_dir,
            set_window_buttons,
            close_view,
            view_bounds,
            show_view,
            set_view_on_top,
            set_view_owner,
            view_fullscreen,
            screens,
            fullscreen_to,
            drag_view,
            download_file,
            cancel_download,
            test_log,
            user_dir_override,
            datadir::data_folder,
            datadir::data_folder_check,
            datadir::data_folder_set,
            vsthost::vst_host,
            vsthost::vst_stop,
            vsthost::vst_pick,
            sandbox::keep_access,
            sandbox::keep_sync_folder,
            sandbox::access_state,
            update::update_kind,
            update::update_check,
            update::update_download,
            update::update_discard,
            update::update_apply
        ])
        .build(tauri::generate_context!())
        .expect("error while running ModMelo")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                update::on_exit(app);
            }
        });
}
