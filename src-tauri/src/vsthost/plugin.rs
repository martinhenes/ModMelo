//! Loading a .vst3 bundle and running one of its audio effects.
//!
//! A module (the plug-in's library) stays loaded until the host process ends: unloading
//! plug-in code is a common source of crashes and saves little here.

use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use vst3::Steinberg::Vst::*;
use vst3::Steinberg::*;
use vst3::{ComPtr, ComWrapper};

use super::com::*;

pub struct Module {
    _lib: libloading::Library,
    pub factory: ComPtr<IPluginFactory>,
}

// The factory is only used from the main thread; the map that keeps modules is shared
unsafe impl Send for Module {}
unsafe impl Sync for Module {}

fn modules() -> &'static Mutex<HashMap<PathBuf, Arc<Module>>> {
    static M: OnceLock<Mutex<HashMap<PathBuf, Arc<Module>>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The library inside a .vst3 bundle (or the file itself: older Windows plug-ins)
fn binary_of(bundle: &Path) -> Result<PathBuf, String> {
    if bundle.is_file() {
        return Ok(bundle.to_path_buf());
    }
    let contents = bundle.join("Contents");
    #[cfg(target_os = "macos")]
    let dirs = ["MacOS"];
    #[cfg(target_os = "windows")]
    let dirs = if cfg!(target_arch = "aarch64") { ["arm64-win", "arm64x-win", "arm64ec-win"] } else { ["x86_64-win", "x86_64-win", "x86_64-win"] };
    #[cfg(target_os = "linux")]
    let dirs = if cfg!(target_arch = "aarch64") { ["aarch64-linux"] } else { ["x86_64-linux"] };
    for d in dirs {
        let dir = contents.join(d);
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let stem = bundle.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
        files.sort();
        // the library named like the bundle first
        if let Some(p) = files.iter().find(|p| p.file_stem().map(|s| s.to_string_lossy() == stem).unwrap_or(false)) {
            return Ok(p.clone());
        }
        #[cfg(target_os = "linux")]
        files.retain(|p| p.extension().map(|e| e == "so").unwrap_or(false));
        if let Some(p) = files.into_iter().next() {
            return Ok(p);
        }
    }
    Err("no library for this system in the bundle".into())
}

#[cfg(target_os = "macos")]
unsafe fn enter(lib: &libloading::Library, bundle: &Path, _handle: *mut c_void) -> bool {
    use core_foundation_sys::bundle::CFBundleCreate;
    use core_foundation_sys::url::CFURLCreateFromFileSystemRepresentation;
    let p = bundle.to_string_lossy();
    let url = CFURLCreateFromFileSystemRepresentation(std::ptr::null(), p.as_ptr(), p.len() as isize, 1);
    let b = if url.is_null() { std::ptr::null_mut() } else { CFBundleCreate(std::ptr::null(), url) };
    for name in [&b"bundleEntry\0"[..], &b"BundleEntry\0"[..]] {
        if let Ok(f) = lib.get::<unsafe extern "C" fn(*mut c_void) -> bool>(name) {
            return f(b as *mut c_void);
        }
    }
    true
}

#[cfg(target_os = "windows")]
unsafe fn enter(lib: &libloading::Library, _bundle: &Path, _handle: *mut c_void) -> bool {
    match lib.get::<unsafe extern "system" fn() -> bool>(b"InitDll\0") {
        Ok(f) => f(),
        Err(_) => true,
    }
}

#[cfg(target_os = "linux")]
unsafe fn enter(lib: &libloading::Library, _bundle: &Path, handle: *mut c_void) -> bool {
    match lib.get::<unsafe extern "C" fn(*mut c_void) -> bool>(b"ModuleEntry\0") {
        Ok(f) => f(handle),
        Err(_) => true,
    }
}

