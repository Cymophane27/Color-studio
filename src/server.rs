use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Path as AxumPath, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Local;
use futures_util::{SinkExt, StreamExt};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Notify;

use crate::capture::{CameraCapture, DemoSceneGenerator};
use crate::dlss::DlssProcessor;
use crate::vcam::{
    get_vcam_registration_status, register_vcam_system_uac, register_vcam_user,
    unregister_vcam_system_uac, unregister_vcam_user, VirtualCamWriter, VCAM_CLSID, VCAM_NAME,
};

pub const DEMO_ID: &str = "__demo__";

#[derive(Debug, Clone, Serialize)]
pub struct CameraMode {
    pub id: String,
    pub label: String,
    pub width: i32,
    pub height: i32,
    pub fps: i32,
}

pub fn camera_modes() -> Vec<CameraMode> {
    vec![
        CameraMode { id: "640x480@60".into(), label: "640×480 @ 60 FPS (HQ)".into(), width: 640, height: 480, fps: 60 },
        CameraMode { id: "640x480@30".into(), label: "640×480 @ 30 FPS (Эконом)".into(), width: 640, height: 480, fps: 30 },
        CameraMode { id: "640x480@15".into(), label: "640×480 @ 15 FPS".into(), width: 640, height: 480, fps: 15 },
        CameraMode { id: "320x240@60".into(), label: "320×240 @ 60 FPS (Быстрый)".into(), width: 320, height: 240, fps: 60 },
        CameraMode { id: "320x240@30".into(), label: "320×240 @ 30 FPS".into(), width: 320, height: 240, fps: 30 },
        CameraMode { id: "320x240@15".into(), label: "320×240 @ 15 FPS".into(), width: 320, height: 240, fps: 15 },
    ]
}

fn read_json_file(path: &Path, default: Value) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(default)
}

fn write_json_file(path: &Path, val: &Value) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string_pretty(val) {
        let _ = fs::write(path, s);
    }
}

fn open_folder_shell(dir: &Path) {
    let _ = fs::create_dir_all(dir);
    let _ = std::process::Command::new("explorer").arg(dir).spawn();
}

fn strip_bg_prefix(stem: &str) -> String {
    // Strip "bg_YYYYMMDD_HHMMSS_" prefix if present
    let bytes = stem.as_bytes();
    if bytes.len() > 19
        && &bytes[0..3] == b"bg_"
        && bytes[3..11].iter().all(|b| b.is_ascii_digit())
        && bytes[11] == b'_'
        && bytes[12..18].iter().all(|b| b.is_ascii_digit())
        && bytes[18] == b'_'
    {
        let rest = &stem[19..];
        if !rest.is_empty() {
            return rest.to_string();
        }
    }
    stem.to_string()
}

fn sanitize_stem(raw: &str) -> String {
    let stem = Path::new(raw).file_stem().and_then(|s| s.to_str()).unwrap_or("photo");
    let mut out = String::new();
    let mut prev_us = false;
    for ch in stem.chars() {
        if ch.is_alphanumeric() || ch == '-' {
            out.push(ch);
            prev_us = false;
        } else if !prev_us && !out.is_empty() {
            out.push('_');
            prev_us = true;
        }
    }
    let trimmed = out.trim_matches('_').chars().take(40).collect::<String>();
    if trimmed.is_empty() { "photo".to_string() } else { trimmed }
}

fn hex_uid8() -> String {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let pid = std::process::id() as u128;
    format!("{:08x}", ((nanos ^ (pid << 17)) & 0xFFFF_FFFF) as u32)
}

#[derive(Debug, Clone, Serialize)]
pub struct BgEntry {
    pub id: String,
    pub name: String,
    pub filename: String,
    pub url: String,
    #[serde(rename = "isGif")]
    pub is_gif: bool,
}

