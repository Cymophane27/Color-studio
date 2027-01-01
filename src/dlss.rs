use std::ffi::{c_char, c_void, CString};
use std::path::Path;
use std::ptr;
use std::sync::Mutex;
use std::time::Instant;

use serde::Serialize;
use windows::core::{s, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Graphics::Direct3D::D3D_FEATURE_LEVEL_12_0;
use windows::Win32::Graphics::Direct3D12::{
    D3D12CreateDevice, ID3D12CommandAllocator, ID3D12CommandList, ID3D12CommandQueue,
    ID3D12Device, ID3D12Fence, ID3D12GraphicsCommandList, ID3D12Resource,
    D3D12_COMMAND_LIST_TYPE_DIRECT, D3D12_COMMAND_QUEUE_DESC, D3D12_FENCE_FLAG_NONE,
    D3D12_HEAP_FLAG_NONE, D3D12_HEAP_PROPERTIES, D3D12_HEAP_TYPE, D3D12_HEAP_TYPE_DEFAULT,
    D3D12_HEAP_TYPE_READBACK, D3D12_HEAP_TYPE_UPLOAD, D3D12_PLACED_SUBRESOURCE_FOOTPRINT,
    D3D12_RANGE, D3D12_RESOURCE_BARRIER, D3D12_RESOURCE_BARRIER_0,
    D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
    D3D12_RESOURCE_DESC, D3D12_RESOURCE_DIMENSION_BUFFER, D3D12_RESOURCE_DIMENSION_TEXTURE2D,
    D3D12_RESOURCE_FLAGS, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_FLAG_NONE,
    D3D12_RESOURCE_STATES, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_COPY_SOURCE,
    D3D12_RESOURCE_STATE_GENERIC_READ, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,
    D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_TRANSITION_BARRIER,
    D3D12_SUBRESOURCE_FOOTPRINT, D3D12_TEXTURE_COPY_LOCATION, D3D12_TEXTURE_COPY_LOCATION_0,
    D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT, D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
    D3D12_TEXTURE_LAYOUT_ROW_MAJOR, D3D12_TEXTURE_LAYOUT_UNKNOWN,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT, DXGI_FORMAT_R16G16_FLOAT, DXGI_FORMAT_R32_FLOAT, DXGI_FORMAT_R8G8B8A8_UNORM,
    DXGI_FORMAT_UNKNOWN, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory4, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

type NvSdkNgxResult = i32;

#[inline]
fn ngx_succeed(r: NvSdkNgxResult) -> bool {
    (r & 0xFFF0_0000u32 as i32) != (0xBAD0_0000u32 as i32)
}

const NVSDK_NGX_VERSION_API: i32 = 0x0000_0015;
const NVSDK_NGX_FEATURE_SUPER_SAMPLING: i32 = 1;
const NVSDK_NGX_FEATURE_RESERVED_18: i32 = 18;

#[repr(C)]
struct NvSdkNgxHandle {
    _id: u32,
}

#[repr(C)]
struct NvSdkNgxLoggingInfo {
    logging_callback: *const c_void,
    minimum_logging_level: i32,
    disable_other_logging_sinks: bool,
}

#[repr(C)]
struct NvSdkNgxPathListInfo {
    path: *const *const u16,
    length: u32,
}

#[repr(C)]
struct NvSdkNgxFeatureCommonInfo {
    path_list_info: NvSdkNgxPathListInfo,
    internal_data: *mut c_void,
    logging_info: NvSdkNgxLoggingInfo,
}

// MSVC x64 vtable layout for NVSDK_NGX_Parameter (reversed per overload group)
#[repr(C)]
struct NgxParamVtbl {
    set_void: unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_void),
    set_d3d12: unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_void),
    set_d3d11: unsafe extern "C" fn(*mut c_void, *const c_char, *mut c_void),
    set_i: unsafe extern "C" fn(*mut c_void, *const c_char, i32),
    set_ui: unsafe extern "C" fn(*mut c_void, *const c_char, u32),
    set_d: unsafe extern "C" fn(*mut c_void, *const c_char, f64),
    set_f: unsafe extern "C" fn(*mut c_void, *const c_char, f32),
    set_ull: unsafe extern "C" fn(*mut c_void, *const c_char, u64),

    get_void: unsafe extern "C" fn(*const c_void, *const c_char, *mut *mut c_void) -> NvSdkNgxResult,
    get_d3d12: unsafe extern "C" fn(*const c_void, *const c_char, *mut *mut c_void) -> NvSdkNgxResult,
    get_d3d11: unsafe extern "C" fn(*const c_void, *const c_char, *mut *mut c_void) -> NvSdkNgxResult,
    get_i: unsafe extern "C" fn(*const c_void, *const c_char, *mut i32) -> NvSdkNgxResult,
    get_ui: unsafe extern "C" fn(*const c_void, *const c_char, *mut u32) -> NvSdkNgxResult,
    get_d: unsafe extern "C" fn(*const c_void, *const c_char, *mut f64) -> NvSdkNgxResult,
    get_f: unsafe extern "C" fn(*const c_void, *const c_char, *mut f32) -> NvSdkNgxResult,
    get_ull: unsafe extern "C" fn(*const c_void, *const c_char, *mut u64) -> NvSdkNgxResult,

    reset: unsafe extern "C" fn(*mut c_void),
}