/// Opens the library; on Linux also gives the handle dlopen returned (ModuleEntry wants it)
#[cfg(target_os = "linux")]
unsafe fn open_lib(bin: &Path) -> Result<(libloading::Library, *mut c_void), String> {
    let l = libloading::os::unix::Library::new(bin).map_err(|e| format!("cannot load: {e}"))?;
    let h = l.into_raw();
    Ok((libloading::os::unix::Library::from_raw(h).into(), h))
}

#[cfg(not(target_os = "linux"))]
unsafe fn open_lib(bin: &Path) -> Result<(libloading::Library, *mut c_void), String> {
    Ok((libloading::Library::new(bin).map_err(|e| format!("cannot load: {e}"))?, std::ptr::null_mut()))
}

pub fn load_module(bundle: &Path) -> Result<Arc<Module>, String> {
    let key = bundle.to_path_buf();
    if let Some(m) = modules().lock().unwrap().get(&key) {
        return Ok(m.clone());
    }
    let bin = binary_of(bundle)?;
    unsafe {
        let (lib, handle) = open_lib(&bin)?;
        if !enter(&lib, bundle, handle) {
            return Err("the plug-in refused to start".into());
        }
        let get: libloading::Symbol<unsafe extern "system" fn() -> *mut IPluginFactory> =
            lib.get(b"GetPluginFactory\0").map_err(|_| "not a VST3 plug-in".to_string())?;
        let factory = ComPtr::from_raw(get()).ok_or("the plug-in has no factory")?;
        let m = Arc::new(Module { _lib: lib, factory });
        modules().lock().unwrap().insert(key, m.clone());
        Ok(m)
    }
}

/// The plug-in's audio effects: (class id, name, sub-categories)
pub fn effect_classes(m: &Module) -> Vec<(TUID, String, String)> {
    let mut out = Vec::new();
    unsafe {
        let f2 = m.factory.cast::<IPluginFactory2>();
        let n = m.factory.countClasses();
        for i in 0..n {
            let mut info: PClassInfo = std::mem::zeroed();
            if m.factory.getClassInfo(i, &mut info) != kResultOk {
                continue;
            }
            if cstr_field(&info.category) != "Audio Module Class" {
                continue;
            }
            let mut subs = String::new();
            if let Some(f2) = &f2 {
                let mut i2: PClassInfo2 = std::mem::zeroed();
                if f2.getClassInfo2(i, &mut i2) == kResultOk {
                    subs = cstr_field(&i2.subCategories);
                }
            }
            out.push((info.cid, cstr_field(&info.name), subs));
        }
    }
    // effects before instruments and anything else
    out.sort_by_key(|(_, _, s)| if s.contains("Fx") { 0 } else if s.contains("Instrument") { 2 } else { 1 });
    out
}

pub fn vendor_of(m: &Module) -> String {
    unsafe {
        let mut fi: PFactoryInfo = std::mem::zeroed();
        if m.factory.getFactoryInfo(&mut fi) == kResultOk {
            return cstr_field(&fi.vendor);
        }
    }
    String::new()
}

// ---------------------------------------------------------------------------
// An instance of an effect
// ---------------------------------------------------------------------------
pub struct ParamInfo {
    pub id: u32,
    pub name: String,
    pub units: String,
    pub steps: i32,
    pub def: f64,
    pub flags: i32,
}

pub struct Instance {
    pub name: String,
    pub vendor: String,
    pub comp: ComPtr<IComponent>,
    pub proc_: ComPtr<IAudioProcessor>,
    pub ctrl: Option<ComPtr<IEditController>>,
    conns: Option<(ComPtr<IConnectionPoint>, ComPtr<IConnectionPoint>)>,
    _host: ComWrapper<HostApp>,
    _handler: Option<ComWrapper<Handler>>,
    pub pending: Arc<Mutex<Vec<(u32, f64)>>>,
    pub sample_rate: f64,
    processing: bool,
    in_ch: Vec<i32>,
    out_ch: Vec<i32>,
    // scratch buffers for process()
    ins: Vec<Vec<f32>>,
    outs: Vec<Vec<f32>>,
    _module: Arc<Module>,
}

