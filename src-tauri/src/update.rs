// Updates of the desktop app (tauri-plugin-updater). The release manifest on sampl.cz
// (downloads/latest.json, written by scripts/make-update.mjs) names the new version and, per
// system and package, the file to download and its signature (the key in scripts/updater.key,
// the public half in tauri.conf.json). The page (updater in renderer.js) asks for a check,
// downloads in the background and decides when to apply:
//   * macOS and the AppImage: installed right after the download (the running copy keeps
//     going); the new version starts with the next launch or a restart from the page
//   * Windows (the installer's copy): the installer runs on "Restart" or when the app quits
//   * Linux .deb: installed on "Restart" (asks for the password through pkexec)
// With release candidates switched on (Settings, About: hidden until the version is clicked seven
// times) downloads/rc.json is read too, and the newer of the two versions is offered.
// Other copies only learn that a new version exists: the portable Windows program, a Linux
// build of unknown origin, and the Mac App Store build (the store updates it: no check at all).
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

pub const MANIFEST: &str = "https://sampl.cz/modmelo/downloads/latest.json";

/// The release candidates' manifest, beside the releases' one.
fn rc_url(releases: &str) -> String {
    releases.replace("latest.json", "rc.json")
}

struct Ready {
    update: Update,
    bytes: Vec<u8>,
    installed: bool,
    rc: bool,
}

#[derive(Default)]
pub struct Pending(Mutex<Option<Ready>>);

#[derive(Serialize, Clone)]
pub struct Info {
    version: String,
    notes: String,
    date: String,
}

fn manifest_url() -> String {
    // test runs of a debug build may point at a manifest of their own
    #[cfg(debug_assertions)]
    if let Ok(u) = std::env::var("MODMELO_UPDATE_URL") {
        return u;
    }
    MANIFEST.into()
}

/// How this copy is updated: "auto" (downloads and installs), "manual" (told about a new
/// version only), "store" (the Mac App Store's) or "dev" (a debug build: nothing).
pub fn kind() -> &'static str {
    if crate::sandbox::sandboxed() {
        return "store";
    }
    if cfg!(debug_assertions) && std::env::var_os("MODMELO_UPDATE_URL").is_none() {
        return "dev";
    }
    #[cfg(target_os = "windows")]
    {
        // The installer leaves uninstall.exe beside the program; the portable copy has none
        let installed = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("uninstall.exe").exists()))
            .unwrap_or(false);
        if !installed {
            return "manual";
        }
    }
    #[cfg(target_os = "linux")]
    {
        use tauri::utils::{config::BundleType, platform::bundle_type};
        match bundle_type() {
            Some(BundleType::AppImage) if std::env::var_os("APPIMAGE").is_some() => {}
            Some(BundleType::Deb) => {}
            _ => return "manual",
        }
    }
    "auto"
}

fn deb() -> bool {
    #[cfg(target_os = "linux")]
    {
        use tauri::utils::{config::BundleType, platform::bundle_type};
        return matches!(bundle_type(), Some(BundleType::Deb));
    }
    #[allow(unreachable_code)]
    false
}

fn updater<R: Runtime>(app: &AppHandle<R>, restart: bool, url: &str) -> Result<tauri_plugin_updater::Updater, String> {
    let url = url.parse().map_err(|e| format!("{e}"))?;
    app.updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(30))
        .restart_after_install(restart)
        .build()
        .map_err(|e| e.to_string())
}

/// The newer version on the server; with `rc` also among the release candidates. No candidate out
/// (or a broken list of them) is no error: the releases count alone.
async fn find<R: Runtime>(app: &AppHandle<R>, restart: bool, rc: bool) -> Result<Option<Update>, String> {
    let releases = manifest_url();
    let found = updater(app, restart, &releases)?.check().await.map_err(|e| e.to_string())?;
    if !rc {
        return Ok(found);
    }
    let candidate = match updater(app, restart, &rc_url(&releases)) {
        Ok(u) => u.check().await.ok().flatten(),
        Err(_) => None,
    };
    Ok(match (found, candidate) {
        (Some(f), Some(c)) => Some(if newer(&c.version, &f.version) { c } else { f }),
        (f, c) => f.or(c),
    })
}

/// Whether version `a` is newer than `b`; a release candidate (1.9.3-rc.1) is older than its
/// final release, as in the updater plugin.
fn newer(a: &str, b: &str) -> bool {
    let parse = |v: &str| semver::Version::parse(v.trim_start_matches('v')).ok();
    matches!((parse(a), parse(b)), (Some(a), Some(b)) if a > b)
}

fn info_of(update: &Update) -> Info {
    Info {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
        date: update.date.map(|d| d.to_string()).unwrap_or_default(),
    }
}

#[tauri::command]
pub fn update_kind() -> String {
    kind().into()
}