fn list_backgrounds(bg_dir: &Path) -> Vec<BgEntry> {
    let _ = fs::create_dir_all(bg_dir);
    let mut entries: Vec<(SystemTime, PathBuf)> = Vec::new();
    if let Ok(rd) = fs::read_dir(bg_dir) {
        for item in rd.flatten() {
            let p = item.path();
            if p.is_file() {
                let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
                if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif") {
                    let mtime = item.metadata().and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH);
                    entries.push((mtime, p));
                }
            }
        }
    }
    entries.sort_by(|a, b| b.0.cmp(&a.0));
    entries
        .into_iter()
        .filter_map(|(_, p)| {
            let filename = p.file_name()?.to_str()?.to_string();
            let stem = p.file_stem()?.to_str()?.to_string();
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            Some(BgEntry {
                id: filename.clone(),
                name: strip_bg_prefix(&stem),
                url: format!("/backgrounds/{filename}"),
                filename,
                is_gif: ext == "gif",
            })
        })
        .collect()
}

struct BackendState {
    devices: Vec<String>,
    current_device: String,
    current_mode: CameraMode,
    is_demo: bool,
    status_level: String,
    status_text: String,
    params: Value,
}

pub struct StudioBackend {
    pub base_dir: PathBuf,
    pub web_dir: PathBuf,
    pub captures_dir: PathBuf,
    pub backgrounds_dir: PathBuf,
    pub presets_dir: PathBuf,
    pub user_presets_file: PathBuf,
    pub state_file: PathBuf,
    pub vcam_dll: PathBuf,

    pub cap: CameraCapture,
    pub dlss: DlssProcessor,
    pub vcam: VirtualCamWriter,
    pub demo: DemoSceneGenerator,

    state: Mutex<BackendState>,
    on_show: Option<Arc<dyn Fn() + Send + Sync>>,
    on_smoke_done: Option<Arc<dyn Fn(String) + Send + Sync>>,
}

impl StudioBackend {
    pub fn new(
        base_dir: PathBuf,
        on_show: Option<Arc<dyn Fn() + Send + Sync>>,
        on_smoke_done: Option<Arc<dyn Fn(String) + Send + Sync>>,
    ) -> Arc<Self> {
        let native_dir = base_dir.join("native");
        let web_dir = base_dir.join("web");
        let captures_dir = base_dir.join("captures");
        let backgrounds_dir = base_dir.join("backgrounds");
        let presets_dir = base_dir.join("presets");
        let user_presets_file = presets_dir.join("user_presets.json");
        let state_file = presets_dir.join("last_state.json");
        let vcam_dll = native_dir.join("PSEyeVirtualCam64.dll");
        let dlss_dir = native_dir.join("dlss");

        let _ = fs::create_dir_all(&captures_dir);
        let _ = fs::create_dir_all(&backgrounds_dir);
        let _ = fs::create_dir_all(&presets_dir);

        let reg = get_vcam_registration_status(&vcam_dll);
        if reg.dll_exists && !reg.registered_user && !reg.registered_system {
            let _ = register_vcam_user(&vcam_dll);
        }

        let mut saved = read_json_file(&state_file, json!({}));
        if !saved.is_object() {
            saved = json!({});
        }

        let cap = CameraCapture::new();
        let dlss = DlssProcessor::new(&dlss_dir);
        if let Some(m) = saved.get("dlss_mode").and_then(|v| v.as_str()) {
            if matches!(m, "dlaa" | "upscale2x") {
                dlss.set_mode(m);
            }
        }
        let vcam = VirtualCamWriter::new();

        let modes = camera_modes();
        let default_mode = modes[0].clone();
        let backend = Arc::new(Self {
            base_dir,
            web_dir,
            captures_dir,
            backgrounds_dir,
            presets_dir,
            user_presets_file,
            state_file,
            vcam_dll,
            cap,
            dlss,
            vcam,
            demo: DemoSceneGenerator,
            state: Mutex::new(BackendState {
                devices: Vec::new(),
                current_device: DEMO_ID.to_string(),
                current_mode: default_mode,
                is_demo: true,
                status_level: "warn".to_string(),
                status_text: "Подключение...".to_string(),
                params: saved,
            }),
            on_show,
            on_smoke_done,
        });

        let devs = backend.refresh_devices();
        {
            let mut st = backend.state.lock().unwrap();
            st.current_device = devs.first().cloned().unwrap_or_else(|| DEMO_ID.to_string());
        }
        backend.start_current_device();
        backend
    }

