use std::ffi::c_void;
use std::ptr;
use std::sync::atomic::{AtomicI32, AtomicU32, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use windows::core::{GUID, HRESULT, Interface, PCWSTR, PWSTR, VARIANT};
use windows::Win32::Foundation::{BOOL, E_NOINTERFACE, S_OK};
use windows::Win32::Media::DirectShow::{
    IAMStreamConfig, IBaseFilter, ICreateDevEnum, IFilterGraph, IGraphBuilder, IMediaControl,
    IPin, PIN_DIRECTION, PINDIR_INPUT, PINDIR_OUTPUT,
};
use windows::Win32::Media::MediaFoundation::AM_MEDIA_TYPE;
use windows::Win32::System::Com::StructuredStorage::IPropertyBag;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IBindCtx, IEnumMoniker,
    IMoniker, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};

const CLSID_SYSTEM_DEVICE_ENUM: GUID = GUID::from_u128(0x62BE5D10_60EB_11d0_BD3B_00A0C911CE86);
const CLSID_VIDEO_INPUT_DEVICE_CATEGORY: GUID = GUID::from_u128(0x860BB310_5D01_11d0_BD3B_00A0C911CE86);
const CLSID_FILTER_GRAPH: GUID = GUID::from_u128(0xe436ebb3_524f_11ce_9f53_0020af0ba770);
const CLSID_SAMPLE_GRABBER: GUID = GUID::from_u128(0xC1F400A0_3F08_11d3_9F0B_006008039E37);
const CLSID_NULL_RENDERER: GUID = GUID::from_u128(0xC1F400A4_3F08_11d3_9F0B_006008039E37);
const CLSID_PS3_EYE_UNIVERSAL: GUID = GUID::from_u128(0xB9ACDAE7_CEE5_4394_B10D_38EDB00CDB54);

const MEDIATYPE_VIDEO: GUID = GUID::from_u128(0x73646976_0000_0010_8000_00aa00389b71);
const MEDIASUBTYPE_RGB32: GUID = GUID::from_u128(0xe436eb7e_524f_11ce_9f53_0020af0ba770);
const FORMAT_VIDEO_INFO: GUID = GUID::from_u128(0x05589f80_c356_11ce_bf01_00aa0055595a);

const IID_IUNKNOWN: GUID = GUID::from_u128(0x00000000_0000_0000_C000_000000000046);
const IID_ISAMPLE_GRABBER: GUID = GUID::from_u128(0x6B652FFF_11FE_4fce_92AD_0266B5D7C78F);
const IID_ISAMPLE_GRABBER_CB: GUID = GUID::from_u128(0x0579154A_2B53_4994_B0D0_E773148EFF85);

#[repr(C)]
#[derive(Clone, Copy)]
struct BitmapInfoHeader {
    bi_size: i32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: i16,
    bi_bit_count: i16,
    bi_compression: i32,
    bi_size_image: i32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: i32,
    bi_clr_important: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct VideoInfoHeader {
    src_l: i32,
    src_t: i32,
    src_r: i32,
    src_b: i32,
    dst_l: i32,
    dst_t: i32,
    dst_r: i32,
    dst_b: i32,
    dw_bit_rate: i32,
    dw_bit_error_rate: i32,
    avg_time_per_frame: i64,
    bmi_header: BitmapInfoHeader,
}

// Raw COM vtable for ISampleGrabber
#[repr(C)]
struct ISampleGrabberVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    set_one_shot: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    set_media_type: unsafe extern "system" fn(*mut c_void, *const AM_MEDIA_TYPE) -> HRESULT,
    get_connected_media_type: unsafe extern "system" fn(*mut c_void, *mut AM_MEDIA_TYPE) -> HRESULT,
    set_buffer_samples: unsafe extern "system" fn(*mut c_void, BOOL) -> HRESULT,
    get_current_buffer: unsafe extern "system" fn(*mut c_void, *mut i32, *mut c_void) -> HRESULT,
    get_current_sample: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> HRESULT,
    set_callback: unsafe extern "system" fn(*mut c_void, *mut c_void, i32) -> HRESULT,
}