unsafe impl Send for Instance {}

pub const MAX_BLOCK: usize = 1024;

impl Instance {
    pub fn create(bundle: &Path, slot: u32, sink: EventSink, sample_rate: f64) -> Result<Instance, String> {
        let module = load_module(bundle)?;
        let classes = effect_classes(&module);
        let (cid, name, _) = classes.into_iter().next().ok_or("the plug-in has no audio effect")?;
        let vendor = vendor_of(&module);
        unsafe {
            let host = ComWrapper::new(HostApp);
            let host_ptr = host.as_com_ref::<IHostApplication>().ok_or("host")?.as_ptr() as *mut FUnknown;

            let mut obj: *mut c_void = std::ptr::null_mut();
            let iid = IComponent::IID_TUID();
            if module.factory.createInstance(cid.as_ptr(), iid.as_ptr(), &mut obj) != kResultOk || obj.is_null() {
                return Err("the plug-in could not be created".into());
            }
            let comp = ComPtr::from_raw(obj as *mut IComponent).ok_or("component")?;
            if comp.initialize(host_ptr) != kResultOk {
                return Err("the plug-in could not start".into());
            }
            let proc_ = comp.cast::<IAudioProcessor>().ok_or("not an audio processor")?;

            // The controller: the component itself, or a class of its own
            let mut ctrl = comp.cast::<IEditController>();
            let mut separate = false;
            if ctrl.is_none() {
                let mut ccid: TUID = [0; 16];
                if comp.getControllerClassId(&mut ccid) == kResultOk && ccid != [0; 16] {
                    let mut o: *mut c_void = std::ptr::null_mut();
                    let iid = IEditController::IID_TUID();
                    if module.factory.createInstance(ccid.as_ptr(), iid.as_ptr(), &mut o) == kResultOk && !o.is_null() {
                        if let Some(c) = ComPtr::from_raw(o as *mut IEditController) {
                            if c.initialize(host_ptr) == kResultOk {
                                ctrl = Some(c);
                                separate = true;
                            }
                        }
                    }
                }
            }
            // Separate processor and controller talk through connection points
            let mut conns = None;
            if separate {
                if let (Some(a), Some(b)) = (comp.cast::<IConnectionPoint>(), ctrl.as_ref().and_then(|c| c.cast::<IConnectionPoint>())) {
                    a.connect(b.as_ptr());
                    b.connect(a.as_ptr());
                    conns = Some((a, b));
                }
            }
            let pending = Arc::new(Mutex::new(Vec::new()));
            let mut handler = None;
            if let Some(c) = &ctrl {
                // the controller starts from the processor's state
                let s = Stream::from_bytes(Vec::new());
                let sp = s.as_com_ref::<IBStream>().unwrap().as_ptr();
                if comp.getState(sp) == kResultOk {
                    let r = Stream::from_bytes(s.bytes());
                    c.setComponentState(r.as_com_ref::<IBStream>().unwrap().as_ptr());
                }
                let h = ComWrapper::new(Handler { slot, sink, pending: pending.clone() });
                c.setComponentHandler(h.as_com_ref::<IComponentHandler>().unwrap().as_ptr());
                handler = Some(h);
            }

            let mut inst = Instance {
                name,
                vendor,
                comp,
                proc_,
                ctrl,
                conns,
                _host: host,
                _handler: handler,
                pending,
                sample_rate,
                processing: false,
                in_ch: Vec::new(),
                out_ch: Vec::new(),
                ins: Vec::new(),
                outs: Vec::new(),
                _module: module,
            };
            inst.setup_buses()?;
            inst.activate(sample_rate)?;
            Ok(inst)
        }
    }

