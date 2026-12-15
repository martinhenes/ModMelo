//! The host process's main thread: plug-ins create and use their controllers and windows
//! there. Other threads hand it work with `on_main`.
//!
//! Editors (the plug-in's own window): macOS (NSView) and Windows (HWND). On Linux a plug-in
//! window needs an X11 run loop of the host; there ModMelo shows the parameters as knobs only.

use std::sync::mpsc;

pub type Job = Box<dyn FnOnce() + Send + 'static>;

/// Runs `f` on the main thread and waits for its result
pub fn on_main<R: Send + 'static>(f: impl FnOnce() -> R + Send + 'static) -> R {
    let (tx, rx) = mpsc::sync_channel(1);
    post(Box::new(move || {
        let _ = tx.send(f());
    }));
    rx.recv().expect("main thread gone")
}

pub const EDITOR_SUPPORTED: bool = cfg!(any(target_os = "macos", target_os = "windows"));

// ---------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------
#[cfg(target_os = "macos")]
mod imp {
    use super::Job;
    use objc2::rc::Retained;
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::ffi::c_void;

    pub fn post(job: Job) {
        dispatch2::DispatchQueue::main().exec_async(job);
    }

    /// Runs the application loop (never returns); `start` runs on another thread
    pub fn run(start: impl FnOnce() + Send + 'static) -> ! {
        let mtm = MainThreadMarker::new().expect("main thread");
        let app = NSApplication::sharedApplication(mtm);
        // No Dock icon and no menu bar of its own; its windows still come to the front
        app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        std::thread::spawn(start);
        app.run();
        std::process::exit(0)
    }

    pub struct Window(Retained<NSWindow>);

    impl Window {
        pub fn new(title: &str, w: i32, h: i32) -> Option<Window> {
            let mtm = MainThreadMarker::new()?;
            let rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(w.max(80) as f64, h.max(40) as f64));
            let style = NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Miniaturizable;
            let win = unsafe {
                NSWindow::initWithContentRect_styleMask_backing_defer(NSWindow::alloc(mtm), rect, style, NSBackingStoreType::Buffered, false)
            };
            unsafe { win.setReleasedWhenClosed(false) };
            win.setTitle(&NSString::from_str(title));
            win.center();
            Some(Window(win))
        }

        pub fn handle(&self) -> *mut c_void {
            match self.0.contentView() {
                Some(v) => Retained::as_ptr(&v) as *mut c_void,
                None => std::ptr::null_mut(),
            }
        }

        pub fn show(&self) {
            self.0.makeKeyAndOrderFront(None);
            if let Some(mtm) = MainThreadMarker::new() {
                #[allow(deprecated)]
                NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
            }
        }

        pub fn resize(&self, w: i32, h: i32) {
            self.0.setContentSize(NSSize::new(w as f64, h as f64));
        }

        /// False once the user closed it
        pub fn is_open(&self) -> bool {
            self.0.isVisible() || self.0.isMiniaturized()
        }

        pub fn close(&self) {
            self.0.close();
        }

        pub fn scale(&self) -> f64 {
            1.0 // NSView sizes are in points: plug-ins scale themselves
        }

        /// Height of the primary screen: Cocoa counts y up from its bottom, the page from its top
        fn primary_height() -> f64 {
            MainThreadMarker::new()
                .and_then(|mtm| objc2_app_kit::NSScreen::screens(mtm).firstObject())
                .map(|s| s.frame().size.height)
                .unwrap_or(0.0)
        }