    pub fn refresh_devices(&self) -> Vec<String> {
        let raw = self.cap.list_devices();
        let filtered: Vec<String> = raw
            .into_iter()
            .filter(|d| d.trim().to_lowercase() != VCAM_NAME.to_lowercase())
            .collect();
        let real_cams: Vec<String> = filtered
            .iter()
            .filter(|d| {
                let l = d.to_lowercase();
                !l.contains("virtual") && !l.contains("obs")
            })
            .cloned()
            .collect();
        let devs = if !real_cams.is_empty() { real_cams } else { filtered };
        if let Ok(mut st) = self.state.lock() {
            st.devices = devs.clone();
        }
        devs
    }

    pub fn start_current_device(&self) {
        let (device, mode) = {
            let st = self.state.lock().unwrap();
            (st.current_device.clone(), st.current_mode.clone())
        };
        if device == DEMO_ID {
            self.cap.stop();
            let mut st = self.state.lock().unwrap();
            st.is_demo = true;
            st.status_level = "warn".to_string();
            st.status_text = "Демо-режим (тестовая сцена)".to_string();
            return;
        }
        let (ok, aw, ah, err) = self.cap.start(&device, mode.width, mode.height, mode.fps);
        let mut st = self.state.lock().unwrap();
        if ok {
            st.is_demo = false;
            st.status_level = "ok".to_string();
            st.status_text = format!("{device} · {aw}×{ah}");
        } else {
            st.is_demo = true;
            st.status_level = "err".to_string();
            st.status_text = format!(
                "Камера недоступна ({}) — демо-режим",
                if err.is_empty() { "недоступна" } else { &err }
            );
        }
    }

    pub fn switch_camera(&self, device: Option<String>, mode_id: Option<String>) -> Value {
        if let Some(dev) = device {
            if dev == "__refresh__" {
                let devs = self.refresh_devices();
                let mut st = self.state.lock().unwrap();
                if st.current_device != DEMO_ID && !devs.contains(&st.current_device) {
                    st.current_device = devs.first().cloned().unwrap_or_else(|| DEMO_ID.to_string());
                }
            } else {
                let mut st = self.state.lock().unwrap();
                st.current_device = dev;
            }
        }
        if let Some(mid) = mode_id {
            if let Some(m) = camera_modes().into_iter().find(|m| m.id == mid) {
                let mut st = self.state.lock().unwrap();
                st.current_mode = m;
            }
        }
        self.start_current_device();
        self.get_status_payload()
    }

    pub fn get_vcam_payload(&self) -> Value {
        let reg = get_vcam_registration_status(&self.vcam_dll);
        json!({
            "active": self.vcam.is_active(),
            "cameraName": VCAM_NAME,
            "clsid": VCAM_CLSID,
            "dllExists": reg.dll_exists,
            "registeredUser": reg.registered_user,
            "registeredSystem": reg.registered_system,
        })
    }

    pub fn get_status_payload(&self) -> Value {
        let st = self.state.lock().unwrap();
        json!({
            "devices": st.devices,
            "currentDevice": st.current_device,
            "modes": camera_modes(),
            "currentMode": st.current_mode.id,
            "isDemo": st.is_demo,
            "statusLevel": st.status_level,
            "statusText": st.status_text,
            "capturesDir": self.captures_dir.to_string_lossy(),
            "vcam": self.get_vcam_payload(),
            "dlss": self.dlss.get_payload(),
        })
    }

    pub fn snapshot_capture_state(&self) -> (bool, CameraMode) {
        let st = self.state.lock().unwrap();
        (st.is_demo, st.current_mode.clone())
    }

    pub fn get_params(&self) -> Value {
        self.state.lock().unwrap().params.clone()
    }

    pub fn update_params(&self, data: Value) {
        if data.is_object() {
            let mut st = self.state.lock().unwrap();
            st.params = data.clone();
            drop(st);
            write_json_file(&self.state_file, &data);
        }
    }