#[repr(C)]
struct RawISampleGrabber {
    vtbl: *const ISampleGrabberVtbl,
}

// Raw COM object implementing ISampleGrabberCB
#[repr(C)]
struct ISampleGrabberCBVtbl {
    query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    sample_cb: unsafe extern "system" fn(*mut c_void, f64, *mut c_void) -> HRESULT,
    buffer_cb: unsafe extern "system" fn(*mut c_void, f64, *mut u8, i32) -> HRESULT,
}

#[repr(C)]
struct GrabberCallbackObj {
    vtbl: *const ISampleGrabberCBVtbl,
    ref_count: AtomicU32,
    store: Arc<Mutex<FrameStore>>,
}

static CB_VTBL: ISampleGrabberCBVtbl = ISampleGrabberCBVtbl {
    query_interface: cb_query_interface,
    add_ref: cb_add_ref,
    release: cb_release,
    sample_cb: cb_sample_cb,
    buffer_cb: cb_buffer_cb,
};

unsafe extern "system" fn cb_query_interface(this: *mut c_void, riid: *const GUID, ppv: *mut *mut c_void) -> HRESULT {
    if ppv.is_null() || riid.is_null() {
        return E_NOINTERFACE;
    }
    let iid = *riid;
    if iid == IID_IUNKNOWN || iid == IID_ISAMPLE_GRABBER_CB {
        cb_add_ref(this);
        *ppv = this;
        S_OK
    } else {
        *ppv = ptr::null_mut();
        E_NOINTERFACE
    }
}

unsafe extern "system" fn cb_add_ref(this: *mut c_void) -> u32 {
    let obj = &*(this as *const GrabberCallbackObj);
    obj.ref_count.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn cb_release(this: *mut c_void) -> u32 {
    let obj = &*(this as *const GrabberCallbackObj);
    let prev = obj.ref_count.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this as *mut GrabberCallbackObj));
    }
    prev - 1
}

unsafe extern "system" fn cb_sample_cb(_this: *mut c_void, _sample_time: f64, _sample: *mut c_void) -> HRESULT {
    S_OK
}

unsafe extern "system" fn cb_buffer_cb(this: *mut c_void, _sample_time: f64, buf: *mut u8, len: i32) -> HRESULT {
    if !buf.is_null() && len > 0 {
        let obj = &*(this as *const GrabberCallbackObj);
        let slice = std::slice::from_raw_parts(buf, len as usize);
        if let Ok(mut st) = obj.store.lock() {
            let expected = st.width * st.height * 4;
            if expected > 0 {
                let copy_len = expected.min(slice.len());
                if st.latest.len() != expected {
                    st.latest.resize(expected, 0);
                }
                st.latest[..copy_len].copy_from_slice(&slice[..copy_len]);
                st.frame_seq = st.frame_seq.wrapping_add(1);
                st.fps_counter += 1;
                let elapsed = st.last_fps_tick.elapsed().as_secs_f64();
                if elapsed >= 0.45 {
                    st.measured_fps = (st.fps_counter as f64) / elapsed;
                    st.fps_counter = 0;
                    st.last_fps_tick = Instant::now();
                }
            }
        }
    }
    S_OK
}

#[derive(Clone)]
pub struct CapturedFrame {
    pub bytes: Vec<u8>,
    pub seq: u64,
    pub width: usize,
    pub height: usize,
    pub bottom_up: bool,
    pub fps: f64,
}

struct FrameStore {
    latest: Vec<u8>,
    frame_seq: u64,
    width: usize,
    height: usize,
    bottom_up: bool,
    measured_fps: f64,
    fps_counter: u32,
    last_fps_tick: Instant,
    running: bool,
    last_error: String,
    start_seq_guard: AtomicI32,
}

