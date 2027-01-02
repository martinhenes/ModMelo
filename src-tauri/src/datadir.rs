// Where the app keeps its data: playlists, settings and the archive cache (the page's user
// folder, %APPDATA%\ModMelo) and the webview's own storage (%LOCALAPPDATA%\cz.sampl.modmelo:
// plugins, effects). On Windows both can be moved together to a folder of the user's choice
// (Settings → General → Data folder), the portable program's also to a folder beside it.
//
// The choice is a small JSON file, { dir, webFrom }: beside the portable program
// (ModMelo-data.json, so a USB stick carries it along), for the installed one in
// %APPDATA%\ModMelo (data-folder.json). `dir` may be relative to that file's folder. In the
// chosen folder the webview's storage is the subfolder "webview".
//
// The user folder is copied by the running app (set), checked, and only then removed from the
// old place. The webview holds its storage open, so that moves at the next start, before the
// window is made (webFrom: where it still is).
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;

const IDENTIFIER: &str = "cz.sampl.modmelo";
const BESIDE: &str = "ModMelo-data"; // the folder beside the portable program
const WEB: &str = "webview";
const STATE: &str = "state.json"; // a folder with it has ModMelo's data
const CHOICE: &str = "data-folder.json"; // in %APPDATA%\ModMelo
const CHOICE_BESIDE: &str = "ModMelo-data.json";

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Choice {
    dir: Option<PathBuf>,
    web_from: Option<PathBuf>,
}

/// The system's folders and the program's
#[derive(Clone, Debug)]
struct Base {
    user: PathBuf,             // the default user folder
    web: PathBuf,              // the default folder of the webview's storage
    portable: Option<PathBuf>, // the folder of the portable program
}

pub struct Place {
    pub dir: PathBuf,
    /// The webview's storage, None: where Tauri keeps it by itself
    pub web: Option<PathBuf>,
    custom: bool,
    /// The chosen folder that is not there now (a drive not connected): the default is used
    missing: Option<PathBuf>,
}

impl Base {
    /// The file that tells the choice, and the folder a relative path in it starts from
    fn file(&self) -> PathBuf {
        match &self.portable {
            Some(d) => d.join(CHOICE_BESIDE),
            None => self.user.join(CHOICE),
        }
    }

    /// The folder used without a choice of this program's own: the default one, for the portable
    /// program the one chosen in the installed one, as the two share their data
    fn fallback(&self) -> PathBuf {
        if self.portable.is_some() {
            if let Some(d) = read(&self.user.join(CHOICE)).dir.filter(|d| d.is_dir()) {
                return d;
            }
        }
        self.user.clone()
    }

    fn web_of(&self, dir: &Path) -> PathBuf {
        if same(dir, &self.user) { self.web.clone() } else { dir.join(WEB) }
    }

    fn place(&self) -> (Place, Choice) {
        let choice = read(&self.file());
        let chosen = choice.dir.clone().map(|d| self.file().parent().map(|p| p.join(&d)).unwrap_or(d));
        let missing = chosen.clone().filter(|d| !d.is_dir());
        let dir = chosen.filter(|d| d.is_dir()).unwrap_or_else(|| self.fallback());
        let custom = !same(&dir, &self.user);
        let web = custom.then(|| self.web_of(&dir));
        (Place { dir, web, custom, missing }, choice)
    }
}