    pub fn set_dlss_mode(&self, mode: &str) -> Value {
        let payload = self.dlss.set_mode(mode);
        let mut st = self.state.lock().unwrap();
        if let Some(obj) = st.params.as_object_mut() {
            obj.insert("dlss_mode".to_string(), json!(payload.mode));
        }
        let params_clone = st.params.clone();
        drop(st);
        write_json_file(&self.state_file, &params_clone);
        serde_json::to_value(payload).unwrap_or(json!({}))
    }

    pub fn shutdown(&self) {
        self.vcam.close();
        self.dlss.shutdown();
        self.cap.shutdown();
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "wasm" => "application/wasm",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "tflite" => "application/octet-stream",
        _ => "application/octet-stream",
    }
}

async fn serve_file_safe(root: &Path, rel: &str) -> Response {
    let clean = rel.trim_start_matches('/').replace('\\', "/");
    if clean.is_empty() || clean.contains("..") {
        return (StatusCode::NOT_FOUND, "Not Found").into_response();
    }
    let root_canon = match root.canonicalize() {
        Ok(c) => c,
        Err(_) => return (StatusCode::NOT_FOUND, "Not Found").into_response(),
    };
    let target = root_canon.join(&clean);
    let target_canon = match target.canonicalize() {
        Ok(c) if c.starts_with(&root_canon) && c.is_file() => c,
        _ => return (StatusCode::NOT_FOUND, "Not Found").into_response(),
    };
    match tokio::fs::read(&target_canon).await {
        Ok(data) => (
            [
                (header::CONTENT_TYPE, mime_for_path(&target_canon)),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            data,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

async fn handle_index(State(b): State<Arc<StudioBackend>>) -> Response {
    serve_file_safe(&b.web_dir, "index.html").await
}

async fn handle_init(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    let mut payload = b.get_status_payload();
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("userPresets".to_string(), read_json_file(&b.user_presets_file, json!([])));
        obj.insert("backgrounds".to_string(), json!(list_backgrounds(&b.backgrounds_dir)));
        obj.insert("lastState".to_string(), b.get_params());
    }
    Json(payload)
}

#[derive(Deserialize)]
struct CameraReq {
    device: Option<String>,
    mode: Option<String>,
}

async fn handle_camera(State(b): State<Arc<StudioBackend>>, Json(req): Json<CameraReq>) -> Json<Value> {
    let status = tokio::task::spawn_blocking(move || b.switch_camera(req.device, req.mode))
        .await
        .unwrap_or_else(|_| json!({}));
    Json(status)
}

async fn handle_vcam_status(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    Json(b.get_vcam_payload())
}

async fn handle_vcam_toggle(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    let active = req.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
    if active { b.vcam.start(); } else { b.vcam.stop(); }
    Json(json!({ "ok": true, "vcam": b.get_vcam_payload() }))
}

async fn handle_vcam_register(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    let scope = req.get("scope").and_then(|v| v.as_str()).unwrap_or("user");
    let (ok, msg) = if scope == "system" {
        register_vcam_system_uac(&b.vcam_dll)
    } else {
        register_vcam_user(&b.vcam_dll)
    };
    Json(json!({ "ok": ok, "message": msg, "vcam": b.get_vcam_payload() }))
}

async fn handle_vcam_unregister(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    let scope = req.get("scope").and_then(|v| v.as_str()).unwrap_or("user");
    let (ok, msg) = if scope == "system" {
        unregister_vcam_system_uac(&b.vcam_dll)
    } else {
        unregister_vcam_user(&b.vcam_dll)
    };
    Json(json!({ "ok": ok, "message": msg, "vcam": b.get_vcam_payload() }))
}

async fn handle_dlss(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    let mode = req.get("mode").and_then(|v| v.as_str()).unwrap_or("off");
    Json(json!({ "ok": true, "dlss": b.set_dlss_mode(mode) }))
}

async fn handle_dlss_status(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    Json(serde_json::to_value(b.dlss.get_payload()).unwrap_or(json!({})))
}

async fn handle_window_show(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    if let Some(cb) = &b.on_show {
        cb();
    }
    Json(json!({ "ok": true }))
}

async fn handle_snapshot(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    let mut data_url = req.get("dataUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let prefix = if req.get("kind").and_then(|v| v.as_str()) == Some("booth") { "booth" } else { "pseye" };
    if let Some((_, rest)) = data_url.split_once(',') {
        data_url = rest.to_string();
    }
    let Ok(raw) = BASE64.decode(data_url.trim()) else {
        return Json(json!({ "ok": false, "error": "Invalid base64" }));
    };
    let _ = fs::create_dir_all(&b.captures_dir);
    let ts = Local::now().format("%Y%m%d_%H%M%S_%3f");
    let filename = format!("{prefix}_{ts}.png");
    let out_path = b.captures_dir.join(&filename);
    if fs::write(&out_path, raw).is_ok() {
        Json(json!({ "ok": true, "filename": filename, "path": out_path.to_string_lossy() }))
    } else {
        Json(json!({ "ok": false, "error": "Write failed" }))
    }
}

async fn handle_video(State(b): State<Arc<StudioBackend>>, body: Bytes) -> Response {
    if body.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Empty video" }))).into_response();
    }
    let _ = fs::create_dir_all(&b.captures_dir);
    let ts = Local::now().format("%Y%m%d_%H%M%S");
    let filename = format!("pseye_{ts}.webm");
    let out_path = b.captures_dir.join(&filename);
    if fs::write(&out_path, &body).is_ok() {
        Json(json!({ "ok": true, "filename": filename, "path": out_path.to_string_lossy() })).into_response()
    } else {
        (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "error": "Write failed" }))).into_response()
    }
}