impl FrameStore {
    fn new() -> Self {
        Self {
            latest: Vec::new(),
            frame_seq: 0,
            width: 0,
            height: 0,
            bottom_up: true,
            measured_fps: 0.0,
            fps_counter: 0,
            last_fps_tick: Instant::now(),
            running: false,
            last_error: String::new(),
            start_seq_guard: AtomicI32::new(0),
        }
    }
}

enum Cmd {
    ListDevices(Sender<Vec<String>>),
    Start {
        device: String,
        width: i32,
        height: i32,
        fps: i32,
        reply: Sender<(bool, usize, usize, String)>,
    },
    Stop(Sender<()>),
    Shutdown,
}

struct ActiveGraph {
    graph: IGraphBuilder,
    control: IMediaControl,
    src_filter: IBaseFilter,
    grab_filter: IBaseFilter,
    null_filter: IBaseFilter,
    grabber_ptr: *mut RawISampleGrabber,
    cb_ptr: *mut GrabberCallbackObj,
}

impl ActiveGraph {
    unsafe fn stop_and_drop(self) {
        if !self.grabber_ptr.is_null() {
            let _ = ((*(*self.grabber_ptr).vtbl).set_callback)(self.grabber_ptr as *mut c_void, ptr::null_mut(), 1);
            let _ = ((*(*self.grabber_ptr).vtbl).release)(self.grabber_ptr as *mut c_void);
        }
        let _ = self.control.Stop();
        let _ = self.graph.RemoveFilter(&self.src_filter);
        let _ = self.graph.RemoveFilter(&self.grab_filter);
        let _ = self.graph.RemoveFilter(&self.null_filter);
        if !self.cb_ptr.is_null() {
            cb_release(self.cb_ptr as *mut c_void);
        }
        drop(self.control);
        drop(self.src_filter);
        drop(self.grab_filter);
        drop(self.null_filter);
        drop(self.graph);
    }
}