fn read(file: &Path) -> Choice {
    fs::read_to_string(file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn write(file: &Path, c: &Choice) -> io::Result<()> {
    if *c == Choice::default() {
        return match fs::remove_file(file) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    if let Some(d) = file.parent() {
        fs::create_dir_all(d)?;
    }
    let tmp = file.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string(c)?)?;
    fs::rename(&tmp, file)
}

// A path to compare: without "." and, on Windows, without regard to case
fn plain(p: &Path) -> PathBuf {
    let p: PathBuf = p.components().filter(|c| *c != Component::CurDir).collect();
    if cfg!(target_os = "windows") { PathBuf::from(p.to_string_lossy().to_lowercase()) } else { p }
}

fn same(a: &Path, b: &Path) -> bool {
    plain(a) == plain(b)
}

fn has_data(dir: &Path) -> bool {
    dir.join(STATE).is_file()
}

// Nothing of the user's in it (the file of the choice is ours)
fn empty(dir: &Path) -> bool {
    fs::read_dir(dir).map(|l| l.flatten().all(|e| e.file_name() == CHOICE)).unwrap_or(true)
}

// The files and folders of `dir`, without the webview's storage and the choice; an error when
// any of it cannot be read, as then it must not be removed either
fn list(dir: &Path) -> io::Result<(Vec<PathBuf>, Vec<PathBuf>)> {
    let (mut files, mut dirs) = (Vec::new(), Vec::new());
    let mut todo = vec![PathBuf::new()];
    while let Some(rel) = todo.pop() {
        for e in fs::read_dir(dir.join(&rel))? {
            let e = e?;
            if rel.as_os_str().is_empty() && (e.file_name() == WEB || e.file_name() == CHOICE) {
                continue;
            }
            let p = rel.join(e.file_name());
            if e.file_type()?.is_dir() {
                dirs.push(p.clone());
                todo.push(p);
            } else {
                files.push(p);
            }
        }
    }
    Ok((files, dirs))
}

fn remove(dir: &Path, files: &[PathBuf], dirs: &[PathBuf]) {
    for f in files {
        let _ = fs::remove_file(dir.join(f));
    }
    // the inner ones first; one with something new in it stays
    for d in dirs.iter().rev() {
        let _ = fs::remove_dir(dir.join(d));
    }
}

// Copies all of `from` into `to` (empty or not there yet) and checks the sizes. Should anything
// fail, `to` is as it was.
fn copy(from: &Path, to: &Path) -> io::Result<(Vec<PathBuf>, Vec<PathBuf>)> {
    let (files, dirs) = list(from)?;
    let fresh = !to.exists();
    let run = || -> io::Result<()> {
        fs::create_dir_all(to)?;
        for d in &dirs {
            fs::create_dir_all(to.join(d))?;
        }
        for f in &files {
            let n = fs::copy(from.join(f), to.join(f))?;
            if n != fs::metadata(from.join(f))?.len() || n != fs::metadata(to.join(f))?.len() {
                return Err(io::Error::new(io::ErrorKind::Other, format!("{}: not copied whole", f.display())));
            }
        }
        Ok(())
    };
    if let Err(e) = run() {
        remove(to, &files, &dirs);
        if fresh {
            let _ = fs::remove_dir(to);
        }
        return Err(e);
    }
    Ok((files, dirs))
}

// The webview's storage to its new place. The processes of the browser may hold it a moment
// after the app quit.
fn move_web(from: &Path, to: &Path, tries: u32) -> bool {
    for i in 0..tries {
        if !from.is_dir() {
            return true;
        }
        if i > 0 {
            thread::sleep(Duration::from_millis(250));
        }
        let _ = fs::remove_dir(to); // an empty one
        if to.exists() {
            return true; // that folder has a storage of its own
        }
        if let Some(p) = to.parent() {
            let _ = fs::create_dir_all(p);
        }
        if fs::rename(from, to).is_ok() {
            return true;
        }
        // to another drive
        if let Ok((files, dirs)) = copy(from, to) {
            remove(from, &files, &dirs);
            let _ = fs::remove_dir(from);
            return true;
        }
    }
    false
}

// The place for this run, the move of the webview's storage finished
fn start(base: &Base, tries: u32) -> Place {
    let (mut place, choice) = base.place();
    let Some(from) = choice.web_from.clone() else { return place };
    if place.missing.is_some() {
        return place;
    }
    let to = base.web_of(&place.dir);
    if same(&from, &to) || move_web(&from, &to, tries) {
        let _ = write(&base.file(), &Choice { web_from: None, ..choice });
    } else {
        place.web = Some(from); // from there this time, and again at the next start
    }
    place
}

// The folder for a picked one: itself when it has ModMelo's data or is empty, else a subfolder,
// so that the data do not mix with other files
fn target(picked: &Path) -> PathBuf {
    if has_data(picked) || empty(picked) { picked.to_path_buf() } else { picked.join("ModMelo") }
}

// Changes the folder (None: the default one). Data already there are used and nothing moves;
// else those of `cur` go there. Ok(false): it is the one in use.
fn change(base: &Base, cur: &Place, to: Option<&Path>) -> Result<bool, String> {
    let dir = to.map(Path::to_path_buf).unwrap_or_else(|| base.fallback());
    if same(&dir, &cur.dir) {
        // back to the default for good, when the chosen folder is gone
        if to.is_none() && cur.missing.is_some() {
            write(&base.file(), &Choice::default()).map_err(|e| e.to_string())?;
        }
        return Ok(false);
    }
    let (a, b) = (plain(&dir), plain(&cur.dir));
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err("inside".into());
    }
    let fail = |e: io::Error| e.to_string();
    let used = has_data(&dir);
    if !used && !empty(&dir) {
        return Err("busy".into());
    }
    let moved = if used { None } else { Some(copy(&cur.dir, &dir).map_err(fail)?) };
    let web_from = if used { None } else { Some(cur.web.clone().unwrap_or_else(|| base.web.clone())) };
    // beside the program: relative, the drive's letter may change
    let kept = match &base.portable {
        _ if to.is_none() => None,
        Some(p) if same(&dir, &p.join(BESIDE)) => Some(PathBuf::from(BESIDE)),
        _ => Some(dir.clone()),
    };
    if let Err(e) = write(&base.file(), &Choice { dir: kept, web_from }) {
        if let Some((files, dirs)) = &moved {
            remove(&dir, files, dirs);
        }
        return Err(fail(e));
    }
    if let Some((files, dirs)) = &moved {
        remove(&cur.dir, files, dirs);
    }
    Ok(true)
}

// A debug build's test: MODMELO_TEST_HOME stands for the system's folders, on any system
pub fn test_home() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var_os("MODMELO_TEST_HOME").filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn override_dir() -> Option<PathBuf> {
    std::env::var_os("MODMELO_USER_DIR").filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn base() -> Option<Base> {
    if override_dir().is_some() {
        return None;
    }
    let (user, web) = if let Some(h) = test_home() {
        (h.join("Roaming").join("ModMelo"), h.join("Local").join(IDENTIFIER))
    } else if cfg!(target_os = "windows") {
        let var = |k| std::env::var_os(k).filter(|s| !s.is_empty()).map(PathBuf::from);
        (var("APPDATA")?.join("ModMelo"), var("LOCALAPPDATA")?.join(IDENTIFIER))
    } else {
        return None;
    };
    // the installer leaves uninstall.exe beside the program (as in update.rs)
    let portable = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .filter(|d| !d.join("uninstall.exe").exists() && test_home().is_none());
    Some(Base { user, web, portable })
}

/// The data folder of this run; None: the default one (or MODMELO_USER_DIR), see user_dir
pub fn place() -> Option<&'static Place> {
    static PLACE: OnceLock<Option<Place>> = OnceLock::new();
    PLACE.get_or_init(|| base().map(|b| start(&b, 24))).as_ref()
}

/// The user folder when it is not the system's default one
pub fn user_dir() -> Option<PathBuf> {
    override_dir().or_else(|| place().filter(|p| p.custom || test_home().is_some()).map(|p| p.dir.clone()))
}

/// For Settings; null where the folder cannot be changed
#[tauri::command]
pub fn data_folder() -> Option<serde_json::Value> {
    let (p, b) = (place()?, base()?);
    let beside = b.portable.as_ref().map(|d| d.join(BESIDE)).filter(|d| !same(d, &p.dir));
    Some(serde_json::json!({
        "dir": p.dir,
        "custom": !same(&p.dir, &b.fallback()),
        "beside": beside,
        "missing": p.missing.as_ref().filter(|_| b.file().exists()),
    }))
}

/// The folder that picking `dir` gives (null: the default one), and whether it has data already
#[tauri::command]
pub fn data_folder_check(dir: Option<PathBuf>) -> Option<serde_json::Value> {
    let dir = dir.map(|d| target(&d)).unwrap_or(base()?.fallback());
    Some(serde_json::json!({ "dir": dir, "has": has_data(&dir) }))
}

/// Moves the data and starts the app again. false: nothing to change
#[tauri::command]
pub async fn data_folder_set(app: tauri::AppHandle, dir: Option<PathBuf>) -> Result<bool, String> {
    let (Some(cur), Some(b)) = (place(), base()) else { return Err("unsupported".into()) };
    let done = tauri::async_runtime::spawn_blocking(move || change(&b, cur, dir.as_deref()))
        .await
        .map_err(|e| e.to_string())??;
    if done {
        app.request_restart();
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn put(p: PathBuf, s: &str) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, s).unwrap();
    }

    fn setup(name: &str, portable: bool) -> (Tmp, Base) {
        let t = std::env::temp_dir().join(format!("modmelo-datadir-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&t);
        let b = Base { user: t.join("Roaming/ModMelo"), web: t.join("Local/cz.sampl.modmelo"), portable: portable.then(|| t.join("usb")) };
        put(b.user.join(STATE), "{\"a\":1}");
        put(b.user.join("archive-cache/x/y.mod"), "music");
        put(b.web.join("EBWebView/Default/db"), "plugins");
        fs::create_dir_all(t.join("usb")).unwrap();
        (Tmp(t), b)
    }

    #[test]
    fn moves_there_and_back() {
        let (t, b) = setup("move", false);
        let cur = start(&b, 1);
        assert!(!cur.custom && cur.web.is_none());
        let d = t.0.join("my data");
        assert!(change(&b, &cur, Some(&d)).unwrap());
        assert!(!has_data(&b.user) && !b.user.join("archive-cache").exists());
        let p = start(&b, 1);
        assert!(p.custom && same(&p.dir, &d));
        assert_eq!(fs::read_to_string(d.join("archive-cache/x/y.mod")).unwrap(), "music");
        assert_eq!(fs::read_to_string(p.web.clone().unwrap().join("EBWebView/Default/db")).unwrap(), "plugins");
        assert!(!b.web.exists());
        assert_eq!(read(&b.file()).web_from, None);
        assert!(!change(&b, &p, Some(&d)).unwrap()); // the same one
        assert!(change(&b, &p, None).unwrap());
        let p = start(&b, 1);
        assert!(!p.custom && p.web.is_none() && has_data(&b.user));
        assert_eq!(fs::read_to_string(b.web.join("EBWebView/Default/db")).unwrap(), "plugins");
        assert!(!b.file().exists());
        assert!(empty(&d));
    }

    #[test]
    fn beside_the_portable_program() {
        let (t, b) = setup("beside", true);
        let cur = start(&b, 1);
        assert!(change(&b, &cur, Some(&t.0.join("usb").join(BESIDE))).unwrap());
        assert_eq!(read(&b.file()).dir, Some(PathBuf::from(BESIDE)));
        start(&b, 1);
        assert!(!b.web.exists() && empty(&b.user));
        // the stick under another letter
        fs::rename(t.0.join("usb"), t.0.join("other")).unwrap();
        let moved = Base { portable: Some(t.0.join("other")), ..b.clone() };
        let p = start(&moved, 1);
        assert!(has_data(&p.dir) && p.dir.starts_with(t.0.join("other")) && p.web.unwrap().is_dir());
    }

    #[test]
    fn data_already_there_stay() {
        let (t, b) = setup("used", false);
        let d = t.0.join("old");
        put(d.join(STATE), "other");
        assert!(change(&b, &start(&b, 1), Some(&d)).unwrap());
        assert_eq!(fs::read_to_string(d.join(STATE)).unwrap(), "other");
        assert!(has_data(&b.user) && b.web.exists());
    }

    #[test]
    fn refuses_and_keeps_everything() {
        let (t, b) = setup("refuse", false);
        let cur = start(&b, 1);
        assert_eq!(change(&b, &cur, Some(&b.user.join("sub"))).unwrap_err(), "inside");
        assert_eq!(change(&b, &cur, Some(&t.0.join("Roaming"))).unwrap_err(), "inside");
        put(t.0.join("docs/letter.txt"), "mine");
        assert_eq!(target(&t.0.join("docs")), t.0.join("docs/ModMelo"));
        assert_eq!(change(&b, &cur, Some(&t.0.join("docs"))).unwrap_err(), "busy");
        // not possible to write there: a file stands in the way
        assert!(change(&b, &cur, Some(&t.0.join("docs/letter.txt/x"))).is_err());
        assert!(has_data(&b.user) && b.user.join("archive-cache/x/y.mod").exists() && !b.file().exists());
        assert_eq!(fs::read_to_string(t.0.join("docs/letter.txt")).unwrap(), "mine");
    }

    #[test]
    fn a_missing_folder_falls_back() {
        let (t, b) = setup("missing", false);
        let d = t.0.join("drive");
        change(&b, &start(&b, 1), Some(&d)).unwrap();
        start(&b, 1);
        fs::rename(&d, t.0.join("away")).unwrap();
        let p = start(&b, 1);
        assert!(p.missing.is_some() && !p.custom && !d.exists());
        fs::rename(t.0.join("away"), &d).unwrap();
        assert!(start(&b, 1).custom);
        assert!(!change(&b, &p, None).unwrap() && !b.file().exists());
    }
}