/// The newer version on the server, if there is one.
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>, rc: bool) -> Result<Option<Info>, String> {
    match kind() {
        "auto" => {
            let found = find(&app, true, rc).await?;
            Ok(found.as_ref().map(info_of))
        }
        "manual" => tauri::async_runtime::spawn_blocking(|| {
            let agent = crate::http_agent(15, 30);
            let text = agent
                .get(&format!("{}?t={}", manifest_url(), std::process::id()))
                .set("User-Agent", crate::USER_AGENT)
                .call()
                .map_err(|e| e.to_string())?
                .into_string()
                .map_err(|e| e.to_string())?;
            let v: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            let version = v["version"].as_str().unwrap_or("").to_string();
            if !newer(&version, env!("CARGO_PKG_VERSION")) {
                return Ok(None);
            }
            Ok(Some(Info {
                version,
                notes: v["notes"].as_str().unwrap_or("").into(),
                date: v["pub_date"].as_str().unwrap_or("").into(),
            }))
        })
        .await
        .map_err(|e| e.to_string())?,
        _ => Ok(None),
    }
}

/// Downloads the new version (progress as "update-progress" events: [done, total]) and, where
/// that needs no one's attention, installs it. Answers "installed" or "ready" (to apply with
/// update_apply), or "none" when there is nothing newer after all.
#[tauri::command]
pub async fn update_download<R: Runtime>(app: AppHandle<R>, rc: bool) -> Result<String, String> {
    if kind() != "auto" {
        return Err("manual".into());
    }
    if let Some(r) = app.state::<Pending>().0.lock().unwrap().as_ref() {
        return Ok(if r.installed { "installed" } else { "ready" }.into());
    }
    let Some(update) = find(&app, true, rc).await? else {
        return Ok("none".into());
    };
    let mut done = 0u64;
    let mut last = 0u64;
    let h = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                done += chunk as u64;
                // about every 256 kB
                if done - last >= 256 * 1024 || Some(done) == total {
                    last = done;
                    let _ = h.emit("update-progress", (done, total.unwrap_or(0)));
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    let mut installed = false;
    if !cfg!(target_os = "windows") && !deb() {
        update.install(&bytes).map_err(|e| e.to_string())?;
        installed = true;
    }
    *app.state::<Pending>().0.lock().unwrap() = Some(Ready { update, bytes, installed, rc });
    Ok(if installed { "installed" } else { "ready" }.into())
}

/// Forgets a downloaded version that is not installed yet (release candidates switched off).
#[tauri::command]
pub fn update_discard<R: Runtime>(app: AppHandle<R>) {
    let state = app.state::<Pending>();
    let mut lock = state.0.lock().unwrap();
    if lock.as_ref().is_some_and(|r| !r.installed) {
        *lock = None;
    }
}

/// Puts the downloaded version in place and starts it. On Windows the installer takes over
/// (the app quits, the installer starts the new one).
#[tauri::command]
pub fn update_apply<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let state = app.state::<Pending>();
    let mut lock = state.0.lock().unwrap();
    let Some(r) = lock.as_mut() else {
        return Err("nothing downloaded".into());
    };
    if !r.installed {
        r.update.install(&r.bytes).map_err(|e| e.to_string())?;
        r.installed = true;
    }
    drop(lock);
    app.restart();
}

/// The app is quitting: a downloaded Windows update is installed now, without starting the app
/// again afterwards.
pub fn on_exit<R: Runtime>(app: &AppHandle<R>) {
    if !cfg!(target_os = "windows") {
        return;
    }
    let state = app.state::<Pending>();
    let Some(r) = state.0.lock().unwrap().take() else {
        return;
    };
    if r.installed {
        return;
    }
    // the same release, from an updater that does not restart the app
    let found = tauri::async_runtime::block_on(find(app, false, r.rc)).ok().flatten();
    if let Some(u) = found.filter(|u| u.version == r.update.version) {
        let _ = u.install(&r.bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::{newer, rc_url, MANIFEST};

    #[test]
    fn candidates_have_a_manifest_of_their_own() {
        assert_eq!(rc_url(MANIFEST), "https://sampl.cz/modmelo/downloads/rc.json");
    }

    #[test]
    fn release_candidates_are_older_than_the_release() {
        assert!(newer("1.9.3", "1.9.3-rc.1"));
        assert!(newer("1.9.3-rc.10", "1.9.3-rc.2"));
        assert!(newer("1.9.3-rc.1", "1.9.2"));
        assert!(newer("1.9.10", "1.9.9"));
        assert!(!newer("1.9.3-rc.1", "1.9.3"));
        assert!(!newer("1.9.3", "1.9.3"));
        assert!(!newer("1.9.2", "1.9.3-rc.1"));
        assert!(!newer("", "1.9.3"));
    }
}