        /// Top left corner in screen points, y down from the top of the primary screen; kept
        /// inside the visible area of the screen it lands on
        pub fn set_top_left(&self, x: f64, y: f64) {
            let ph = Self::primary_height();
            let size = self.0.frame().size;
            let (mut cx, mut cy) = (x, ph - y); // Cocoa: the top left corner, y up
            if let Some(mtm) = MainThreadMarker::new() {
                let screens = objc2_app_kit::NSScreen::screens(mtm);
                let mut best: Option<NSRect> = None;
                for s in screens.iter() {
                    let f = s.frame();
                    let inside = cx >= f.origin.x && cx < f.origin.x + f.size.width && cy > f.origin.y && cy <= f.origin.y + f.size.height;
                    if inside || best.is_none() {
                        best = Some(s.visibleFrame());
                        if inside {
                            break;
                        }
                    }
                }
                if let Some(v) = best {
                    cx = cx.min(v.origin.x + v.size.width - size.width).max(v.origin.x);
                    cy = cy.max(v.origin.y + size.height).min(v.origin.y + v.size.height);
                }
            }
            self.0.setFrameTopLeftPoint(NSPoint::new(cx, cy));
        }

        pub fn top_left(&self) -> (f64, f64) {
            let f = self.0.frame();
            (f.origin.x, Self::primary_height() - (f.origin.y + f.size.height))
        }

        /// Stays above other windows (the player's included: it is another process)
        pub fn set_floating(&self) {
            self.0.setLevel(3); // NSFloatingWindowLevel
        }
    }

    pub const PLATFORM: &[u8] = b"NSView\0";
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------
#[cfg(target_os = "windows")]
mod imp {
    use super::Job;
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::*;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::HiDpi::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    const WM_JOB: u32 = WM_APP + 1;
    struct H(HWND);
    unsafe impl Send for H {}
    unsafe impl Sync for H {}
    static MSG_WIN: OnceLock<H> = OnceLock::new();

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn msg_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if msg == WM_JOB {
            let job: Box<Job> = Box::from_raw(lp as *mut Job);
            (*job)();
            return 0;
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }

    unsafe extern "system" fn editor_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if msg == WM_CLOSE {
            // only hidden: the host notices and detaches the plug-in's view first
            ShowWindow(hwnd, SW_HIDE);
            return 0;
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }

    pub fn post(job: Job) {
        let hwnd = MSG_WIN.get().expect("message window").0;
        let p = Box::into_raw(Box::new(job));
        unsafe {
            PostMessageW(hwnd, WM_JOB, 0, p as LPARAM);
        }
    }

    pub fn run(start: impl FnOnce() + Send + 'static) -> ! {
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let inst = GetModuleHandleW(std::ptr::null());
            let cls = wide("ModMeloVstJobs");
            let mut wc: WNDCLASSW = std::mem::zeroed();
            wc.lpfnWndProc = Some(msg_proc);
            wc.hInstance = inst;
            wc.lpszClassName = cls.as_ptr();
            RegisterClassW(&wc);
            let ecls = wide("ModMeloVstEditor");
            let mut ec: WNDCLASSW = std::mem::zeroed();
            ec.lpfnWndProc = Some(editor_proc);
            ec.hInstance = inst;
            ec.lpszClassName = ecls.as_ptr();
            ec.hCursor = LoadCursorW(std::ptr::null_mut(), IDC_ARROW);
            RegisterClassW(&ec);
            let hwnd = CreateWindowExW(0, cls.as_ptr(), cls.as_ptr(), 0, 0, 0, 0, 0, HWND_MESSAGE, std::ptr::null_mut(), inst, std::ptr::null());
            let _ = MSG_WIN.set(H(hwnd));
            std::thread::spawn(start);
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        std::process::exit(0)
    }

    pub struct Window(HWND);

    const STYLE: u32 = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;

    impl Window {
        pub fn new(title: &str, w: i32, h: i32) -> Option<Window> {
            unsafe {
                let t = wide(title);
                let cls = wide("ModMeloVstEditor");
                let mut r = RECT { left: 0, top: 0, right: w.max(80), bottom: h.max(40) };
                AdjustWindowRectEx(&mut r, STYLE, 0, 0);
                let hwnd = CreateWindowExW(
                    0,
                    cls.as_ptr(),
                    t.as_ptr(),
                    STYLE,
                    CW_USEDEFAULT,
                    CW_USEDEFAULT,
                    r.right - r.left,
                    r.bottom - r.top,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    GetModuleHandleW(std::ptr::null()),
                    std::ptr::null(),
                );
                if hwnd.is_null() {
                    None
                } else {
                    Some(Window(hwnd))
                }
            }
        }

