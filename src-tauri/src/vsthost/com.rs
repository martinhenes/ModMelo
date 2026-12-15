//! The COM objects a VST3 host hands to plug-ins: the host application (which also makes
//! messages and attribute lists for plug-ins that talk between their processor and their
//! controller), a memory stream for presets, parameter changes for process(), the component
//! handler (edits made in the plug-in's own window) and the plug frame (its window size).

use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr, CString};
use std::sync::{Arc, Mutex};

use vst3::Steinberg::Vst::*;
use vst3::Steinberg::*;
use vst3::{Class, ComWrapper, Interface};

pub fn utf16_to_string(s: &[TChar]) -> String {
    let len = s.iter().position(|&c| c == 0).unwrap_or(s.len());
    String::from_utf16_lossy(&s[..len].iter().map(|&c| c as u16).collect::<Vec<u16>>())
}

pub fn copy_wstring(src: &str, dst: &mut [TChar]) {
    let mut len = 0;
    for (s, d) in src.encode_utf16().zip(dst.iter_mut()) {
        *d = s as TChar;
        len += 1;
    }
    if len < dst.len() {
        dst[len] = 0;
    } else if let Some(last) = dst.last_mut() {
        *last = 0;
    }
}

pub fn cstr_field(s: &[c_char]) -> String {
    let bytes: Vec<u8> = s.iter().take_while(|&&c| c != 0).map(|&c| c as u8).collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

unsafe fn query<C: Class>(obj: &ComWrapper<C>, iid: *const TUID, out: *mut *mut c_void) -> tresult
where
    C::Interfaces: vst3::com_scrape_types::InterfaceList,
{
    match obj.to_com_ptr::<FUnknown>() {
        Some(p) => {
            let raw = p.as_ptr();
            ((*(*raw).vtbl).queryInterface)(raw, iid, out)
        }
        None => kNoInterface,
    }
}

// ---------------------------------------------------------------------------
// Host application
// ---------------------------------------------------------------------------
pub struct HostApp;

impl Class for HostApp {
    type Interfaces = (IHostApplication,);
}

impl IHostApplicationTrait for HostApp {
    unsafe fn getName(&self, name: *mut String128) -> tresult {
        copy_wstring("ModMelo", &mut *name);
        kResultOk
    }

    unsafe fn createInstance(&self, cid: *mut TUID, iid: *mut TUID, obj: *mut *mut c_void) -> tresult {
        let cid = *cid;
        if cid == IMessage::IID_TUID() {
            let m = ComWrapper::new(Message::default());
            return query(&m, iid, obj);
        }
        if cid == IAttributeList::IID_TUID() {
            let a = ComWrapper::new(AttrList::default());
            return query(&a, iid, obj);
        }
        *obj = std::ptr::null_mut();
        kNoInterface
    }
}

/// The IID of an interface as a TUID (the bindings keep it as a GUID)
pub trait IidTuid {
    #[allow(non_snake_case)]
    fn IID_TUID() -> TUID;
}

impl<I: Interface> IidTuid for I {
    fn IID_TUID() -> TUID {
        let g = I::IID;
        let mut t: TUID = [0; 16];
        for (d, s) in t.iter_mut().zip(g.iter()) {
            *d = *s as _; // c_char: i8 on most targets, u8 on Linux ARM
        }
        t
    }
}

// ---------------------------------------------------------------------------
// Messages and attribute lists
// ---------------------------------------------------------------------------
#[derive(Default)]
pub struct Message {
    id: Mutex<Option<CString>>,
    attrs: Mutex<Option<ComWrapper<AttrList>>>,
}

impl Class for Message {
    type Interfaces = (IMessage,);
}

impl IMessageTrait for Message {
    unsafe fn getMessageID(&self) -> FIDString {
        match &*self.id.lock().unwrap() {
            Some(s) => s.as_ptr(),
            None => std::ptr::null(),
        }
    }

    unsafe fn setMessageID(&self, id: FIDString) {
        *self.id.lock().unwrap() = if id.is_null() { None } else { Some(CStr::from_ptr(id).to_owned()) };
    }

    unsafe fn getAttributes(&self) -> *mut IAttributeList {
        let mut a = self.attrs.lock().unwrap();
        let list = a.get_or_insert_with(|| ComWrapper::new(AttrList::default()));
        // Not counted: the message keeps the list
        match list.as_com_ref::<IAttributeList>() {
            Some(r) => r.as_ptr(),
            None => std::ptr::null_mut(),
        }
    }
}

enum Attr {
    Int(i64),
    Float(f64),
    Str(Vec<TChar>),
    Bin(Vec<u8>),
}

#[derive(Default)]
pub struct AttrList {
    map: Mutex<HashMap<String, Attr>>,
}

impl Class for AttrList {
    type Interfaces = (IAttributeList,);
}

unsafe fn key(id: *const c_char) -> String {
    if id.is_null() {
        String::new()
    } else {
        CStr::from_ptr(id).to_string_lossy().into_owned()
    }
}

impl IAttributeListTrait for AttrList {
    unsafe fn setInt(&self, id: *const c_char, value: i64) -> tresult {
        self.map.lock().unwrap().insert(key(id), Attr::Int(value));
        kResultOk
    }

    unsafe fn getInt(&self, id: *const c_char, value: *mut i64) -> tresult {
        match self.map.lock().unwrap().get(&key(id)) {
            Some(Attr::Int(v)) => {
                *value = *v;
                kResultOk
            }
            _ => kResultFalse,
        }
    }

    unsafe fn setFloat(&self, id: *const c_char, value: f64) -> tresult {
        self.map.lock().unwrap().insert(key(id), Attr::Float(value));
        kResultOk
    }

    unsafe fn getFloat(&self, id: *const c_char, value: *mut f64) -> tresult {
        match self.map.lock().unwrap().get(&key(id)) {
            Some(Attr::Float(v)) => {
                *value = *v;
                kResultOk
            }
            _ => kResultFalse,
        }
    }

    unsafe fn setString(&self, id: *const c_char, string: *const TChar) -> tresult {
        let mut v = Vec::new();
        if !string.is_null() {
            let mut i = 0;
            while *string.add(i) != 0 {
                v.push(*string.add(i));
                i += 1;
            }
        }
        v.push(0);
        self.map.lock().unwrap().insert(key(id), Attr::Str(v));
        kResultOk
    }

    unsafe fn getString(&self, id: *const c_char, string: *mut TChar, size_in_bytes: u32) -> tresult {
        match self.map.lock().unwrap().get(&key(id)) {
            Some(Attr::Str(v)) => {
                let max = (size_in_bytes as usize) / std::mem::size_of::<TChar>();
                if max == 0 {
                    return kResultFalse;
                }
                let n = v.len().min(max);
                std::ptr::copy_nonoverlapping(v.as_ptr(), string, n);
                *string.add(n - 1) = 0;
                kResultOk
            }
            _ => kResultFalse,
        }
    }

    unsafe fn setBinary(&self, id: *const c_char, data: *const c_void, size: u32) -> tresult {
        let v = if data.is_null() { Vec::new() } else { std::slice::from_raw_parts(data as *const u8, size as usize).to_vec() };
        self.map.lock().unwrap().insert(key(id), Attr::Bin(v));
        kResultOk
    }

    unsafe fn getBinary(&self, id: *const c_char, data: *mut *const c_void, size: *mut u32) -> tresult {
        match self.map.lock().unwrap().get(&key(id)) {
            // The data stays where it is while the list lives
            Some(Attr::Bin(v)) => {
                *data = v.as_ptr() as *const c_void;
                *size = v.len() as u32;
                kResultOk
            }
            _ => kResultFalse,
        }
    }
}

// ---------------------------------------------------------------------------
// Memory stream (component and controller state)
// ---------------------------------------------------------------------------
#[derive(Default)]
pub struct Stream {
    inner: Mutex<(Vec<u8>, usize)>,
}

impl Stream {
    pub fn from_bytes(b: Vec<u8>) -> ComWrapper<Stream> {
        ComWrapper::new(Stream { inner: Mutex::new((b, 0)) })
    }

    pub fn bytes(&self) -> Vec<u8> {
        self.inner.lock().unwrap().0.clone()
    }
}

impl Class for Stream {
    type Interfaces = (IBStream,);
}

impl IBStreamTrait for Stream {
    unsafe fn read(&self, buffer: *mut c_void, num_bytes: i32, read: *mut i32) -> tresult {
        let mut g = self.inner.lock().unwrap();
        let (data, pos) = &mut *g;
        let n = (num_bytes.max(0) as usize).min(data.len().saturating_sub(*pos));
        if n > 0 {
            std::ptr::copy_nonoverlapping(data.as_ptr().add(*pos), buffer as *mut u8, n);
        }
        *pos += n;
        if !read.is_null() {
            *read = n as i32;
        }
        kResultOk
    }

    unsafe fn write(&self, buffer: *mut c_void, num_bytes: i32, written: *mut i32) -> tresult {
        let mut g = self.inner.lock().unwrap();
        let (data, pos) = &mut *g;
        let n = num_bytes.max(0) as usize;
        if data.len() < *pos + n {
            data.resize(*pos + n, 0);
        }
        if n > 0 {
            std::ptr::copy_nonoverlapping(buffer as *const u8, data.as_mut_ptr().add(*pos), n);
        }
        *pos += n;
        if !written.is_null() {
            *written = n as i32;
        }
        kResultOk
    }

    unsafe fn seek(&self, p: i64, mode: i32, result: *mut i64) -> tresult {
        let mut g = self.inner.lock().unwrap();
        let (data, pos) = &mut *g;
        let base = match mode {
            0 => 0i64,
            1 => *pos as i64,
            2 => data.len() as i64,
            _ => return kInvalidArgument,
        };
        let np = (base + p).max(0) as usize;
        *pos = np;
        if !result.is_null() {
            *result = np as i64;
        }
        kResultOk
    }

    unsafe fn tell(&self, p: *mut i64) -> tresult {
        if !p.is_null() {
            *p = self.inner.lock().unwrap().1 as i64;
        }
        kResultOk
    }
}

// ---------------------------------------------------------------------------
// Parameter changes for process()
// ---------------------------------------------------------------------------
#[derive(Default)]
pub struct ParamQueue {
    inner: Mutex<(u32, Vec<(i32, f64)>)>,
}

impl Class for ParamQueue {
    type Interfaces = (IParamValueQueue,);
}

impl IParamValueQueueTrait for ParamQueue {
    unsafe fn getParameterId(&self) -> ParamID {
        self.inner.lock().unwrap().0
    }

    unsafe fn getPointCount(&self) -> i32 {
        self.inner.lock().unwrap().1.len() as i32
    }

    unsafe fn getPoint(&self, index: i32, offset: *mut i32, value: *mut f64) -> tresult {
        match self.inner.lock().unwrap().1.get(index.max(0) as usize) {
            Some(&(o, v)) => {
                *offset = o;
                *value = v;
                kResultOk
            }
            None => kInvalidArgument,
        }
    }

    unsafe fn addPoint(&self, offset: i32, value: f64, index: *mut i32) -> tresult {
        let mut g = self.inner.lock().unwrap();
        g.1.push((offset, value));
        if !index.is_null() {
            *index = g.1.len() as i32 - 1;
        }
        kResultOk
    }
}

#[derive(Default)]
pub struct ParamChanges {
    queues: Mutex<Vec<ComWrapper<ParamQueue>>>,
}

impl ParamChanges {
    pub fn with(changes: &[(u32, f64)]) -> ComWrapper<ParamChanges> {
        let pc = ParamChanges::default();
        {
            let mut q = pc.queues.lock().unwrap();
            for &(id, v) in changes {
                // the last value of a parameter wins
                if let Some(existing) = q.iter().find(|x| x.inner.lock().unwrap().0 == id) {
                    existing.inner.lock().unwrap().1 = vec![(0, v)];
                } else {
                    q.push(ComWrapper::new(ParamQueue { inner: Mutex::new((id, vec![(0, v)])) }));
                }
            }
        }
        ComWrapper::new(pc)
    }
}

impl Class for ParamChanges {
    type Interfaces = (IParameterChanges,);
}

impl IParameterChangesTrait for ParamChanges {
    unsafe fn getParameterCount(&self) -> i32 {
        self.queues.lock().unwrap().len() as i32
    }

    unsafe fn getParameterData(&self, index: i32) -> *mut IParamValueQueue {
        match self.queues.lock().unwrap().get(index.max(0) as usize) {
            Some(q) => q.as_com_ref::<IParamValueQueue>().map(|r| r.as_ptr()).unwrap_or(std::ptr::null_mut()),
            None => std::ptr::null_mut(),
        }
    }

    unsafe fn addParameterData(&self, id: *const ParamID, index: *mut i32) -> *mut IParamValueQueue {
        let mut q = self.queues.lock().unwrap();
        let id = *id;
        let i = match q.iter().position(|x| x.inner.lock().unwrap().0 == id) {
            Some(i) => i,
            None => {
                q.push(ComWrapper::new(ParamQueue { inner: Mutex::new((id, Vec::new())) }));
                q.len() - 1
            }
        };
        if !index.is_null() {
            *index = i as i32;
        }
        q[i].as_com_ref::<IParamValueQueue>().map(|r| r.as_ptr()).unwrap_or(std::ptr::null_mut())
    }
}

// ---------------------------------------------------------------------------
// Component handler: the plug-in's own window changed something
// ---------------------------------------------------------------------------
pub enum HostEvent {
    Param { slot: u32, id: u32, value: f64 },
    Restart { slot: u32, _flags: i32 },
}

pub type EventSink = Arc<dyn Fn(HostEvent) + Send + Sync>;

pub struct Handler {
    pub slot: u32,
    pub sink: EventSink,
    /// Edits to pass on to the processor in the next process()
    pub pending: Arc<Mutex<Vec<(u32, f64)>>>,
}

impl Class for Handler {
    type Interfaces = (IComponentHandler,);
}

impl IComponentHandlerTrait for Handler {
    unsafe fn beginEdit(&self, _id: ParamID) -> tresult {
        kResultOk
    }

    unsafe fn performEdit(&self, id: ParamID, value: ParamValue) -> tresult {
        self.pending.lock().unwrap().push((id, value));
        (self.sink)(HostEvent::Param { slot: self.slot, id, value });
        kResultOk
    }

    unsafe fn endEdit(&self, _id: ParamID) -> tresult {
        kResultOk
    }

    unsafe fn restartComponent(&self, flags: i32) -> tresult {
        (self.sink)(HostEvent::Restart { slot: self.slot, _flags: flags });
        kResultOk
    }
}

// ---------------------------------------------------------------------------
// Plug frame: the plug-in asks for another window size
// ---------------------------------------------------------------------------
pub struct Frame {
    pub resize: Box<dyn Fn(*mut IPlugView, i32, i32) -> bool>,
}

impl Class for Frame {
    type Interfaces = (IPlugFrame,);
}

impl IPlugFrameTrait for Frame {
    unsafe fn resizeView(&self, view: *mut IPlugView, size: *mut ViewRect) -> tresult {
        if size.is_null() {
            return kInvalidArgument;
        }
        let r = *size;
        if (self.resize)(view, r.right - r.left, r.bottom - r.top) {
            kResultOk
        } else {
            kResultFalse
        }
    }
}