    unsafe fn setup_buses(&mut self) -> Result<(), String> {
        let audio = MediaTypes_::kAudio as MediaType;
        let n_in = self.comp.getBusCount(audio, BusDirections_::kInput as BusDirection);
        let n_out = self.comp.getBusCount(audio, BusDirections_::kOutput as BusDirection);
        if n_out < 1 {
            return Err("the plug-in has no audio output".into());
        }
        // stereo on the main buses; the plug-in may refuse, then it keeps its own layout
        let mut ins: Vec<SpeakerArrangement> = (0..n_in).map(|_| SpeakerArr::kStereo).collect();
        let mut outs: Vec<SpeakerArrangement> = (0..n_out).map(|_| SpeakerArr::kStereo).collect();
        self.proc_.setBusArrangements(ins.as_mut_ptr(), n_in, outs.as_mut_ptr(), n_out);
        self.in_ch.clear();
        self.out_ch.clear();
        for (dir, n, chans) in [(BusDirections_::kInput, n_in, &mut self.in_ch), (BusDirections_::kOutput, n_out, &mut self.out_ch)] {
            for i in 0..n {
                let mut arr: SpeakerArrangement = 0;
                let c = if self.proc_.getBusArrangement(dir as BusDirection, i, &mut arr) == kResultOk {
                    arr.count_ones() as i32
                } else {
                    let mut bi: BusInfo = std::mem::zeroed();
                    if self.comp.getBusInfo(audio, dir as BusDirection, i, &mut bi) == kResultOk { bi.channelCount } else { 2 }
                };
                // only the main bus is used; side chains get silence
                self.comp.activateBus(audio, dir as BusDirection, i, if i == 0 { 1 } else { 0 });
                chans.push(c.max(0));
            }
        }
        Ok(())
    }

    pub fn activate(&mut self, sample_rate: f64) -> Result<(), String> {
        unsafe {
            let mut setup = ProcessSetup {
                processMode: ProcessModes_::kRealtime as i32,
                symbolicSampleSize: SymbolicSampleSizes_::kSample32 as i32,
                maxSamplesPerBlock: MAX_BLOCK as i32,
                sampleRate: sample_rate,
            };
            if self.proc_.setupProcessing(&mut setup) != kResultOk {
                return Err("the plug-in does not run at this sample rate".into());
            }
            self.comp.setActive(1);
        }
        self.sample_rate = sample_rate;
        self.processing = false;
        let total_in: i32 = self.in_ch.iter().sum();
        let total_out: i32 = self.out_ch.iter().sum();
        self.ins = (0..total_in.max(0)).map(|_| vec![0.0; MAX_BLOCK]).collect();
        self.outs = (0..total_out.max(0)).map(|_| vec![0.0; MAX_BLOCK]).collect();
        Ok(())
    }

    pub fn deactivate(&mut self) {
        unsafe {
            if self.processing {
                self.proc_.setProcessing(0);
                self.processing = false;
            }
            self.comp.setActive(0);
        }
    }

    pub fn set_sample_rate(&mut self, sr: f64) -> Result<(), String> {
        if (sr - self.sample_rate).abs() < 0.5 {
            return Ok(());
        }
        self.deactivate();
        self.activate(sr)
    }