        pub fn handle(&self) -> *mut c_void {
            self.0 as *mut c_void
        }

        pub fn show(&self) {
            unsafe {
                ShowWindow(self.0, SW_SHOWNORMAL);
                SetForegroundWindow(self.0);
            }
        }

        pub fn resize(&self, w: i32, h: i32) {
            unsafe {
                let mut r = RECT { left: 0, top: 0, right: w, bottom: h };
                AdjustWindowRectEx(&mut r, STYLE, 0, 0);
                SetWindowPos(self.0, std::ptr::null_mut(), 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
        }

        pub fn is_open(&self) -> bool {
            unsafe { IsWindowVisible(self.0) != 0 || IsIconic(self.0) != 0 }
        }

        pub fn close(&self) {
            unsafe {
                DestroyWindow(self.0);
            }
        }

        pub fn scale(&self) -> f64 {
            unsafe { GetDpiForWindow(self.0) as f64 / 96.0 }
        }

        /// Top left corner in screen pixels, kept inside the work area of the nearest monitor
        pub fn set_top_left(&self, x: f64, y: f64) {
            use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
            unsafe {
                let mut w: RECT = std::mem::zeroed();
                GetWindowRect(self.0, &mut w);
                let (ww, wh) = (w.right - w.left, w.bottom - w.top);
                let (mut nx, mut ny) = (x as i32, y as i32);
                let mon = MonitorFromPoint(POINT { x: nx, y: ny }, MONITOR_DEFAULTTONEAREST);
                let mut mi: MONITORINFO = std::mem::zeroed();
                mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(mon, &mut mi) != 0 {
                    let a = mi.rcWork;
                    nx = nx.min(a.right - ww).max(a.left);
                    ny = ny.min(a.bottom - wh).max(a.top);
                }
                SetWindowPos(self.0, std::ptr::null_mut(), nx, ny, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
        }

        pub fn top_left(&self) -> (f64, f64) {
            unsafe {
                let mut r: RECT = std::mem::zeroed();
                GetWindowRect(self.0, &mut r);
                (r.left as f64, r.top as f64)
            }
        }

        pub fn set_floating(&self) {
            unsafe {
                SetWindowPos(self.0, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
            }
        }
    }

    pub const PLATFORM: &[u8] = b"HWND\0";
}

// ---------------------------------------------------------------------------
// Linux (and anything else): a plain job loop, no editors
// ---------------------------------------------------------------------------
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod imp {
    use super::Job;
    use std::ffi::c_void;
    use std::sync::{mpsc, Mutex, OnceLock};

    static TX: OnceLock<Mutex<mpsc::Sender<Job>>> = OnceLock::new();

    pub fn post(job: Job) {
        let _ = TX.get().expect("job loop").lock().unwrap().send(job);
    }

    pub fn run(start: impl FnOnce() + Send + 'static) -> ! {
        let (tx, rx) = mpsc::channel::<Job>();
        let _ = TX.set(Mutex::new(tx));
        std::thread::spawn(start);
        for job in rx {
            job();
        }
        std::process::exit(0)
    }

    pub struct Window;

    impl Window {
        pub fn new(_title: &str, _w: i32, _h: i32) -> Option<Window> {
            None
        }
        pub fn handle(&self) -> *mut c_void {
            std::ptr::null_mut()
        }
        pub fn show(&self) {}
        pub fn resize(&self, _w: i32, _h: i32) {}
        pub fn is_open(&self) -> bool {
            false
        }
        pub fn close(&self) {}
        pub fn scale(&self) -> f64 {
            1.0
        }
        pub fn set_top_left(&self, _x: f64, _y: f64) {}
        pub fn top_left(&self) -> (f64, f64) {
            (0.0, 0.0)
        }
        pub fn set_floating(&self) {}
    }

    pub const PLATFORM: &[u8] = b"\0";
}

pub use imp::{post, run, Window, PLATFORM};