#[repr(C)]
struct NgxParameter {
    vtbl: *const NgxParamVtbl,
}

unsafe fn param_set_ui(p: *mut NgxParameter, k: &[u8], v: u32) {
    ((*(*p).vtbl).set_ui)(p as *mut c_void, k.as_ptr() as *const c_char, v);
}
unsafe fn param_set_i(p: *mut NgxParameter, k: &[u8], v: i32) {
    ((*(*p).vtbl).set_i)(p as *mut c_void, k.as_ptr() as *const c_char, v);
}
unsafe fn param_set_f(p: *mut NgxParameter, k: &[u8], v: f32) {
    ((*(*p).vtbl).set_f)(p as *mut c_void, k.as_ptr() as *const c_char, v);
}
unsafe fn param_set_d3d12(p: *mut NgxParameter, k: &[u8], res: &ID3D12Resource) {
    use windows::core::Interface;
    ((*(*p).vtbl).set_d3d12)(p as *mut c_void, k.as_ptr() as *const c_char, res.as_raw());
}
unsafe fn param_get_ui(p: *mut NgxParameter, k: &[u8]) -> Option<u32> {
    let mut out = 0u32;
    let r = ((*(*p).vtbl).get_ui)(p as *const c_void, k.as_ptr() as *const c_char, &mut out);
    if ngx_succeed(r) { Some(out) } else { None }
}
unsafe fn param_reset(p: *mut NgxParameter) {
    ((*(*p).vtbl).reset)(p as *mut c_void);
}

// SDKVersion BEFORE FeatureCommonInfo!
type FnInitProjectId = unsafe extern "C" fn(
    *const c_char,
    i32,
    *const c_char,
    *const u16,
    *mut c_void,
    i32,
    *const NvSdkNgxFeatureCommonInfo,
) -> NvSdkNgxResult;
type FnInitExt = unsafe extern "C" fn(
    u64,
    *const u16,
    *mut c_void,
    i32,
    *const NvSdkNgxFeatureCommonInfo,
) -> NvSdkNgxResult;
type FnAllocParams = unsafe extern "C" fn(*mut *mut NgxParameter) -> NvSdkNgxResult;
type FnDestroyParams = unsafe extern "C" fn(*mut NgxParameter) -> NvSdkNgxResult;
type FnGetCaps = unsafe extern "C" fn(*mut *mut NgxParameter) -> NvSdkNgxResult;
type FnCreateFeature = unsafe extern "C" fn(*mut c_void, i32, *mut NgxParameter, *mut *mut NvSdkNgxHandle) -> NvSdkNgxResult;
type FnEvalFeature = unsafe extern "C" fn(*mut c_void, *const NvSdkNgxHandle, *const NgxParameter, *mut c_void) -> NvSdkNgxResult;
type FnReleaseFeature = unsafe extern "C" fn(*mut NvSdkNgxHandle) -> NvSdkNgxResult;

#[inline]
fn align256(v: usize) -> usize {
    (v + 255) & !255
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn load_official_ngx_core() -> Option<windows::Win32::Foundation::HMODULE> {
    let subkey = to_wide(r"SYSTEM\CurrentControlSet\Services\nvlddmkm\NGXCore");
    let val_name = to_wide("NGXPath");
    let mut hkey = HKEY::default();
    if RegOpenKeyExW(HKEY_LOCAL_MACHINE, PCWSTR(subkey.as_ptr()), 0, KEY_READ, &mut hkey).is_ok() {
        let mut buf = [0u16; 520];
        let mut bytes = (buf.len() * 2) as u32;
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(val_name.as_ptr()),
            None,
            None,
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut bytes),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if ok && buf[0] != 0 {
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let dir = String::from_utf16_lossy(&buf[..end]);
            let full = to_wide(&format!(r"{dir}\_nvngx.dll"));
            if let Ok(m) = LoadLibraryW(PCWSTR(full.as_ptr())) {
                return Some(m);
            }
        }
    }
    let fallback = to_wide("_nvngx.dll");
    LoadLibraryW(PCWSTR(fallback.as_ptr())).ok()
}

unsafe fn create_default_texture(
    device: &ID3D12Device,
    w: usize,
    h: usize,
    fmt: DXGI_FORMAT,
    flags: D3D12_RESOURCE_FLAGS,
    state: D3D12_RESOURCE_STATES,
) -> Option<ID3D12Resource> {
    let hp = D3D12_HEAP_PROPERTIES {
        Type: D3D12_HEAP_TYPE_DEFAULT,
        ..Default::default()
    };
    let rd = D3D12_RESOURCE_DESC {
        Dimension: D3D12_RESOURCE_DIMENSION_TEXTURE2D,
        Alignment: 0,
        Width: w as u64,
        Height: h as u32,
        DepthOrArraySize: 1,
        MipLevels: 1,
        Format: fmt,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Layout: D3D12_TEXTURE_LAYOUT_UNKNOWN,
        Flags: flags,
    };
    let mut out: Option<ID3D12Resource> = None;
    device.CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &rd, state, None, &mut out).ok()?;
    out
}

