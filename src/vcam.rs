use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr;
use std::sync::Mutex;

use image::imageops::{resize, FilterType};
use image::RgbaImage;
use serde::Serialize;
use windows::core::{PCWSTR, s};
use windows::Win32::Foundation::{CloseHandle, FreeLibrary, HANDLE, HMODULE, INVALID_HANDLE_VALUE};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Memory::{
    CreateFileMappingW, MapViewOfFile, UnmapViewOfFile, FILE_MAP_ALL_ACCESS,
    MEMORY_MAPPED_VIEW_ADDRESS, PAGE_READWRITE,
};
use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

pub const VCAM_NAME: &str = "PS3 Eye Color Studio";
pub const VCAM_CLSID: &str = "{7E4C9A12-5B8D-4F31-9C2E-6A1B8D4E2F90}";
pub const VCAM_VIDCAT: &str = "{860BB310-5D01-11d0-BD3B-00A0C911CE86}";
pub const VCAM_SHM_NAME: &str = "PSEyeColorStudioVcam";
pub const VCAM_SHM_MAGIC: u32 = 0x5053_4559;
pub const VCAM_SHM_VERSION: u32 = 1;
pub const VCAM_MAX_W: usize = 1280;
pub const VCAM_MAX_H: usize = 720;
pub const VCAM_HDR_BYTES: usize = 64;
pub const VCAM_SLOT_BYTES: usize = VCAM_MAX_W * VCAM_MAX_H * 4;
pub const VCAM_TOTAL_BYTES: usize = VCAM_HDR_BYTES + 2 * VCAM_SLOT_BYTES;

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn reg_key_exists(root: HKEY, subkey: &str) -> bool {
    let w = to_wide(subkey);
    let mut hk = HKEY::default();
    let rc = unsafe { RegOpenKeyExW(root, PCWSTR(w.as_ptr()), 0, KEY_READ, &mut hk) };
    if rc.is_ok() {
        let _ = unsafe { RegCloseKey(hk) };
        true
    } else {
        false
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VcamRegStatus {
    pub dll_exists: bool,
    pub registered_user: bool,
    pub registered_system: bool,
}

pub fn get_vcam_registration_status(vcam_dll: &Path) -> VcamRegStatus {
    let hklm_path = format!(r"SOFTWARE\Classes\CLSID\{VCAM_VIDCAT}\Instance\{VCAM_CLSID}");
    let hkcu_path = format!(r"Software\Classes\CLSID\{VCAM_VIDCAT}\Instance\{VCAM_CLSID}");
    VcamRegStatus {
        dll_exists: vcam_dll.exists(),
        registered_user: reg_key_exists(HKEY_CURRENT_USER, &hkcu_path),
        registered_system: reg_key_exists(HKEY_LOCAL_MACHINE, &hklm_path),
    }
}

type DllRegFn = unsafe extern "system" fn() -> i32;

fn call_dll_reg_export(vcam_dll: &Path, export: windows::core::PCSTR, ok_msg: &str, err_prefix: &str) -> (bool, String) {
    if !vcam_dll.exists() {
        return (false, r"Не найден файл native\PSEyeVirtualCam64.dll".to_string());
    }
    let w = to_wide(&vcam_dll.to_string_lossy());
    let hmod: HMODULE = match unsafe { LoadLibraryW(PCWSTR(w.as_ptr())) } {
        Ok(h) => h,
        Err(e) => return (false, format!("Ошибка загрузки DLL: {e}")),
    };
    let res = unsafe {
        match GetProcAddress(hmod, export) {
            Some(proc_addr) => {
                let func: DllRegFn = std::mem::transmute(proc_addr);
                let hr = func();
                if hr == 0 {
                    (true, ok_msg.to_string())
                } else {
                    (false, format!("{err_prefix} (hr=0x{:08X})", hr as u32))
                }
            }
            None => (false, "Экспорт не найден в DLL".to_string()),
        }
    };
    let _ = unsafe { FreeLibrary(hmod) };
    res
}

pub fn register_vcam_user(vcam_dll: &Path) -> (bool, String) {
    call_dll_reg_export(
        vcam_dll,
        s!("DllRegisterUser"),
        "Виртуальная камера зарегистрирована для текущего пользователя",
        "Ошибка регистрации",
    )
}

pub fn unregister_vcam_user(vcam_dll: &Path) -> (bool, String) {
    call_dll_reg_export(
        vcam_dll,
        s!("DllUnregisterUser"),
        "Виртуальная камера удалена (пользователь)",
        "Ошибка удаления",
    )
}

pub fn register_vcam_system_uac(vcam_dll: &Path) -> (bool, String) {
    if !vcam_dll.exists() {
        return (false, r"Не найден файл native\PSEyeVirtualCam64.dll".to_string());
    }
    let op = to_wide("runas");
    let exe = to_wide("regsvr32.exe");
    let args = to_wide(&format!(r#"/s "{}""#, vcam_dll.to_string_lossy()));
    let h = unsafe { ShellExecuteW(None, PCWSTR(op.as_ptr()), PCWSTR(exe.as_ptr()), PCWSTR(args.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL) };
    if (h.0 as isize) > 32 {
        (true, "Запрошена установка для всех приложений (подтвердите UAC)".to_string())
    } else {
        (false, "Установка отменена или не удалось запросить права администратора".to_string())
    }
}

pub fn unregister_vcam_system_uac(vcam_dll: &Path) -> (bool, String) {
    if !vcam_dll.exists() {
        return (false, r"Не найден файл native\PSEyeVirtualCam64.dll".to_string());
    }
    let op = to_wide("runas");
    let exe = to_wide("regsvr32.exe");
    let args = to_wide(&format!(r#"/s /u "{}""#, vcam_dll.to_string_lossy()));
    let h = unsafe { ShellExecuteW(None, PCWSTR(op.as_ptr()), PCWSTR(exe.as_ptr()), PCWSTR(args.as_ptr()), PCWSTR::null(), SW_SHOWNORMAL) };
    if (h.0 as isize) > 32 {
        (true, "Запрошено удаление из системы (подтвердите UAC)".to_string())
    } else {
        (false, "Удаление отменено".to_string())
    }
}

struct VcamInner {
    mapping: Option<HANDLE>,
    view: Option<*mut u8>,
    active: bool,
    write_index: usize,
    seq: u64,
}

unsafe impl Send for VcamInner {}

impl VcamInner {
    fn ensure_shm(&mut self) -> Option<*mut u8> {
        if let Some(ptr) = self.view {
            return Some(ptr);
        }
        let name = to_wide(VCAM_SHM_NAME);
        let size_lo = (VCAM_TOTAL_BYTES & 0xFFFF_FFFF) as u32;
        let size_hi = ((VCAM_TOTAL_BYTES as u64) >> 32) as u32;
        let handle = unsafe {
            CreateFileMappingW(
                INVALID_HANDLE_VALUE,
                None,
                PAGE_READWRITE,
                size_hi,
                size_lo,
                PCWSTR(name.as_ptr()),
            )
            .ok()?
        };
        let addr = unsafe { MapViewOfFile(handle, FILE_MAP_ALL_ACCESS, 0, 0, VCAM_TOTAL_BYTES) };
        if addr.Value.is_null() {
            let _ = unsafe { CloseHandle(handle) };
            return None;
        }
        self.mapping = Some(handle);
        self.view = Some(addr.Value as *mut u8);
        self.view
    }

    fn close_shm(&mut self) {
        self.active = false;
        if let Some(ptr) = self.view.take() {
            unsafe {
                let hdr = std::slice::from_raw_parts_mut(ptr, VCAM_HDR_BYTES);
                hdr[8..12].copy_from_slice(&0u32.to_le_bytes());
                let _ = UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS { Value: ptr as *mut _ });
            }
        }
        if let Some(h) = self.mapping.take() {
            let _ = unsafe { CloseHandle(h) };
        }
    }
}

impl Drop for VcamInner {
    fn drop(&mut self) {
        self.close_shm();
    }
}

pub struct VirtualCamWriter {
    inner: Mutex<VcamInner>,
}

impl VirtualCamWriter {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(VcamInner {
                mapping: None,
                view: None,
                active: false,
                write_index: 0,
                seq: 0,
            }),
        }
    }

    pub fn is_active(&self) -> bool {
        self.inner.lock().map(|g| g.active).unwrap_or(false)
    }

    pub fn seq(&self) -> u64 {
        self.inner.lock().map(|g| g.seq).unwrap_or(0)
    }

    pub fn start(&self) {
        let mut g = self.inner.lock().unwrap();
        if let Some(base) = g.ensure_shm() {
            g.active = true;
            let now_ms = unsafe { GetTickCount64() };
            unsafe {
                let hdr = std::slice::from_raw_parts_mut(base, VCAM_HDR_BYTES);
                hdr[0..4].copy_from_slice(&VCAM_SHM_MAGIC.to_le_bytes());
                hdr[4..8].copy_from_slice(&VCAM_SHM_VERSION.to_le_bytes());
                hdr[8..12].copy_from_slice(&1u32.to_le_bytes());
                hdr[40..48].copy_from_slice(&now_ms.to_le_bytes());
            }
        }
    }

    pub fn stop(&self) {
        let mut g = self.inner.lock().unwrap();
        g.active = false;
        if let Some(base) = g.view {
            unsafe {
                let hdr = std::slice::from_raw_parts_mut(base, VCAM_HDR_BYTES);
                hdr[8..12].copy_from_slice(&0u32.to_le_bytes());
            }
        }
    }

    pub fn close(&self) {
        if let Ok(mut g) = self.inner.lock() {
            g.close_shm();
        }
    }

    pub fn write_frame(&self, mut width: usize, mut height: usize, bottom_up: bool, rgba: &[u8]) -> bool {
        if width < 16 || height < 16 || rgba.len() != width * height * 4 {
            return false;
        }

        // Fit inside 1280x720 shared-memory slot (preserves binary compatibility with loaded PSEyeVirtualCam64.dll)
        let resized: Vec<u8>;
        let src_bytes: &[u8] = if width > VCAM_MAX_W || height > VCAM_MAX_H {
            let scale = (VCAM_MAX_W as f64 / width as f64).min(VCAM_MAX_H as f64 / height as f64);
            let nw = ((width as f64 * scale).round() as usize).max(16);
            let nh = ((height as f64 * scale).round() as usize).max(16);
            match RgbaImage::from_raw(width as u32, height as u32, rgba.to_vec()) {
                Some(img) => {
                    let out = resize(&img, nw as u32, nh as u32, FilterType::Triangle);
                    resized = out.into_raw();
                    width = nw;
                    height = nh;
                    &resized
                }
                None => return false,
            }
        } else {
            rgba
        };

        if src_bytes.len() > VCAM_SLOT_BYTES {
            return false;
        }

        let mut g = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return false,
        };
        if !g.active {
            return false;
        }
        let base = match g.ensure_shm() {
            Some(p) => p,
            None => return false,
        };

        let next_slot = 1 - g.write_index;
        let offset = VCAM_HDR_BYTES + next_slot * VCAM_SLOT_BYTES;
        g.write_index = next_slot;
        g.seq += 1;
        let seq = g.seq;
        let now_ms = unsafe { GetTickCount64() };

        unsafe {
            ptr::copy_nonoverlapping(src_bytes.as_ptr(), base.add(offset), src_bytes.len());
            let hdr = std::slice::from_raw_parts_mut(base, VCAM_HDR_BYTES);
            hdr[0..4].copy_from_slice(&VCAM_SHM_MAGIC.to_le_bytes());
            hdr[4..8].copy_from_slice(&VCAM_SHM_VERSION.to_le_bytes());
            hdr[8..12].copy_from_slice(&1u32.to_le_bytes());
            hdr[12..16].copy_from_slice(&(width as u32).to_le_bytes());
            hdr[16..20].copy_from_slice(&(height as u32).to_le_bytes());
            hdr[20..24].copy_from_slice(&(if bottom_up { 1u32 } else { 0u32 }).to_le_bytes());
            hdr[24..28].copy_from_slice(&(next_slot as u32).to_le_bytes());
            hdr[28..32].copy_from_slice(&0u32.to_le_bytes());
            hdr[32..40].copy_from_slice(&seq.to_le_bytes());
            hdr[40..48].copy_from_slice(&now_ms.to_le_bytes());
        }
        true
    }
}