    /// Runs the plug-in on one block of stereo audio, in place
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = l.len().min(r.len()).min(MAX_BLOCK);
        unsafe {
            if !self.processing {
                self.proc_.setProcessing(1);
                self.processing = true;
            }
            // input: the main bus gets the music (mono plug-ins get the mix), the rest silence
            let mut k = 0;
            for (b, &c) in self.in_ch.iter().enumerate() {
                for ch in 0..c as usize {
                    let buf = &mut self.ins[k];
                    if b == 0 && c == 1 {
                        for i in 0..n {
                            buf[i] = 0.5 * (l[i] + r[i]);
                        }
                    } else if b == 0 && ch < 2 {
                        buf[..n].copy_from_slice(if ch == 0 { &l[..n] } else { &r[..n] });
                    } else {
                        buf[..n].fill(0.0);
                    }
                    k += 1;
                }
            }
            for o in self.outs.iter_mut() {
                o[..n].fill(0.0);
            }
            let mut in_ptrs: Vec<*mut f32> = self.ins.iter_mut().map(|v| v.as_mut_ptr()).collect();
            let mut out_ptrs: Vec<*mut f32> = self.outs.iter_mut().map(|v| v.as_mut_ptr()).collect();
            let mut in_bufs = Vec::new();
            let mut off = 0usize;
            for &c in &self.in_ch {
                in_bufs.push(AudioBusBuffers {
                    numChannels: c,
                    silenceFlags: 0,
                    __field0: AudioBusBuffers__type0 { channelBuffers32: in_ptrs.as_mut_ptr().add(off) },
                });
                off += c as usize;
            }
            let mut out_bufs = Vec::new();
            off = 0;
            for &c in &self.out_ch {
                out_bufs.push(AudioBusBuffers {
                    numChannels: c,
                    silenceFlags: 0,
                    __field0: AudioBusBuffers__type0 { channelBuffers32: out_ptrs.as_mut_ptr().add(off) },
                });
                off += c as usize;
            }
            let changes: Vec<(u32, f64)> = std::mem::take(&mut *self.pending.lock().unwrap());
            let input_changes = if changes.is_empty() { None } else { Some(ParamChanges::with(&changes)) };
            let output_changes = ComWrapper::new(ParamChanges::default());
            let mut data = ProcessData {
                processMode: ProcessModes_::kRealtime as i32,
                symbolicSampleSize: SymbolicSampleSizes_::kSample32 as i32,
                numSamples: n as i32,
                numInputs: in_bufs.len() as i32,
                numOutputs: out_bufs.len() as i32,
                inputs: if in_bufs.is_empty() { std::ptr::null_mut() } else { in_bufs.as_mut_ptr() },
                outputs: out_bufs.as_mut_ptr(),
                inputParameterChanges: input_changes
                    .as_ref()
                    .and_then(|c| c.as_com_ref::<IParameterChanges>())
                    .map(|r| r.as_ptr())
                    .unwrap_or(std::ptr::null_mut()),
                outputParameterChanges: output_changes.as_com_ref::<IParameterChanges>().map(|r| r.as_ptr()).unwrap_or(std::ptr::null_mut()),
                inputEvents: std::ptr::null_mut(),
                outputEvents: std::ptr::null_mut(),
                processContext: std::ptr::null_mut(),
            };
            if self.proc_.process(&mut data) != kResultOk {
                return; // leaves the music as it came
            }
            // output: the main bus back into l / r
            let c = self.out_ch.first().copied().unwrap_or(0);
            if c >= 2 {
                l[..n].copy_from_slice(&self.outs[0][..n]);
                r[..n].copy_from_slice(&self.outs[1][..n]);
            } else if c == 1 {
                l[..n].copy_from_slice(&self.outs[0][..n]);
                r[..n].copy_from_slice(&self.outs[0][..n]);
            }
        }
    }

    pub fn params(&self) -> Vec<(ParamInfo, f64, String)> {
        let mut out = Vec::new();
        let Some(c) = &self.ctrl else { return out };
        unsafe {
            let n = c.getParameterCount().min(512);
            for i in 0..n {
                let mut pi: ParameterInfo = std::mem::zeroed();
                if c.getParameterInfo(i, &mut pi) != kResultOk {
                    continue;
                }
                let v = c.getParamNormalized(pi.id);
                out.push((
                    ParamInfo {
                        id: pi.id,
                        name: utf16_to_string(&pi.title),
                        units: utf16_to_string(&pi.units),
                        steps: pi.stepCount,
                        def: pi.defaultNormalizedValue,
                        flags: pi.flags,
                    },
                    v,
                    self.param_text(pi.id, v),
                ));
            }
        }
        out
    }

    pub fn param_text(&self, id: u32, v: f64) -> String {
        let Some(c) = &self.ctrl else { return String::new() };
        unsafe {
            let mut s: String128 = [0; 128];
            if c.getParamStringByValue(id, v, &mut s) == kResultOk {
                return utf16_to_string(&s);
            }
        }
        format!("{:.2}", v)
    }

    /// From our own controls: the controller shows it, the processor gets it next block
    pub fn set_param(&self, id: u32, v: f64) {
        if let Some(c) = &self.ctrl {
            unsafe {
                c.setParamNormalized(id, v);
            }
        }
        self.pending.lock().unwrap().push((id, v));
    }

    pub fn get_state(&self) -> (Vec<u8>, Vec<u8>) {
        unsafe {
            let s = Stream::from_bytes(Vec::new());
            self.comp.getState(s.as_com_ref::<IBStream>().unwrap().as_ptr());
            let e = Stream::from_bytes(Vec::new());
            if let Some(c) = &self.ctrl {
                c.getState(e.as_com_ref::<IBStream>().unwrap().as_ptr());
            }
            (s.bytes(), e.bytes())
        }
    }

    pub fn set_state(&self, comp_state: Vec<u8>, ctrl_state: Vec<u8>) {
        unsafe {
            if !comp_state.is_empty() {
                let s = Stream::from_bytes(comp_state.clone());
                self.comp.setState(s.as_com_ref::<IBStream>().unwrap().as_ptr());
                if let Some(c) = &self.ctrl {
                    let s2 = Stream::from_bytes(comp_state);
                    c.setComponentState(s2.as_com_ref::<IBStream>().unwrap().as_ptr());
                }
            }
            if !ctrl_state.is_empty() {
                if let Some(c) = &self.ctrl {
                    let s = Stream::from_bytes(ctrl_state);
                    c.setState(s.as_com_ref::<IBStream>().unwrap().as_ptr());
                }
            }
        }
    }

    pub fn create_view(&self) -> Option<ComPtr<IPlugView>> {
        let c = self.ctrl.as_ref()?;
        unsafe { ComPtr::from_raw(c.createView(b"editor\0".as_ptr() as *const _)) }
    }

    pub fn terminate(mut self) {
        self.deactivate();
        unsafe {
            if let Some((a, b)) = self.conns.take() {
                a.disconnect(b.as_ptr());
                b.disconnect(a.as_ptr());
            }
            if let Some(c) = &self.ctrl {
                c.setComponentHandler(std::ptr::null_mut());
                if c.cast::<IComponent>().is_none() {
                    c.terminate();
                }
            }
            self.comp.terminate();
        }
    }
}