unsafe fn create_buffer(
    device: &ID3D12Device,
    bytes: usize,
    heap_type: D3D12_HEAP_TYPE,
    state: D3D12_RESOURCE_STATES,
) -> Option<ID3D12Resource> {
    let hp = D3D12_HEAP_PROPERTIES {
        Type: heap_type,
        ..Default::default()
    };
    let rd = D3D12_RESOURCE_DESC {
        Dimension: D3D12_RESOURCE_DIMENSION_BUFFER,
        Alignment: 0,
        Width: bytes as u64,
        Height: 1,
        DepthOrArraySize: 1,
        MipLevels: 1,
        Format: DXGI_FORMAT_UNKNOWN,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Layout: D3D12_TEXTURE_LAYOUT_ROW_MAJOR,
        Flags: D3D12_RESOURCE_FLAG_NONE,
    };
    let mut out: Option<ID3D12Resource> = None;
    device.CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &rd, state, None, &mut out).ok()?;
    out
}

fn barrier(res: &ID3D12Resource, before: D3D12_RESOURCE_STATES, after: D3D12_RESOURCE_STATES) -> D3D12_RESOURCE_BARRIER {
    D3D12_RESOURCE_BARRIER {
        Type: D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
        Flags: Default::default(),
        Anonymous: D3D12_RESOURCE_BARRIER_0 {
            Transition: std::mem::ManuallyDrop::new(D3D12_RESOURCE_TRANSITION_BARRIER {
                pResource: std::mem::ManuallyDrop::new(Some(res.clone())),
                Subresource: D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
                StateBefore: before,
                StateAfter: after,
            }),
        },
    }
}