async fn handle_open_captures(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    open_folder_shell(&b.captures_dir);
    Json(json!({ "ok": true }))
}

async fn handle_get_backgrounds(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    Json(json!(list_backgrounds(&b.backgrounds_dir)))
}

async fn handle_upload_background(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Response {
    let mut data_url = req.get("dataUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let raw_name = req.get("name").and_then(|v| v.as_str()).unwrap_or("photo").trim().to_string();
    if let Some((_, rest)) = data_url.split_once(',') {
        data_url = rest.to_string();
    }
    if data_url.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Пустой файл" }))).into_response();
    }
    let Ok(raw) = BASE64.decode(data_url.trim()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Invalid base64" }))).into_response();
    };
    const MAX_GIF_BYTES: usize = 40 * 1024 * 1024;
    let is_gif_magic = raw.starts_with(b"GIF87a") || raw.starts_with(b"GIF89a");
    if is_gif_magic && raw.len() > MAX_GIF_BYTES {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "GIF превышает максимальный размер 40 МБ" }))).into_response();
    }
    let bg_dir = b.backgrounds_dir.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<BgEntry, String> {
        let safe_stem = sanitize_stem(&raw_name);
        let ts = Local::now().format("%Y%m%d_%H%M%S");
        let _ = fs::create_dir_all(&bg_dir);
        let display = Path::new(&raw_name).file_stem().and_then(|s| s.to_str()).unwrap_or(&safe_stem);
        let name: String = display.chars().take(40).collect();

        if is_gif_magic {
            let mut out_name = format!("bg_{ts}_{safe_stem}.gif");
            let mut out_path = bg_dir.join(&out_name);
            let mut counter = 1u32;
            while out_path.exists() {
                out_name = format!("bg_{ts}_{safe_stem}_{counter}.gif");
                out_path = bg_dir.join(&out_name);
                counter += 1;
            }
            fs::write(&out_path, &raw).map_err(|e| e.to_string())?;
            return Ok(BgEntry {
                id: out_name.clone(),
                name,
                url: format!("/backgrounds/{out_name}"),
                filename: out_name,
                is_gif: true,
            });
        }

        let img = image::load_from_memory(&raw).map_err(|e| e.to_string())?;
        // Flatten alpha over dark #0D1117 if present
        let rgba = img.to_rgba8();
        let (w, h) = img.dimensions();
        let mut rgb = image::RgbImage::new(w, h);
        for (x, y, px) in rgba.enumerate_pixels() {
            let a = px[3] as f32 / 255.0;
            let r = (px[0] as f32 * a + 13.0 * (1.0 - a)).round() as u8;
            let g = (px[1] as f32 * a + 17.0 * (1.0 - a)).round() as u8;
            let bl = (px[2] as f32 * a + 23.0 * (1.0 - a)).round() as u8;
            rgb.put_pixel(x, y, image::Rgb([r, g, bl]));
        }
        let mut dyn_img = DynamicImage::ImageRgb8(rgb);
        let max_side = 1920u32;
        if w.max(h) > max_side {
            dyn_img = dyn_img.resize(max_side, max_side, FilterType::Lanczos3);
        }
        let mut out_name = format!("bg_{ts}_{safe_stem}.jpg");
        let mut out_path = bg_dir.join(&out_name);
        let mut counter = 1u32;
        while out_path.exists() {
            out_name = format!("bg_{ts}_{safe_stem}_{counter}.jpg");
            out_path = bg_dir.join(&out_name);
            counter += 1;
        }
        let mut jpeg_bytes = Vec::new();
        let rgb_out = dyn_img.to_rgb8();
        let mut enc = JpegEncoder::new_with_quality(Cursor::new(&mut jpeg_bytes), 92);
        enc.encode_image(&DynamicImage::ImageRgb8(rgb_out)).map_err(|e| e.to_string())?;
        fs::write(&out_path, jpeg_bytes).map_err(|e| e.to_string())?;
        Ok(BgEntry {
            id: out_name.clone(),
            name,
            url: format!("/backgrounds/{out_name}"),
            filename: out_name,
            is_gif: false,
        })
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));

    match res {
        Ok(entry) => Json(json!({
            "ok": true,
            "background": entry,
            "backgrounds": list_backgrounds(&b.backgrounds_dir),
        }))
        .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": e }))).into_response(),
    }
}

