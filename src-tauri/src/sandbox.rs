// Mac App Store build (sandboxed, see docs/mac-app-store.md): the app may read only the files
// and folders the user picked in a dialog or dropped on the window, and only until it quits.
// To keep playlists of local files working after a restart, a security-scoped bookmark is kept
// for each of them (a folder's covers all inside it) in <data>/bookmarks.json, and on start the
// bookmarks are opened again. Outside the sandbox (the website builds) none of this runs.
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Running in the App Sandbox (macOS sets this for every sandboxed process)
pub fn sandboxed() -> bool {
    cfg!(target_os = "macos") && std::env::var_os("APP_SANDBOX_CONTAINER_ID").is_some()
}

struct Store {
    file: PathBuf,
    marks: BTreeMap<String, String>, // path -> bookmark (hex)
}

fn store() -> &'static Mutex<Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(|| {
        // The app's data folder; in the sandbox HOME is the app's container
        let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
        let file = home.join("Library/Application Support/ModMelo/bookmarks.json");
        let marks = fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Mutex::new(Store { file, marks })
    })
}

fn save(s: &Store) {
    if let Some(dir) = s.file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string(&s.marks) {
        let tmp = s.file.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, &s.file);
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::runtime::Bool;
    use objc2_foundation::{NSData, NSString, NSURLBookmarkCreationOptions, NSURLBookmarkResolutionOptions, NSURL};

    /// A security-scoped bookmark of a file or folder the app has access to now: read-only, or
    /// with `write` also for writing (the sync folder)
    pub fn make(path: &str, write: bool) -> Option<Vec<u8>> {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let opts = if write {
            NSURLBookmarkCreationOptions::WithSecurityScope
        } else {
            NSURLBookmarkCreationOptions::WithSecurityScope | NSURLBookmarkCreationOptions::SecurityScopeAllowOnlyReadAccess
        };
        let data = url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(opts, None, None).ok()?;
        Some(data.to_vec())
    }

    /// Opens a bookmark: the access lasts as long as the app runs. Gives the path it points to
    /// now (moved or renamed items are followed) and whether the bookmark should be made anew.
    pub fn open(bytes: &[u8]) -> Option<(String, bool)> {
        let data = NSData::with_bytes(bytes);
        let mut stale = Bool::NO;
        let opts = NSURLBookmarkResolutionOptions::WithSecurityScope | NSURLBookmarkResolutionOptions::WithoutUI;
        let url = unsafe { NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(&data, opts, None, &mut stale) }.ok()?;
        if !unsafe { url.startAccessingSecurityScopedResource() } {
            return None;
        }
        let path = url.path()?.to_string();
        std::mem::forget(url); // kept open until the app quits
        Some((path, stale.as_bool()))
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    pub fn make(_: &str, _: bool) -> Option<Vec<u8>> {
        None
    }
    pub fn open(_: &[u8]) -> Option<(String, bool)> {
        None
    }
}

/// On start: opens the kept bookmarks again (dropping those that point nowhere any more and
/// renewing stale ones)
pub fn restore() {
    if !sandboxed() {
        return;
    }
    let mut s = store().lock().unwrap();
    let mut kept = BTreeMap::new();
    for mark in s.marks.values() {
        let Some(bytes) = unhex(mark) else { continue };
        let Some((path, stale)) = mac::open(&bytes) else { continue };
        let mark = if stale { mac::make(&path, false).map(|b| hex(&b)).unwrap_or_else(|| mark.clone()) } else { mark.clone() };
        kept.insert(path, mark);
    }
    if kept != s.marks {
        s.marks = kept;
        save(&s);
    }
    drop(s);
    // the sync folder (read and write)
    let file = sync_mark_file();
    if let Some(bytes) = fs::read_to_string(&file).ok().and_then(|h| unhex(h.trim())) {
        if let Some((path, true)) = mac::open(&bytes) {
            if let Some(b) = mac::make(&path, true) {
                let _ = fs::write(&file, hex(&b));
            }
        }
    }
}

fn sync_mark_file() -> PathBuf {
    store().lock().unwrap().file.with_file_name("sync-folder-bookmark.txt")
}

/// The folder to sync with (Settings → Account): kept for reading and writing across restarts.
/// One at a time: a new one replaces the old.
#[tauri::command]
pub fn keep_sync_folder(path: String) -> bool {
    if !sandboxed() {
        return true;
    }
    let Some(bytes) = mac::make(&path, true) else { return false };
    fs::write(sync_mark_file(), hex(&bytes)).is_ok()
}

/// Keeps access to files and folders the user just picked or dropped. A path inside a folder
/// already kept needs nothing; a folder replaces the entries inside it.
#[tauri::command]
pub fn keep_access(paths: Vec<String>) {
    if !sandboxed() {
        return;
    }
    let mut s = store().lock().unwrap();
    let mut changed = false;
    for p in paths {
        // one spelling for each place (a dialog may give /tmp for /private/tmp)
        let p = fs::canonicalize(&p).ok().and_then(|c| c.to_str().map(String::from)).unwrap_or(p);
        let path = Path::new(&p);
        let covered = s.marks.keys().any(|k| path.starts_with(Path::new(k)));
        if covered {
            continue;
        }
        let Some(bytes) = mac::make(&p, false) else { continue };
        if path.is_dir() {
            s.marks.retain(|k, _| !Path::new(k).starts_with(path));
        }
        s.marks.insert(p, hex(&bytes));
        changed = true;
    }
    if changed {
        save(&s);
    }
}

/// Whether the app may read a file now: "ok", "denied" (the sandbox keeps it out: the user has
/// to allow its folder) or "missing"
#[tauri::command]
pub fn access_state(path: String) -> &'static str {
    match fs::File::open(&path) {
        Ok(_) => "ok",
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => "missing",
        Err(_) => "denied",
    }
}