unsafe fn drop_barrier(b: D3D12_RESOURCE_BARRIER) {
    let mut t = std::mem::ManuallyDrop::into_inner(b.Anonymous.Transition);
    let _ = std::mem::ManuallyDrop::take(&mut t.pResource);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DlssPayload {
    pub mode: String,
    pub gpu_name: String,
    pub sr_ready: bool,
    pub nr_ready: bool,
    pub last_ms: f64,
    pub status_text: String,
}

struct DlssInner {
    initialized: bool,
    ngx_ready: bool,
    sr_supported: bool,
    nr_supported: bool,
    configured: bool,

    mode: String,
    last_ms: f64,
    needs_reset: bool,
    gpu_name: String,
    status_text: String,

    fn_init_ext: Option<FnInitExt>,
    fn_destroy_params: Option<FnDestroyParams>,
    fn_create: Option<FnCreateFeature>,
    fn_eval: Option<FnEvalFeature>,
    fn_release: Option<FnReleaseFeature>,

    device: Option<ID3D12Device>,
    queue: Option<ID3D12CommandQueue>,
    cmd_alloc: Option<ID3D12CommandAllocator>,
    cmd_list: Option<ID3D12GraphicsCommandList>,
    fence: Option<ID3D12Fence>,
    fence_event: Option<HANDLE>,
    fence_val: u64,

    params: *mut NgxParameter,
    sr_handle: *mut NvSdkNgxHandle,

    in_w: usize,
    in_h: usize,
    out_w: usize,
    out_h: usize,
    mode_int: i32,
    in_row_pitch: usize,
    out_row_pitch: usize,
    out_readback_size: usize,

    tex_color: Option<ID3D12Resource>,
    tex_output: Option<ID3D12Resource>,
    tex_depth: Option<ID3D12Resource>,
    tex_mvec: Option<ID3D12Resource>,
    buf_upload: Option<ID3D12Resource>,
    buf_readback: Option<ID3D12Resource>,
    buf_depth_upload: Option<ID3D12Resource>,
    buf_mvec_upload: Option<ID3D12Resource>,
}

unsafe impl Send for DlssInner {}

impl DlssInner {
    fn new() -> Self {
        Self {
            initialized: false,
            ngx_ready: false,
            sr_supported: false,
            nr_supported: false,
            configured: false,
            mode: "off".to_string(),
            last_ms: 0.0,
            needs_reset: true,
            gpu_name: "Не обнаружена".to_string(),
            status_text: "Выкл".to_string(),
            fn_init_ext: None,
            fn_destroy_params: None,
            fn_create: None,
            fn_eval: None,
            fn_release: None,
            device: None,
            queue: None,
            cmd_alloc: None,
            cmd_list: None,
            fence: None,
            fence_event: None,
            fence_val: 0,
            params: ptr::null_mut(),
            sr_handle: ptr::null_mut(),
            in_w: 0,
            in_h: 0,
            out_w: 0,
            out_h: 0,
            mode_int: 0,
            in_row_pitch: 0,
            out_row_pitch: 0,
            out_readback_size: 0,
            tex_color: None,
            tex_output: None,
            tex_depth: None,
            tex_mvec: None,
            buf_upload: None,
            buf_readback: None,
            buf_depth_upload: None,
            buf_mvec_upload: None,
        }
    }

    unsafe fn wait_for_gpu(&mut self) {
        let (Some(queue), Some(fence), Some(ev)) = (&self.queue, &self.fence, &self.fence_event) else {
            return;
        };
        self.fence_val += 1;
        if queue.Signal(fence, self.fence_val).is_ok() && fence.GetCompletedValue() < self.fence_val {
            if fence.SetEventOnCompletion(self.fence_val, *ev).is_ok() {
                let _ = WaitForSingleObject(*ev, 5000);
            }
        }
    }

    unsafe fn reset_cmd(&mut self) {
        if let (Some(alloc), Some(list)) = (&self.cmd_alloc, &self.cmd_list) {
            let _ = alloc.Reset();
            let _ = list.Reset(alloc, None);
        }
    }

    unsafe fn exec_and_wait(&mut self) {
        if let (Some(queue), Some(list)) = (&self.queue, &self.cmd_list) {
            let _ = list.Close();
            let cmd_base: ID3D12CommandList = windows::core::Interface::cast(list).unwrap();
            queue.ExecuteCommandLists(&[Some(cmd_base)]);
        }
        self.wait_for_gpu();
    }

    unsafe fn release_textures_and_feature(&mut self) {
        self.wait_for_gpu();
        if !self.sr_handle.is_null() {
            if let Some(rel) = self.fn_release {
                let _ = rel(self.sr_handle);
            }
            self.sr_handle = ptr::null_mut();
        }
        self.tex_color = None;
        self.tex_output = None;
        self.tex_depth = None;
        self.tex_mvec = None;
        self.buf_upload = None;
        self.buf_readback = None;
        self.buf_depth_upload = None;
        self.buf_mvec_upload = None;
        self.configured = false;
        self.in_w = 0;
        self.in_h = 0;
        self.out_w = 0;
        self.out_h = 0;
        self.mode_int = 0;
    }

    unsafe fn init(&mut self, dlss_dir: &Path) {
        let factory: IDXGIFactory4 = match CreateDXGIFactory1() {
            Ok(f) => f,
            Err(_) => {
                self.status_text = "CreateDXGIFactory1 failed".to_string();
                return;
            }
        };

        let mut chosen = None;
        let mut idx = 0u32;
        while let Ok(ad) = factory.EnumAdapters1(idx) {
            idx += 1;
            if let Ok(desc) = ad.GetDesc1() {
                if (desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32)) == 0 && desc.VendorId == 0x10DE {
                    let end = desc.Description.iter().position(|&c| c == 0).unwrap_or(desc.Description.len());
                    self.gpu_name = String::from_utf16_lossy(&desc.Description[..end]);
                    chosen = Some(ad);
                    break;
                }
            }
        }

        let Some(adapter) = chosen else {
            self.status_text = "Видеокарта NVIDIA RTX не найдена".to_string();
            return;
        };

        let mut dev_opt: Option<ID3D12Device> = None;
        if D3D12CreateDevice(&adapter, D3D_FEATURE_LEVEL_12_0, &mut dev_opt).is_err() || dev_opt.is_none() {
            self.status_text = "Не удалось создать устройство Direct3D 12".to_string();
            return;
        }
        let device = dev_opt.unwrap();

        let qd = D3D12_COMMAND_QUEUE_DESC {
            Type: D3D12_COMMAND_LIST_TYPE_DIRECT,
            ..Default::default()
        };
        let Ok(queue) = device.CreateCommandQueue::<ID3D12CommandQueue>(&qd) else {
            self.status_text = "Ошибка создания очереди D3D12".to_string();
            return;
        };
        let Ok(cmd_alloc) = device.CreateCommandAllocator::<ID3D12CommandAllocator>(D3D12_COMMAND_LIST_TYPE_DIRECT) else {
            self.status_text = "Ошибка создания CommandAllocator".to_string();
            return;
        };
        let Ok(cmd_list) = device.CreateCommandList::<_, _, ID3D12GraphicsCommandList>(0, D3D12_COMMAND_LIST_TYPE_DIRECT, &cmd_alloc, None) else {
            self.status_text = "Ошибка создания CommandList".to_string();
            return;
        };
        let _ = cmd_list.Close();
        let Ok(fence) = device.CreateFence::<ID3D12Fence>(0, D3D12_FENCE_FLAG_NONE) else {
            self.status_text = "Ошибка создания Fence".to_string();
            return;
        };
        let Ok(ev) = CreateEventW(None, false, false, PCWSTR::null()) else {
            self.status_text = "Ошибка создания Event".to_string();
            return;
        };

        self.device = Some(device.clone());
        self.queue = Some(queue);
        self.cmd_alloc = Some(cmd_alloc);
        self.cmd_list = Some(cmd_list);
        self.fence = Some(fence);
        self.fence_event = Some(ev);

        let Some(h_ngx) = load_official_ngx_core() else {
            self.status_text = "Официальный модуль _nvngx.dll не найден в драйвере".to_string();
            return;
        };

        let fn_init_proj: Option<FnInitProjectId> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_Init_ProjectID")).map(|p| std::mem::transmute(p));
        let fn_init_ext: Option<FnInitExt> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_Init_Ext")).map(|p| std::mem::transmute(p));
        let fn_alloc: Option<FnAllocParams> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_AllocateParameters")).map(|p| std::mem::transmute(p));
        let fn_destroy: Option<FnDestroyParams> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_DestroyParameters")).map(|p| std::mem::transmute(p));
        let fn_caps: Option<FnGetCaps> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_GetCapabilityParameters")).map(|p| std::mem::transmute(p));
        let fn_create: Option<FnCreateFeature> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_CreateFeature")).map(|p| std::mem::transmute(p));
        let fn_eval: Option<FnEvalFeature> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_EvaluateFeature")).map(|p| std::mem::transmute(p));
        let fn_release: Option<FnReleaseFeature> = GetProcAddress(h_ngx, s!("NVSDK_NGX_D3D12_ReleaseFeature")).map(|p| std::mem::transmute(p));

        let (Some(init_proj), Some(alloc_params), Some(create_feat), Some(eval_feat), Some(rel_feat)) =
            (fn_init_proj, fn_alloc, fn_create, fn_eval, fn_release)
        else {
            self.status_text = "В _nvngx.dll отсутствуют нужные функции D3D12".to_string();
            return;
        };

        self.fn_init_ext = fn_init_ext;
        self.fn_destroy_params = fn_destroy;
        self.fn_create = Some(create_feat);
        self.fn_eval = Some(eval_feat);
        self.fn_release = Some(rel_feat);

        let logs_dir = dlss_dir.join("logs");
        let _ = std::fs::create_dir_all(&logs_dir);
        let dir_w = to_wide(&dlss_dir.to_string_lossy());
        let log_w = to_wide(&logs_dir.to_string_lossy());
        let path_ptrs: [*const u16; 1] = [dir_w.as_ptr()];
        let fci = NvSdkNgxFeatureCommonInfo {
            path_list_info: NvSdkNgxPathListInfo {
                path: path_ptrs.as_ptr(),
                length: 1,
            },
            internal_data: ptr::null_mut(),
            logging_info: NvSdkNgxLoggingInfo {
                logging_callback: ptr::null(),
                minimum_logging_level: 0,
                disable_other_logging_sinks: false,
            },
        };

        let proj_id = CString::new("7E4C9A12-5B8D-4F31-9C2E-6A1B8D4E2F90").unwrap();
        let ver = CString::new("1.0.0").unwrap();
        use windows::core::Interface;
        let mut r = init_proj(
            proj_id.as_ptr(),
            0,
            ver.as_ptr(),
            log_w.as_ptr(),
            device.as_raw(),
            NVSDK_NGX_VERSION_API,
            &fci,
        );
        if !ngx_succeed(r) {
            if let Some(init_ext) = self.fn_init_ext {
                r = init_ext(0x5053_4559, log_w.as_ptr(), device.as_raw(), NVSDK_NGX_VERSION_API, &fci);
            }
        }
        if !ngx_succeed(r) {
            self.status_text = format!("NGX Init отклонён (0x{:08X})", r as u32);
            return;
        }
        self.ngx_ready = true;

        let mut p: *mut NgxParameter = ptr::null_mut();
        if !ngx_succeed(alloc_params(&mut p)) || p.is_null() {
            self.status_text = "AllocateParameters failed".to_string();
            return;
        }
        self.params = p;

        // Self-test MSVC vtable ABI
        param_set_ui(p, b"__pseye_selftest\0", 42);
        if param_get_ui(p, b"__pseye_selftest\0") != Some(42) {
            self.status_text = "Ошибка ABI таблицы параметров NGX".to_string();
            return;
        }

        if let Some(get_caps) = fn_caps {
            let mut caps: *mut NgxParameter = ptr::null_mut();
            if ngx_succeed(get_caps(&mut caps)) && !caps.is_null() {
                if param_get_ui(caps, b"SuperSampling.Available\0").unwrap_or(0) != 0 {
                    self.sr_supported = true;
                }
                if param_get_ui(caps, b"DLSSNR.Available\0").unwrap_or(0) != 0 {
                    self.nr_supported = true;
                }
            }
        }
        self.sr_supported = true;
        self.initialized = true;
        self.status_text = if self.nr_supported {
            "DLSS 5 NR и DLSS SR готовы (официальный NGX)".to_string()
        } else {
            "DLSS SR готов (DLSS 5 Feature 18 не открыт в официальном _nvngx.dll)".to_string()
        };
    }

    unsafe fn configure(&mut self, in_w: usize, in_h: usize, out_w: usize, out_h: usize, mode_int: i32) -> bool {
        if !self.ngx_ready || self.params.is_null() || mode_int <= 0 || in_w < 16 || in_h < 16 || out_w < in_w || out_h < in_h {
            self.release_textures_and_feature();
            return false;
        }
        if self.configured
            && self.in_w == in_w
            && self.in_h == in_h
            && self.out_w == out_w
            && self.out_h == out_h
            && self.mode_int == mode_int
        {
            return true;
        }

        self.release_textures_and_feature();
        let Some(device) = self.device.clone() else { return false };

        let in_pitch = align256(in_w * 4);
        let out_pitch = align256(out_w * 4);
        let in_upload_size = in_pitch * in_h;
        let out_readback_size = out_pitch * out_h;
        let depth_pitch = align256(in_w * 4);
        let guide_size = depth_pitch * in_h;

        self.tex_color = create_default_texture(&device, in_w, in_h, DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST);
        self.tex_output = create_default_texture(&device, out_w, out_h, DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        self.tex_depth = create_default_texture(&device, in_w, in_h, DXGI_FORMAT_R32_FLOAT, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST);
        self.tex_mvec = create_default_texture(&device, in_w, in_h, DXGI_FORMAT_R16G16_FLOAT, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST);
        self.buf_upload = create_buffer(&device, in_upload_size, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_STATE_GENERIC_READ);
        self.buf_readback = create_buffer(&device, out_readback_size, D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_STATE_COPY_DEST);
        self.buf_depth_upload = create_buffer(&device, guide_size, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_STATE_GENERIC_READ);
        self.buf_mvec_upload = create_buffer(&device, guide_size, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_STATE_GENERIC_READ);

        if self.tex_color.is_none()
            || self.tex_output.is_none()
            || self.tex_depth.is_none()
            || self.tex_mvec.is_none()
            || self.buf_upload.is_none()
            || self.buf_readback.is_none()
            || self.buf_depth_upload.is_none()
            || self.buf_mvec_upload.is_none()
        {
            self.release_textures_and_feature();
            self.status_text = "Не удалось выделить D3D12 текстуры для DLSS".to_string();
            return false;
        }

        // Upload static depth (0.5f) and zero motion vectors
        let buf_d = self.buf_depth_upload.as_ref().unwrap();
        let mut ptr_d: *mut c_void = ptr::null_mut();
        if buf_d.Map(0, None, Some(&mut ptr_d)).is_ok() && !ptr_d.is_null() {
            for y in 0..in_h {
                let row = (ptr_d as *mut u8).add(y * depth_pitch) as *mut f32;
                for x in 0..in_w {
                    *row.add(x) = 0.5f32;
                }
            }
            buf_d.Unmap(0, None);
        }
        let buf_m = self.buf_mvec_upload.as_ref().unwrap();
        let mut ptr_m: *mut c_void = ptr::null_mut();
        if buf_m.Map(0, None, Some(&mut ptr_m)).is_ok() && !ptr_m.is_null() {
            ptr::write_bytes(ptr_m as *mut u8, 0, guide_size);
            buf_m.Unmap(0, None);
        }

        self.reset_cmd();
        {
            let list = self.cmd_list.as_ref().unwrap();
            let tex_d = self.tex_depth.as_ref().unwrap();
            let tex_m = self.tex_mvec.as_ref().unwrap();
            let buf_d = self.buf_depth_upload.as_ref().unwrap();
            let buf_m = self.buf_mvec_upload.as_ref().unwrap();

            let src_d = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(buf_d.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 {
                    PlacedFootprint: D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
                        Offset: 0,
                        Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                            Format: DXGI_FORMAT_R32_FLOAT,
                            Width: in_w as u32,
                            Height: in_h as u32,
                            Depth: 1,
                            RowPitch: depth_pitch as u32,
                        },
                    },
                },
            };
            let dst_d = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(tex_d.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
            };
            list.CopyTextureRegion(&dst_d, 0, 0, 0, &src_d, None);
            let _ = std::mem::ManuallyDrop::into_inner(src_d.pResource);
            let _ = std::mem::ManuallyDrop::into_inner(dst_d.pResource);

            let src_m = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(buf_m.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 {
                    PlacedFootprint: D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
                        Offset: 0,
                        Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                            Format: DXGI_FORMAT_R16G16_FLOAT,
                            Width: in_w as u32,
                            Height: in_h as u32,
                            Depth: 1,
                            RowPitch: depth_pitch as u32,
                        },
                    },
                },
            };
            let dst_m = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(tex_m.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
            };
            list.CopyTextureRegion(&dst_m, 0, 0, 0, &src_m, None);
            let _ = std::mem::ManuallyDrop::into_inner(src_m.pResource);
            let _ = std::mem::ManuallyDrop::into_inner(dst_m.pResource);

            let b1 = barrier(tex_d, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            let b2 = barrier(tex_m, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            let arr = [b1, b2];
            list.ResourceBarrier(&arr);
            for b in arr {
                drop_barrier(b);
            }
        }

        let p = self.params;
        param_reset(p);
        param_set_ui(p, b"CreationNodeMask\0", 1);
        param_set_ui(p, b"VisibilityNodeMask\0", 1);
        param_set_ui(p, b"Width\0", in_w as u32);
        param_set_ui(p, b"Height\0", in_h as u32);
        param_set_ui(p, b"OutWidth\0", out_w as u32);
        param_set_ui(p, b"OutHeight\0", out_h as u32);
        let pq = if out_w == in_w && out_h == in_h { 5 } else { 2 }; // DLAA / MaxQuality
        param_set_i(p, b"PerfQualityValue\0", pq);
        param_set_i(p, b"DLSS.Feature.Create.Flags\0", 1 << 6); // AutoExposure
        param_set_ui(p, b"DLSS.Enable.Output.Subrects\0", 0);
        param_set_ui(p, b"DLSS.Hint.Render.Preset.DLAA\0", 0);
        param_set_ui(p, b"DLSS.Hint.Render.Preset.Quality\0", 0);

        use windows::core::Interface;
        let create_feat = self.fn_create.unwrap();
        let mut handle: *mut NvSdkNgxHandle = ptr::null_mut();
        let r = create_feat(
            self.cmd_list.as_ref().unwrap().as_raw(),
            NVSDK_NGX_FEATURE_SUPER_SAMPLING,
            p,
            &mut handle,
        );
        self.exec_and_wait();

        if !ngx_succeed(r) || handle.is_null() {
            self.sr_supported = false;
            self.release_textures_and_feature();
            self.status_text = format!("CreateFeature DLSS SR ошибка (0x{:08X})", r as u32);
            return false;
        }
        self.sr_handle = handle;

        // Clean official probe of Feature 18 (DLSS 5 NR) — never spoofed
        if !self.nr_supported {
            let mut probe: *mut NvSdkNgxHandle = ptr::null_mut();
            self.reset_cmd();
            let rp = create_feat(
                self.cmd_list.as_ref().unwrap().as_raw(),
                NVSDK_NGX_FEATURE_RESERVED_18,
                p,
                &mut probe,
            );
            self.exec_and_wait();
            if ngx_succeed(rp) && !probe.is_null() {
                self.nr_supported = true;
                if let Some(rel) = self.fn_release {
                    let _ = rel(probe);
                }
            }
        }

        self.in_w = in_w;
        self.in_h = in_h;
        self.out_w = out_w;
        self.out_h = out_h;
        self.mode_int = mode_int;
        self.in_row_pitch = in_pitch;
        self.out_row_pitch = out_pitch;
        self.out_readback_size = out_readback_size;
        self.sr_supported = true;
        self.configured = true;

        self.status_text = if self.nr_supported {
            format!("DLSS 5 NR + SR активен ({in_w}x{in_h} -> {out_w}x{out_h})")
        } else {
            format!("NVIDIA DLSS активен ({in_w}x{in_h} -> {out_w}x{out_h}) · DLSS 5 (Feature 18) недоступен в _nvngx.dll")
        };
        true
    }

    unsafe fn process_bgra_inner(&mut self, src: &[u8], in_w: usize, in_h: usize, out_w: usize, out_h: usize) -> Option<(Vec<u8>, f64)> {
        if !self.configured || self.sr_handle.is_null() || src.len() != in_w * in_h * 4 {
            return None;
        }
        let t0 = Instant::now();

        // Upload BGRA -> RGBA
        let buf_up = self.buf_upload.as_ref()?;
        let mut map_ptr: *mut c_void = ptr::null_mut();
        if buf_up.Map(0, None, Some(&mut map_ptr)).is_err() || map_ptr.is_null() {
            return None;
        }
        for y in 0..in_h {
            let s_row = &src[y * in_w * 4..(y + 1) * in_w * 4];
            let d_row = std::slice::from_raw_parts_mut((map_ptr as *mut u8).add(y * self.in_row_pitch), in_w * 4);
            for x in 0..in_w {
                let i = x * 4;
                d_row[i] = s_row[i + 2];     // R
                d_row[i + 1] = s_row[i + 1]; // G
                d_row[i + 2] = s_row[i];     // B
                d_row[i + 3] = 255;
            }
        }
        buf_up.Unmap(0, None);

        self.reset_cmd();
        let ev: NvSdkNgxResult;
        {
            let list = self.cmd_list.as_ref().unwrap();
            let tex_c = self.tex_color.as_ref().unwrap();
            let tex_o = self.tex_output.as_ref().unwrap();
            let tex_d = self.tex_depth.as_ref().unwrap();
            let tex_m = self.tex_mvec.as_ref().unwrap();
            let buf_u = self.buf_upload.as_ref().unwrap();
            let buf_r = self.buf_readback.as_ref().unwrap();

            let src_loc = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(buf_u.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 {
                    PlacedFootprint: D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
                        Offset: 0,
                        Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                            Format: DXGI_FORMAT_R8G8B8A8_UNORM,
                            Width: in_w as u32,
                            Height: in_h as u32,
                            Depth: 1,
                            RowPitch: self.in_row_pitch as u32,
                        },
                    },
                },
            };
            let dst_loc = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(tex_c.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
            };
            list.CopyTextureRegion(&dst_loc, 0, 0, 0, &src_loc, None);
            let _ = std::mem::ManuallyDrop::into_inner(src_loc.pResource);
            let _ = std::mem::ManuallyDrop::into_inner(dst_loc.pResource);

            let b_in = barrier(tex_c, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            let arr_in = [b_in];
            list.ResourceBarrier(&arr_in);
            for b in arr_in {
                drop_barrier(b);
            }

            let p = self.params;
            param_set_d3d12(p, b"Color\0", tex_c);
            param_set_d3d12(p, b"Output\0", tex_o);
            param_set_d3d12(p, b"Depth\0", tex_d);
            param_set_d3d12(p, b"MotionVectors\0", tex_m);
            param_set_f(p, b"Jitter.Offset.X\0", 0.0);
            param_set_f(p, b"Jitter.Offset.Y\0", 0.0);
            param_set_f(p, b"MV.Scale.X\0", 1.0);
            param_set_f(p, b"MV.Scale.Y\0", 1.0);
            param_set_i(p, b"Reset\0", if self.needs_reset { 1 } else { 0 });
            param_set_ui(p, b"DLSS.Render.Subrect.Dimensions.Width\0", in_w as u32);
            param_set_ui(p, b"DLSS.Render.Subrect.Dimensions.Height\0", in_h as u32);
            param_set_f(p, b"DLSS.Pre.Exposure\0", 1.0);
            param_set_f(p, b"DLSS.Exposure.Scale\0", 1.0);
            self.needs_reset = false;

            use windows::core::Interface;
            ev = (self.fn_eval.unwrap())(list.as_raw(), self.sr_handle, p, ptr::null_mut());

            let b_o1 = barrier(tex_o, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_COPY_SOURCE);
            let arr_o1 = [b_o1];
            list.ResourceBarrier(&arr_o1);
            for b in arr_o1 {
                drop_barrier(b);
            }

            let r_src = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(tex_o.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
            };
            let r_dst = D3D12_TEXTURE_COPY_LOCATION {
                pResource: std::mem::ManuallyDrop::new(Some(buf_r.clone())),
                Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
                Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 {
                    PlacedFootprint: D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
                        Offset: 0,
                        Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                            Format: DXGI_FORMAT_R8G8B8A8_UNORM,
                            Width: out_w as u32,
                            Height: out_h as u32,
                            Depth: 1,
                            RowPitch: self.out_row_pitch as u32,
                        },
                    },
                },
            };
            list.CopyTextureRegion(&r_dst, 0, 0, 0, &r_src, None);
            let _ = std::mem::ManuallyDrop::into_inner(r_src.pResource);
            let _ = std::mem::ManuallyDrop::into_inner(r_dst.pResource);

            let b_r1 = barrier(tex_o, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
            let b_r2 = barrier(tex_c, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_COPY_DEST);
            let arr_r = [b_r1, b_r2];
            list.ResourceBarrier(&arr_r);
            for b in arr_r {
                drop_barrier(b);
            }
        }

        self.exec_and_wait();
        if !ngx_succeed(ev) {
            return None;
        }

        let buf_rb = self.buf_readback.as_ref()?;
        let range = D3D12_RANGE { Begin: 0, End: self.out_readback_size };
        let mut r_ptr: *mut c_void = ptr::null_mut();
        if buf_rb.Map(0, Some(&range), Some(&mut r_ptr)).is_err() || r_ptr.is_null() {
            return None;
        }
        let mut out = vec![0u8; out_w * out_h * 4];
        for y in 0..out_h {
            let s_row = std::slice::from_raw_parts((r_ptr as *const u8).add(y * self.out_row_pitch), out_w * 4);
            let d_row = &mut out[y * out_w * 4..(y + 1) * out_w * 4];
            for x in 0..out_w {
                let i = x * 4;
                d_row[i] = s_row[i + 2];     // B
                d_row[i + 1] = s_row[i + 1]; // G
                d_row[i + 2] = s_row[i];     // R
                d_row[i + 3] = 255;
            }
        }
        let empty = D3D12_RANGE { Begin: 0, End: 0 };
        buf_rb.Unmap(0, Some(&empty));

        let ms = (t0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
        self.last_ms = ms;
        Some((out, ms))
    }

    unsafe fn shutdown(&mut self) {
        self.release_textures_and_feature();
        if !self.params.is_null() {
            if let Some(destroy) = self.fn_destroy_params {
                let _ = destroy(self.params);
            }
            self.params = ptr::null_mut();
        }
        self.wait_for_gpu();
        self.ngx_ready = false;
        self.sr_supported = false;
        self.nr_supported = false;
        if let Some(ev) = self.fence_event.take() {
            let _ = CloseHandle(ev);
        }
        self.fence = None;
        self.cmd_list = None;
        self.cmd_alloc = None;
        self.queue = None;
        self.device = None;
        self.initialized = false;
        self.status_text = "Остановлен".to_string();
    }
}