async fn handle_delete_background(State(b): State<Arc<StudioBackend>>, AxumPath(filename): AxumPath<String>) -> Response {
    if filename.is_empty() || Path::new(&filename).file_name().and_then(|s| s.to_str()) != Some(filename.as_str()) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Некорректное имя файла" }))).into_response();
    }
    let root_canon = b.backgrounds_dir.canonicalize().unwrap_or_else(|_| b.backgrounds_dir.clone());
    let target = root_canon.join(&filename);
    if let Ok(tc) = target.canonicalize() {
        if tc.starts_with(&root_canon) && tc.is_file() {
            let _ = fs::remove_file(tc);
        }
    }
    Json(json!({ "ok": true, "backgrounds": list_backgrounds(&b.backgrounds_dir) })).into_response()
}

async fn handle_open_backgrounds(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    open_folder_shell(&b.backgrounds_dir);
    Json(json!({ "ok": true }))
}

async fn handle_get_presets(State(b): State<Arc<StudioBackend>>) -> Json<Value> {
    Json(read_json_file(&b.user_presets_file, json!([])))
}

async fn handle_save_preset(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Response {
    let name = req.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": "Пустое имя" }))).into_response();
    }
    let mut presets = match read_json_file(&b.user_presets_file, json!([])) {
        Value::Array(a) => a,
        _ => Vec::new(),
    };
    let entry = json!({
        "id": format!("user_{}", hex_uid8()),
        "name": name,
        "colors": req.get("colors").cloned().unwrap_or_else(|| json!(["#0070D1", "#3B9EFF", "#E6EDF3"])),
        "params": req.get("params").cloned().unwrap_or_else(|| json!({})),
    });
    presets.push(entry.clone());
    let val = Value::Array(presets);
    write_json_file(&b.user_presets_file, &val);
    Json(json!({ "ok": true, "preset": entry, "userPresets": val })).into_response()
}

async fn handle_delete_preset(State(b): State<Arc<StudioBackend>>, AxumPath(id): AxumPath<String>) -> Json<Value> {
    let presets = match read_json_file(&b.user_presets_file, json!([])) {
        Value::Array(a) => a
            .into_iter()
            .filter(|p| p.get("id").and_then(|v| v.as_str()) != Some(id.as_str()))
            .collect(),
        _ => Vec::new(),
    };
    let val = Value::Array(presets);
    write_json_file(&b.user_presets_file, &val);
    Json(json!({ "ok": true, "userPresets": val }))
}