fn wide_literal(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn variant_to_string(v: &VARIANT) -> Option<String> {
    let s = v.to_string();
    if s.is_empty() { None } else { Some(s) }
}

fn rank_device(name: &str) -> u8 {
    let low = name.to_lowercase();
    if low.contains("ps3") || low.contains("eye") || low.contains("sony") {
        0
    } else if low.contains("virtual") || low.contains("obs") {
        2
    } else {
        1
    }
}

unsafe fn list_devices_com() -> Vec<String> {
    let mut out = Vec::new();
    let dev_enum: Result<ICreateDevEnum, _> = CoCreateInstance(&CLSID_SYSTEM_DEVICE_ENUM, None, CLSCTX_INPROC_SERVER);
    if let Ok(de) = dev_enum {
        let mut enum_mon: Option<IEnumMoniker> = None;
        if de.CreateClassEnumerator(&CLSID_VIDEO_INPUT_DEVICE_CATEGORY, &mut enum_mon, 0).is_ok() {
            if let Some(em) = enum_mon {
                let mut mon_arr: [Option<IMoniker>; 1] = [None];
                let mut fetched: u32 = 0;
                while em.Next(&mut mon_arr, Some(&mut fetched)).is_ok() && fetched == 1 {
                    if let Some(mon) = mon_arr[0].take() {
                        if let Ok(bag) = mon.BindToStorage::<_, _, IPropertyBag>(None::<&IBindCtx>, None::<&IMoniker>) {
                            let prop = wide_literal("FriendlyName");
                            let mut val = VARIANT::default();
                            if bag.Read(PCWSTR(prop.as_ptr()), &mut val, None).is_ok() {
                                if let Some(s) = variant_to_string(&val) {
                                    if !s.is_empty() {
                                        out.push(s);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if out.is_empty() {
        // Probe PS3 Eye Universal directly by CLSID
        if CoCreateInstance::<_, IBaseFilter>(&CLSID_PS3_EYE_UNIVERSAL, None, CLSCTX_INPROC_SERVER).is_ok() {
            out.push("PS3 Eye Universal".to_string());
        }
    }

    out.sort_by(|a, b| {
        rank_device(a)
            .cmp(&rank_device(b))
            .then_with(|| a.to_lowercase().cmp(&b.to_lowercase()))
    });
    out
}

unsafe fn create_source_filter(device_name: &str) -> Option<IBaseFilter> {
    let target = device_name.trim();
    if target.is_empty() || target.to_lowercase().contains("ps3 eye universal") {
        if let Ok(f) = CoCreateInstance::<_, IBaseFilter>(&CLSID_PS3_EYE_UNIVERSAL, None, CLSCTX_INPROC_SERVER) {
            return Some(f);
        }
    }

    let de: ICreateDevEnum = CoCreateInstance(&CLSID_SYSTEM_DEVICE_ENUM, None, CLSCTX_INPROC_SERVER).ok()?;
    let mut enum_mon: Option<IEnumMoniker> = None;
    if de.CreateClassEnumerator(&CLSID_VIDEO_INPUT_DEVICE_CATEGORY, &mut enum_mon, 0).is_err() {
        return None;
    }
    let em = enum_mon?;
    let mut mon_arr: [Option<IMoniker>; 1] = [None];
    let mut fetched: u32 = 0;
    while em.Next(&mut mon_arr, Some(&mut fetched)).is_ok() && fetched == 1 {
        if let Some(mon) = mon_arr[0].take() {
            let mut friendly = String::new();
            if let Ok(bag) = mon.BindToStorage::<_, _, IPropertyBag>(None::<&IBindCtx>, None::<&IMoniker>) {
                let prop = wide_literal("FriendlyName");
                let mut val = VARIANT::default();
                if bag.Read(PCWSTR(prop.as_ptr()), &mut val, None).is_ok() {
                    if let Some(s) = variant_to_string(&val) {
                        friendly = s;
                    }
                }
            }
            if friendly.eq_ignore_ascii_case(target) {
                if let Ok(f) = mon.BindToObject::<_, _, IBaseFilter>(None::<&IBindCtx>, None::<&IMoniker>) {
                    return Some(f);
                }
            }
        }
    }
    None
}

unsafe fn get_pin(filter: &IBaseFilter, desired: PIN_DIRECTION) -> Option<IPin> {
    let ep = filter.EnumPins().ok()?;
    let mut pins: [Option<IPin>; 1] = [None];
    let mut fetched: u32 = 0;
    while ep.Next(&mut pins, Some(&mut fetched)).is_ok() && fetched == 1 {
        if let Some(p) = pins[0].take() {
            if let Ok(dir) = p.QueryDirection() {
                if dir == desired {
                    return Some(p);
                }
            }
        }
    }
    None
}

unsafe fn free_media_type(mt: &mut AM_MEDIA_TYPE) {
    if mt.cbFormat != 0 && !mt.pbFormat.is_null() {
        CoTaskMemFree(Some(mt.pbFormat as *const c_void));
        mt.pbFormat = ptr::null_mut();
        mt.cbFormat = 0;
    }
    mt.pUnk = std::mem::ManuallyDrop::new(None);
}

unsafe fn select_best_format(out_pin: &IPin, req_w: i32, req_h: i32, req_fps: i32) {
    let cfg: IAMStreamConfig = match out_pin.cast() {
        Ok(c) => c,
        Err(_) => return,
    };
    let mut count = 0i32;
    let mut scc_size = 0i32;
    if cfg.GetNumberOfCapabilities(&mut count, &mut scc_size).is_err() || count <= 0 || scc_size <= 0 {
        return;
    }
    let mut scc = vec![0u8; scc_size as usize];
    let mut best_idx = -1i32;
    let mut best_score = f64::MAX;

    for i in 0..count {
        let mut pmt: *mut AM_MEDIA_TYPE = ptr::null_mut();
        if cfg.GetStreamCaps(i, &mut pmt, scc.as_mut_ptr()).is_ok() && !pmt.is_null() {
            let mt = &mut *pmt;
            if mt.formattype == FORMAT_VIDEO_INFO
                && !mt.pbFormat.is_null()
                && (mt.cbFormat as usize) >= std::mem::size_of::<VideoInfoHeader>()
            {
                let vih = ptr::read_unaligned(mt.pbFormat as *const VideoInfoHeader);
                let w = vih.bmi_header.bi_width;
                let h = vih.bmi_header.bi_height.abs();
                let fps = if vih.avg_time_per_frame > 0 {
                    10_000_000.0 / (vih.avg_time_per_frame as f64)
                } else {
                    30.0
                };
                let mut score = ((w - req_w).abs() as f64) * 10.0
                    + ((h - req_h).abs() as f64) * 10.0
                    + (fps - req_fps as f64).abs() * 2.0;
                if mt.subtype == MEDIASUBTYPE_RGB32 {
                    score -= 50.0;
                }
                if score < best_score {
                    best_score = score;
                    best_idx = i;
                }
            }
            free_media_type(mt);
            CoTaskMemFree(Some(pmt as *const c_void));
        }
    }

    if best_idx >= 0 {
        let mut pmt: *mut AM_MEDIA_TYPE = ptr::null_mut();
        if cfg.GetStreamCaps(best_idx, &mut pmt, scc.as_mut_ptr()).is_ok() && !pmt.is_null() {
            let _ = cfg.SetFormat(pmt);
            free_media_type(&mut *pmt);
            CoTaskMemFree(Some(pmt as *const c_void));
        }
    }
}

unsafe fn start_graph(
    device: &str,
    req_w: i32,
    req_h: i32,
    req_fps: i32,
    store: &Arc<Mutex<FrameStore>>,
) -> Result<(ActiveGraph, usize, usize), String> {
    let src_filter = create_source_filter(device).ok_or_else(|| format!("Камера не найдена: {device}"))?;
    let graph: IGraphBuilder = CoCreateInstance(&CLSID_FILTER_GRAPH, None, CLSCTX_INPROC_SERVER)
        .map_err(|e| format!("FilterGraph: {e}"))?;
    let grab_filter: IBaseFilter = CoCreateInstance(&CLSID_SAMPLE_GRABBER, None, CLSCTX_INPROC_SERVER)
        .map_err(|e| format!("SampleGrabber: {e}"))?;
    let null_filter: IBaseFilter = CoCreateInstance(&CLSID_NULL_RENDERER, None, CLSCTX_INPROC_SERVER)
        .map_err(|e| format!("NullRenderer: {e}"))?;

    let w_src = wide_literal("Source");
    let w_grab = wide_literal("SampleGrabber");
    let w_null = wide_literal("NullRenderer");
    graph.AddFilter(&src_filter, PCWSTR(w_src.as_ptr())).map_err(|e| format!("AddFilter Source: {e}"))?;
    graph.AddFilter(&grab_filter, PCWSTR(w_grab.as_ptr())).map_err(|e| format!("AddFilter Grab: {e}"))?;
    graph.AddFilter(&null_filter, PCWSTR(w_null.as_ptr())).map_err(|e| format!("AddFilter Null: {e}"))?;

    let src_out = get_pin(&src_filter, PINDIR_OUTPUT).ok_or("Нет выходного пина камеры")?;
    let grab_in = get_pin(&grab_filter, PINDIR_INPUT).ok_or("Нет входного пина Grabber")?;
    let grab_out = get_pin(&grab_filter, PINDIR_OUTPUT).ok_or("Нет выходного пина Grabber")?;
    let null_in = get_pin(&null_filter, PINDIR_INPUT).ok_or("Нет входного пина NullRenderer")?;

    select_best_format(&src_out, req_w, req_h, req_fps);

    // Query ISampleGrabber via raw COM interface pointer
    let mut grabber_void: *mut c_void = ptr::null_mut();
    let fg_ref: &IBaseFilter = &grab_filter;
    let hr = fg_ref.query(&IID_ISAMPLE_GRABBER, &mut grabber_void);
    if hr.is_err() || grabber_void.is_null() {
        return Err(format!("QI ISampleGrabber failed: 0x{:08X}", hr.0 as u32));
    }
    let grabber_ptr = grabber_void as *mut RawISampleGrabber;

    let req_mt = AM_MEDIA_TYPE {
        majortype: MEDIATYPE_VIDEO,
        subtype: MEDIASUBTYPE_RGB32,
        bFixedSizeSamples: BOOL(0),
        bTemporalCompression: BOOL(0),
        lSampleSize: 0,
        formattype: GUID::zeroed(),
        pUnk: std::mem::ManuallyDrop::new(None),
        cbFormat: 0,
        pbFormat: ptr::null_mut(),
    };
    let hr = ((*(*grabber_ptr).vtbl).set_media_type)(grabber_void, &req_mt);
    if hr.is_err() {
        ((*(*grabber_ptr).vtbl).release)(grabber_void);
        return Err(format!("SetMediaType hr=0x{:08X}", hr.0 as u32));
    }
    let _ = ((*(*grabber_ptr).vtbl).set_buffer_samples)(grabber_void, BOOL(0));
    let _ = ((*(*grabber_ptr).vtbl).set_one_shot)(grabber_void, BOOL(0));

    let ifg: IFilterGraph = graph.cast().map_err(|e| format!("IFilterGraph: {e}"))?;
    let _ = &ifg;
    if let Err(e) = graph.Connect(&src_out, &grab_in) {
        ((*(*grabber_ptr).vtbl).release)(grabber_void);
        return Err(format!("Connect src->grab: {e}"));
    }
    if let Err(e) = graph.Connect(&grab_out, &null_in) {
        ((*(*grabber_ptr).vtbl).release)(grabber_void);
        return Err(format!("Connect grab->null: {e}"));
    }

    let mut conn_mt = AM_MEDIA_TYPE::default();
    let mut actual_w = req_w.max(16) as usize;
    let mut actual_h = req_h.max(16) as usize;
    let mut bottom_up = true;
    if ((*(*grabber_ptr).vtbl).get_connected_media_type)(grabber_void, &mut conn_mt).is_ok() {
        if conn_mt.formattype == FORMAT_VIDEO_INFO
            && !conn_mt.pbFormat.is_null()
            && (conn_mt.cbFormat as usize) >= std::mem::size_of::<VideoInfoHeader>()
        {
            let vih = ptr::read_unaligned(conn_mt.pbFormat as *const VideoInfoHeader);
            actual_w = vih.bmi_header.bi_width.unsigned_abs() as usize;
            actual_h = vih.bmi_header.bi_height.unsigned_abs() as usize;
            bottom_up = vih.bmi_header.bi_height > 0;
        }
        free_media_type(&mut conn_mt);
    }

    {
        let mut st = store.lock().unwrap();
        st.width = actual_w;
        st.height = actual_h;
        st.bottom_up = bottom_up;
        st.latest = vec![0u8; actual_w * actual_h * 4];
        st.frame_seq = 0;
        st.measured_fps = 0.0;
        st.fps_counter = 0;
        st.last_fps_tick = Instant::now();
        st.start_seq_guard.fetch_add(1, Ordering::Relaxed);
    }

    let cb = Box::new(GrabberCallbackObj {
        vtbl: &CB_VTBL,
        ref_count: AtomicU32::new(1),
        store: Arc::clone(store),
    });
    let cb_ptr = Box::into_raw(cb);
    let hr = ((*(*grabber_ptr).vtbl).set_callback)(grabber_void, cb_ptr as *mut c_void, 1);
    if hr.is_err() {
        cb_release(cb_ptr as *mut c_void);
        ((*(*grabber_ptr).vtbl).release)(grabber_void);
        return Err(format!("SetCallback hr=0x{:08X}", hr.0 as u32));
    }

    let control: IMediaControl = match graph.cast() {
        Ok(c) => c,
        Err(e) => {
            let _ = ((*(*grabber_ptr).vtbl).set_callback)(grabber_void, ptr::null_mut(), 1);
            cb_release(cb_ptr as *mut c_void);
            ((*(*grabber_ptr).vtbl).release)(grabber_void);
            return Err(format!("IMediaControl: {e}"));
        }
    };
    if let Err(e) = control.Run() {
        let _ = ((*(*grabber_ptr).vtbl).set_callback)(grabber_void, ptr::null_mut(), 1);
        cb_release(cb_ptr as *mut c_void);
        ((*(*grabber_ptr).vtbl).release)(grabber_void);
        return Err(format!("Run: {e}"));
    }

    Ok((
        ActiveGraph {
            graph,
            control,
            src_filter,
            grab_filter,
            null_filter,
            grabber_ptr,
            cb_ptr,
        },
        actual_w,
        actual_h,
    ))
}

pub struct CameraCapture {
    tx: Mutex<Option<Sender<Cmd>>>,
    store: Arc<Mutex<FrameStore>>,
    thread: Mutex<Option<thread::JoinHandle<()>>>,
}

impl CameraCapture {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel::<Cmd>();
        let store = Arc::new(Mutex::new(FrameStore::new()));
        let store_thr = Arc::clone(&store);

        let handle = thread::Builder::new()
            .name("pseye-dshow".to_string())
            .spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let mut active: Option<ActiveGraph> = None;

                while let Ok(cmd) = rx.recv() {
                    match cmd {
                        Cmd::ListDevices(reply) => {
                            let _ = reply.send(list_devices_com());
                        }
                        Cmd::Start { device, width, height, fps, reply } => {
                            if let Some(g) = active.take() {
                                g.stop_and_drop();
                            }
                            if let Ok(mut st) = store_thr.lock() {
                                st.running = false;
                                st.last_error.clear();
                            }
                            match start_graph(&device, width, height, fps, &store_thr) {
                                Ok((g, aw, ah)) => {
                                    active = Some(g);
                                    if let Ok(mut st) = store_thr.lock() {
                                        st.running = true;
                                    }
                                    let _ = reply.send((true, aw, ah, String::new()));
                                }
                                Err(err) => {
                                    if let Ok(mut st) = store_thr.lock() {
                                        st.last_error = err.clone();
                                    }
                                    let _ = reply.send((false, 0, 0, err));
                                }
                            }
                        }
                        Cmd::Stop(reply) => {
                            if let Some(g) = active.take() {
                                g.stop_and_drop();
                            }
                            if let Ok(mut st) = store_thr.lock() {
                                st.running = false;
                            }
                            let _ = reply.send(());
                        }
                        Cmd::Shutdown => {
                            if let Some(g) = active.take() {
                                g.stop_and_drop();
                            }
                            if let Ok(mut st) = store_thr.lock() {
                                st.running = false;
                            }
                            break;
                        }
                    }
                }
                CoUninitialize();
            })
            .expect("spawn dshow thread");

        Self {
            tx: Mutex::new(Some(tx)),
            store,
            thread: Mutex::new(Some(handle)),
        }
    }

    pub fn list_devices(&self) -> Vec<String> {
        let (rtx, rrx) = mpsc::channel();
        if let Ok(g) = self.tx.lock() {
            if let Some(tx) = g.as_ref() {
                let _ = tx.send(Cmd::ListDevices(rtx));
            }
        }
        rrx.recv().unwrap_or_default()
    }

    pub fn start(&self, device: &str, width: i32, height: i32, fps: i32) -> (bool, usize, usize, String) {
        let (rtx, rrx) = mpsc::channel();
        if let Ok(g) = self.tx.lock() {
            if let Some(tx) = g.as_ref() {
                let _ = tx.send(Cmd::Start {
                    device: device.to_string(),
                    width,
                    height,
                    fps,
                    reply: rtx,
                });
            }
        }
        rrx.recv().unwrap_or((false, 0, 0, "COM thread closed".to_string()))
    }

    pub fn stop(&self) {
        let (rtx, rrx) = mpsc::channel();
        if let Ok(g) = self.tx.lock() {
            if let Some(tx) = g.as_ref() {
                let _ = tx.send(Cmd::Stop(rtx));
            }
        }
        let _ = rrx.recv();
    }

    pub fn get_frame_if_new(&self, last_seq: u64) -> Option<CapturedFrame> {
        let st = self.store.lock().ok()?;
        if !st.running || st.frame_seq == last_seq || st.latest.is_empty() {
            return None;
        }
        Some(CapturedFrame {
            bytes: st.latest.clone(),
            seq: st.frame_seq,
            width: st.width,
            height: st.height,
            bottom_up: st.bottom_up,
            fps: st.measured_fps,
        })
    }

    pub fn shutdown(&self) {
        if let Ok(mut g) = self.tx.lock() {
            if let Some(tx) = g.take() {
                let _ = tx.send(Cmd::Shutdown);
            }
        }
        if let Ok(mut th) = self.thread.lock() {
            if let Some(h) = th.take() {
                let _ = h.join();
            }
        }
    }
}

impl Drop for CameraCapture {
    fn drop(&mut self) {
        self.shutdown();
    }
}

// Keep unused import check clean on PWSTR
#[allow(dead_code)]
fn _unused_pwstr(_p: PWSTR) {}

/// Smooth animated PlayStation-blue demo scene used when no camera is attached.
pub struct DemoSceneGenerator;

impl DemoSceneGenerator {
    pub fn render(&self, width: usize, height: usize, t: f64) -> Vec<u8> {
        let mut buf = vec![0u8; width * height * 4];
        let wf = width as f32;
        let hf = height as f32;
        let tf = t as f32;
        let ox1 = (0.5 + 0.30 * (tf * 1.1).sin()) * wf;
        let oy1 = (0.5 + 0.25 * (tf * 0.85).cos()) * hf;
        let ox2 = (0.5 + 0.28 * (tf * 0.7 + 2.2).cos()) * wf;
        let oy2 = (0.5 + 0.26 * (tf * 1.0 + 1.1).sin()) * hf;
        let inv_r1 = 1.0 / ((hf * 0.28).powi(2));
        let inv_r2 = 1.0 / ((hf * 0.22).powi(2));

        for y in 0..height {
            let yf = y as f32;
            let ny = yf / hf;
            let row_off = y * width * 4;
            for x in 0..width {
                let xf = x as f32;
                let nx = xf / wf;
                let wave = ((nx * 6.0 + ny * 3.0 + tf * 1.3).sin() * 0.5 + 0.5) * 28.0;
                // Base dark PlayStation blue gradient (BGRA)
                let mut b = 46.0 + nx * 92.0 + (1.0 - ny) * 44.0 + wave;
                let mut g = 18.0 + (1.0 - ny) * 42.0 + nx * 24.0 + wave * 0.5;
                let mut r = 10.0 + ny * 18.0;

                // Subtle grid lines
                if (x % 48 == 0) || (y % 48 == 0) {
                    b += 14.0;
                    g += 8.0;
                    r += 4.0;
                }

                // Glowing cyan-blue orb
                let d1 = (xf - ox1).powi(2) + (yf - oy1).powi(2);
                let g1 = (-d1 * inv_r1).exp();
                b += g1 * 210.0;
                g += g1 * 165.0;
                r += g1 * 55.0;

                // Glowing magenta-orange orb for color filter contrast
                let d2 = (xf - ox2).powi(2) + (yf - oy2).powi(2);
                let g2 = (-d2 * inv_r2).exp();
                b += g2 * 115.0;
                g += g2 * 70.0;
                r += g2 * 225.0;

                let i = row_off + x * 4;
                buf[i] = b.clamp(0.0, 255.0) as u8;
                buf[i + 1] = g.clamp(0.0, 255.0) as u8;
                buf[i + 2] = r.clamp(0.0, 255.0) as u8;
                buf[i + 3] = 255;
            }
        }
        buf
    }
}