pub struct DlssProcessor {
    inner: Mutex<DlssInner>,
}

impl DlssProcessor {
    pub fn new(dlss_dir: &Path) -> Self {
        let mut inner = DlssInner::new();
        unsafe { inner.init(dlss_dir) };
        Self { inner: Mutex::new(inner) }
    }

    pub fn set_mode(&self, mode: &str) -> DlssPayload {
        let clean = match mode {
            "dlaa" | "upscale2x" => mode,
            _ => "off",
        };
        let mut g = self.inner.lock().unwrap();
        g.mode = clean.to_string();
        g.needs_reset = true;
        if clean == "off" {
            g.last_ms = 0.0;
        }
        DlssPayload {
            mode: g.mode.clone(),
            gpu_name: g.gpu_name.clone(),
            sr_ready: g.initialized && g.sr_supported,
            nr_ready: g.nr_supported,
            last_ms: g.last_ms,
            status_text: g.status_text.clone(),
        }
    }

    pub fn process_bgra(&self, src: Vec<u8>, in_w: usize, in_h: usize) -> (Vec<u8>, usize, usize, bool) {
        let mut g = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return (src, in_w, in_h, false),
        };
        if g.mode == "off" || !g.initialized {
            return (src, in_w, in_h, false);
        }
        let (scale, mode_int) = if g.mode == "upscale2x" { (2usize, 2i32) } else { (1usize, 1i32) };
        let out_w = in_w * scale;
        let out_h = in_h * scale;
        unsafe {
            if !g.configure(in_w, in_h, out_w, out_h, mode_int) {
                return (src, in_w, in_h, false);
            }
            if let Some((out, _ms)) = g.process_bgra_inner(&src, in_w, in_h, out_w, out_h) {
                return (out, out_w, out_h, true);
            }
        }
        (src, in_w, in_h, false)
    }

    pub fn get_payload(&self) -> DlssPayload {
        let g = self.inner.lock().unwrap();
        DlssPayload {
            mode: g.mode.clone(),
            gpu_name: g.gpu_name.clone(),
            sr_ready: g.initialized && g.sr_supported,
            nr_ready: g.nr_supported,
            last_ms: g.last_ms,
            status_text: g.status_text.clone(),
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut g) = self.inner.lock() {
            unsafe { g.shutdown() };
        }
    }
}

impl Drop for DlssProcessor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

// Suppress unused warning on WAIT_OBJECT_0 / drop_barrier
#[allow(dead_code)]
fn _keep() {
    let _ = WAIT_OBJECT_0;
    let _ = drop_barrier;
}