async fn handle_save_state(State(b): State<Arc<StudioBackend>>, Json(req): Json<Value>) -> Json<Value> {
    b.update_params(req);
    Json(json!({ "ok": true }))
}

async fn handle_smoke_result(State(b): State<Arc<StudioBackend>>, Json(mut req): Json<Value>) -> Json<Value> {
    if let Some(obj) = req.as_object_mut() {
        obj.insert("vcamSeq".to_string(), json!(b.vcam.seq()));
        obj.insert("vcam".to_string(), b.get_vcam_payload());
        obj.insert("dlss".to_string(), serde_json::to_value(b.dlss.get_payload()).unwrap_or(json!({})));
        obj.insert("status".to_string(), b.get_status_payload());
    }
    let text = serde_json::to_string(&req).unwrap_or_else(|_| "{}".to_string());
    if let Some(cb) = &b.on_smoke_done {
        cb(text);
    }
    Json(json!({ "ok": true }))
}

async fn handle_ws_video(ws: WebSocketUpgrade, State(b): State<Arc<StudioBackend>>) -> Response {
    ws.max_message_size(32 * 1024 * 1024)
        .on_upgrade(move |socket| ws_video_loop(socket, b))
}

async fn ws_video_loop(socket: WebSocket, b: Arc<StudioBackend>) {
    let (mut sender, mut receiver) = socket.split();
    let ack = Arc::new(Notify::new());
    ack.notify_one();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));

    let ack_rx = Arc::clone(&ack);
    let stop_rx = Arc::clone(&stop);
    let reader = tokio::spawn(async move {
        while let Some(msg) = receiver.next().await {
            match msg {
                Ok(Message::Text(t)) if t == "ack" => ack_rx.notify_one(),
                Ok(Message::Close(_)) | Err(_) => break,
                _ => {}
            }
        }
        stop_rx.store(true, std::sync::atomic::Ordering::Relaxed);
        ack_rx.notify_one();
    });

    let mut last_seq = 0u64;
    let demo_start = Instant::now();
    let mut busy_streak = 0u32;

    while !stop.load(std::sync::atomic::Ordering::Relaxed) {
        let _ = tokio::time::timeout(Duration::from_millis(80), ack.notified()).await;
        if stop.load(std::sync::atomic::Ordering::Relaxed) {
            break;
        }

        let (is_demo, mode) = b.snapshot_capture_state();
        let (mut frame_bytes, mut w, mut h, mut flags, mfps) = if is_demo {
            let fw = mode.width as usize;
            let fh = mode.height as usize;
            let raw = b.demo.render(fw, fh, demo_start.elapsed().as_secs_f64());
            (raw, fw, fh, 2u16, mode.fps.min(30) as f64)
        } else {
            match b.cap.get_frame_if_new(last_seq) {
                Some(f) => {
                    last_seq = f.seq;
                    (f.bytes, f.width, f.height, if f.bottom_up { 1u16 } else { 0u16 }, f.fps)
                }
                None => {
                    tokio::time::sleep(Duration::from_millis(4)).await;
                    ack.notify_one();
                    continue;
                }
            }
        };

        // Detect exclusive USB camera contention (>110 FPS all-zero frames)
        if !is_demo && mfps > 110.0 {
            let all_zero = frame_bytes.iter().step_by(4096).take(120).all(|&v| v == 0);
            if all_zero { busy_streak += 1; } else { busy_streak = 0; }
        } else {
            busy_streak = 0;
        }
        if busy_streak >= 15 {
            flags |= 8;
        } else {
            let b_dlss = Arc::clone(&b);
            let (out_bytes, ow, oh, used_dlss) = tokio::task::spawn_blocking(move || {
                b_dlss.dlss.process_bgra(frame_bytes, w, h)
            })
            .await
            .unwrap_or_else(|_| (Vec::new(), w, h, false));
            if out_bytes.is_empty() {
                continue;
            }
            frame_bytes = out_bytes;
            w = ow;
            h = oh;
            if used_dlss {
                flags |= 4;
            }
        }

        let fps_x10 = (mfps * 10.0).round().clamp(0.0, 65535.0) as u16;
        let mut pkt = Vec::with_capacity(8 + frame_bytes.len());
        pkt.extend_from_slice(&(w as u16).to_le_bytes());
        pkt.extend_from_slice(&(h as u16).to_le_bytes());
        pkt.extend_from_slice(&flags.to_le_bytes());
        pkt.extend_from_slice(&fps_x10.to_le_bytes());
        pkt.extend_from_slice(&frame_bytes);

        if sender.send(Message::Binary(pkt)).await.is_err() {
            break;
        }
        if is_demo {
            tokio::time::sleep(Duration::from_millis(33)).await;
        }
    }

    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    reader.abort();
}