/// Folders where the system keeps VST3 plug-ins
pub fn scan() -> Vec<(String, String)> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    {
        dirs.push("/Library/Audio/Plug-Ins/VST3".into());
        if let Some(h) = &home {
            dirs.push(h.join("Library/Audio/Plug-Ins/VST3"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(c) = std::env::var_os("COMMONPROGRAMFILES") {
            dirs.push(PathBuf::from(c).join("VST3"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(l).join("Programs").join("Common").join("VST3"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(h) = &home {
            dirs.push(h.join(".vst3"));
        }
        dirs.push("/usr/lib/vst3".into());
        dirs.push("/usr/local/lib/vst3".into());
    }
    let _ = &home;
    let mut out = Vec::new();
    fn walk(dir: &Path, depth: u32, out: &mut Vec<(String, String)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().map(|x| x.eq_ignore_ascii_case("vst3")).unwrap_or(false) {
                let name = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                out.push((p.to_string_lossy().into_owned(), name));
            } else if p.is_dir() && depth < 3 {
                walk(&p, depth + 1, out);
            }
        }
    }
    for d in dirs {
        walk(&d, 0, &mut out);
    }
    out.sort_by(|a, b| a.1.to_lowercase().cmp(&b.1.to_lowercase()));
    out.dedup_by(|a, b| a.0 == b.0);
    out
}