async fn handle_ws_vcam(ws: WebSocketUpgrade, State(b): State<Arc<StudioBackend>>) -> Response {
    ws.max_message_size(16 * 1024 * 1024)
        .on_upgrade(move |socket| ws_vcam_loop(socket, b))
}

async fn ws_vcam_loop(mut socket: WebSocket, b: Arc<StudioBackend>) {
    while let Some(msg) = socket.next().await {
        match msg {
            Ok(Message::Binary(data)) if data.len() > 6 => {
                let w = u16::from_le_bytes([data[0], data[1]]) as usize;
                let h = u16::from_le_bytes([data[2], data[3]]) as usize;
                let flags = u16::from_le_bytes([data[4], data[5]]);
                let bottom_up = (flags & 1) != 0;
                b.vcam.write_frame(w, h, bottom_up, &data[6..]);
                if socket.send(Message::Text("ack".to_string())).await.is_err() {
                    break;
                }
            }
            Ok(Message::Close(_)) | Err(_) => break,
            _ => {}
        }
    }
}

async fn handle_static_bg(State(b): State<Arc<StudioBackend>>, AxumPath(path): AxumPath<String>) -> Response {
    serve_file_safe(&b.backgrounds_dir, &path).await
}

async fn handle_static_web(State(b): State<Arc<StudioBackend>>, AxumPath(path): AxumPath<String>) -> Response {
    serve_file_safe(&b.web_dir, &path).await
}

pub fn build_router(backend: Arc<StudioBackend>) -> Router {
    Router::new()
        .route("/", get(handle_index))
        .route("/api/init", get(handle_init))
        .route("/api/camera", post(handle_camera))
        .route("/api/vcam/status", get(handle_vcam_status))
        .route("/api/vcam/toggle", post(handle_vcam_toggle))
        .route("/api/vcam/register", post(handle_vcam_register))
        .route("/api/vcam/unregister", post(handle_vcam_unregister))
        .route("/api/dlss", post(handle_dlss))
        .route("/api/dlss/status", get(handle_dlss_status))
        .route("/api/window/show", post(handle_window_show))
        .route("/api/snapshot", post(handle_snapshot))
        .route("/api/video", post(handle_video))
        .route("/api/open_captures", post(handle_open_captures))
        .route("/api/backgrounds", get(handle_get_backgrounds).post(handle_upload_background))
        .route("/api/backgrounds/:filename", delete(handle_delete_background))
        .route("/api/open_backgrounds", post(handle_open_backgrounds))
        .route("/api/presets", get(handle_get_presets).post(handle_save_preset))
        .route("/api/presets/:id", delete(handle_delete_preset))
        .route("/api/state", post(handle_save_state))
        .route("/api/smoke_result", post(handle_smoke_result))
        .route("/ws/video", get(handle_ws_video))
        .route("/ws/vcam", get(handle_ws_vcam))
        .route("/backgrounds/*path", get(handle_static_bg))
        .route("/*path", get(handle_static_web))
        .layer(DefaultBodyLimit::max(128 * 1024 * 1024))
        .with_state(backend)
}

// Keep unused imports clean
#[allow(dead_code)]
fn _unused_types(_a: ImageFormat, _b: RgbaImage) {}
