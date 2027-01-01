#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod dlss;
mod server;
mod vcam;

use std::fs;
use std::io::Write;
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
#[cfg(target_os = "windows")]
use tao::platform::windows::WindowBuilderExtWindows;
use tao::window::WindowBuilder;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
use windows::Win32::System::Threading::CreateMutexW;
use wry::WebViewBuilder;

use server::{build_router, StudioBackend};

const SINGLE_INSTANCE_MUTEX: &str = r"Local\PSEyeColorStudio_SingleInstance";

#[derive(Debug, Clone)]
enum UserEvent {
    ShowWindow,
    SmokeDone(String),
}

fn resolve_base_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("web").join("index.html").exists() {
                return dir.to_path_buf();
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn wake_existing_instance(port_file: &PathBuf) {
    if let Ok(text) = fs::read_to_string(port_file) {
        if let Ok(port) = text.trim().parse::<u16>() {
            if let Ok(mut stream) = TcpStream::connect_timeout(
                &format!("127.0.0.1:{port}").parse().unwrap(),
                Duration::from_secs(2),
            ) {
                let req = format!(
                    "POST /api/window/show HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
                );
                let _ = stream.write_all(req.as_bytes());
            }
        }
    }
}

fn parse_smoke_arg() -> Option<PathBuf> {
    let args: Vec<String> = std::env::args().collect();
    for i in 0..args.len() {
        if args[i] == "--smoke-test" {
            if let Some(p) = args.get(i + 1) {
                return Some(PathBuf::from(p));
            }
        }
    }
    None
}

fn main() {
    let smoke_out = parse_smoke_arg();
    let base_dir = resolve_base_dir();
    let port_file = base_dir.join("presets").join("instance_port.txt");

    // Single-instance Win32 mutex (skipped during smoke test only if desired? keep consistent)
    let mutex_name: Vec<u16> = SINGLE_INSTANCE_MUTEX
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mutex_handle = unsafe { CreateMutexW(None, false, PCWSTR(mutex_name.as_ptr())).ok() };
    let already_running = unsafe { GetLastError() == ERROR_ALREADY_EXISTS };
    if already_running && smoke_out.is_none() {
        wake_existing_instance(&port_file);
        if let Some(h) = mutex_handle {
            let _ = unsafe { CloseHandle(h) };
        }
        return;
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy_show = event_loop.create_proxy();
    let proxy_smoke = event_loop.create_proxy();

    let on_show = Arc::new(move || {
        let _ = proxy_show.send_event(UserEvent::ShowWindow);
    });
    let on_smoke_done = Arc::new(move |json_text: String| {
        let _ = proxy_smoke.send_event(UserEvent::SmokeDone(json_text));
    });

    let backend = StudioBackend::new(
        base_dir.clone(),
        Some(on_show),
        smoke_out.as_ref().map(|_| on_smoke_done as Arc<dyn Fn(String) + Send + Sync>),
    );

    // Start Tokio + Axum server on background thread
    let (port_tx, port_rx) = std::sync::mpsc::channel::<u16>();
    let backend_srv = Arc::clone(&backend);
    let _server_thread = std::thread::Builder::new()
        .name("pseye-axum".to_string())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .expect("tokio runtime");
            rt.block_on(async move {
                let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
                    .await
                    .expect("bind local server");
                let port = listener.local_addr().unwrap().port();
                let _ = port_tx.send(port);
                let app = build_router(backend_srv);
                let _ = axum::serve(listener, app).await;
            });
        })
        .expect("spawn server thread");

    let port = port_rx.recv().expect("server port");
    if smoke_out.is_none() {
        let _ = fs::create_dir_all(base_dir.join("presets"));
        let _ = fs::write(&port_file, port.to_string());
    }
    let url = format!("http://127.0.0.1:{port}/");

    let make_icon = || {
        image::load_from_memory(include_bytes!("../assets/app_icon.png"))
            .ok()
            .and_then(|img| {
                let rgba = img.to_rgba8();
                let (w, h) = rgba.dimensions();
                tao::window::Icon::from_rgba(rgba.into_raw(), w, h).ok()
            })
    };

    let (win_w, win_h) = if smoke_out.is_some() { (1280.0, 760.0) } else { (1380.0, 800.0) };
    let mut wb = WindowBuilder::new()
        .with_title("PS3 Eye Color Studio")
        .with_window_icon(make_icon())
        .with_inner_size(LogicalSize::new(win_w, win_h))
        .with_min_inner_size(LogicalSize::new(1100.0, 660.0));
    #[cfg(target_os = "windows")]
    {
        wb = wb.with_taskbar_icon(make_icon());
    }
    let window = wb.build(&event_loop).expect("create window");

    let mut builder = WebViewBuilder::new()
        .with_url(&url)
        .with_background_color((13, 17, 23, 255));

    if smoke_out.is_some() {
        let smoke_js = r#"
(function() {
  async function runSmoke() {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const report = {};
    const stats = () => {
      const c = document.getElementById('glCanvas');
      const gl = c ? (c.getContext('webgl2') || c.getContext('webgl')) : null;
      let avgLuma = 0;
      if (gl && c.width > 0 && c.height > 0) {
        const sw = Math.min(64, c.width), sh = Math.min(48, c.height);
        const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
        const ctx = tmp.getContext('2d'); ctx.drawImage(c, 0, 0, sw, sh);
        const d = ctx.getImageData(0, 0, sw, sh).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += 0.299*d[i] + 0.587*d[i+1] + 0.114*d[i+2];
        avgLuma = Math.round((s / (sw * sh)) * 100) / 100;
      }
      const bar = document.querySelector('.top-bar');
      const br = bar ? bar.getBoundingClientRect() : null;
      const clipped = [];
      if (bar && br) {
        for (const el of bar.querySelectorAll('button, select')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.right > br.right + 1 || r.left < br.left - 1) clipped.push(el.id || el.textContent.trim());
        }
      }
      const hud = (document.getElementById('hudPill') || {}).textContent || '';
      const status = (document.getElementById('statusPill') || {}).textContent || '';
      const m = hud.match(/([\d.]+)\s*FPS/i);
      return {
        glReady: !!gl,
        glError: gl ? gl.getError() : -1,
        canvasW: c ? c.width : 0,
        canvasH: c ? c.height : 0,
        avgLuma,
        fps: m ? parseFloat(m[1]) : 0,
        hud,
        status,
        hasDlssBtn: !!document.getElementById('btnDlss'),
        hasVcamBtn: !!document.getElementById('btnVcam'),
        hasTrayBtn: !!document.getElementById('btnTrayHide'),
        tabsCount: document.querySelectorAll('.tab-btn').length,
        sandeVisible: !document.getElementById('sandevistanCard').classList.contains('hidden'),
        clipped,
        dbg: window.__psEyeDebug ? window.__psEyeDebug() : null
      };
    };

    try {
      // Wait for boot & initial camera frames
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        if ((window.__psEyeFrames || 0) >= 5 && window.__psEyeDebug) break;
      }
      await sleep(800);
      report.off = stats();

      // Test MIME types for local MediaPipe vendor files
      const mMjs = await fetch('/vendor/mediapipe/vision_bundle.mjs', { method: 'HEAD' });
      const mWasm = await fetch('/vendor/mediapipe/wasm/vision_wasm_internal.wasm', { method: 'HEAD' });
      report.mimes = {
        mjs: [mMjs.status, mMjs.headers.get('content-type')],
        wasm: [mWasm.status, mWasm.headers.get('content-type')]
      };

      // Test Rust DLSS DLAA (1x)
      await fetch('/api/dlss', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({mode:'dlaa'}) });
      await sleep(1200);
      report.dlaa = stats();
      report.dlaa_api = await (await fetch('/api/dlss/status')).json();

      // Test Rust DLSS 2x HD (1280x960)
      await fetch('/api/dlss', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({mode:'upscale2x'}) });
      await sleep(1400);
      report.upscale2x = stats();
      report.upscale2x_api = await (await fetch('/api/dlss/status')).json();

      // Turn DLSS back off
      await fetch('/api/dlss', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({mode:'off'}) });

      // Test custom background upload + MediaPipe AI cutout
      const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
      const cx = cv.getContext('2d'); cx.fillStyle = '#1478dc'; cx.fillRect(0, 0, 640, 480);
      const upRes = await (await fetch('/api/backgrounds', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ name: 'rust_smoke.png', dataUrl: cv.toDataURL('image/png') })
      })).json();
      const fname = upRes.background.filename;
      report.bgUpload = { ok: upRes.ok, filename: fname, count: upRes.backgrounds.length };

      await window.__psEyeApplyDebug({ bg_mode: 'image', bg_cutout: 'ai', bg_image: fname, refreshBackgrounds: true });
      for (let i = 0; i < 16; i++) {
        await sleep(500);
        const d = window.__psEyeDebug();
        if (d && d.seg && d.seg.maskFrames >= 3) break;
      }
      report.bgAi = stats();

      // Test Sandevistan preset
      await window.__psEyeApplyDebug({ preset_id: 'sandevistan' });
      await sleep(1500);
      report.sandevistan = stats();

      // Test MOG and Discipline presets
      await window.__psEyeApplyDebug({ preset_id: 'mog', bg_mode: 'none' });
      await sleep(600);
      report.mog = stats();

      await window.__psEyeApplyDebug({ preset_id: 'discipline', bg_mode: 'none' });
      await sleep(600);
      report.discipline = stats();

      // Cleanup temporary background photo
      const delRes = await (await fetch('/api/backgrounds/' + encodeURIComponent(fname), { method: 'DELETE' })).json();
      report.bgDelete = { ok: delRes.ok, remaining: delRes.backgrounds.length };

      // Test animated GIF background upload, HEAD MIME, and frame decoding
      const gifB64 = 'R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQABQAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBBQABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7';
      let gifFname = '';
      try {
        const gifUp = await (await fetch('/api/backgrounds', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({ name: 'rust_gif_smoke.gif', dataUrl: 'data:image/gif;base64,' + gifB64 })
        })).json();
        gifFname = (gifUp.background && gifUp.background.filename) || '';
        const isGifFlag = !!(gifUp.background && gifUp.background.isGif === true);
        if (!isGifFlag) {
          throw new Error('Expected isGif === true for uploaded GIF');
        }
        const gifHead = await fetch('/backgrounds/' + encodeURIComponent(gifFname), { method: 'HEAD' });
        const gifCt = gifHead.headers.get('content-type') || '';
        if (gifHead.status !== 200 || !gifCt.toLowerCase().includes('image/gif')) {
          throw new Error('Unexpected GIF HEAD response: ' + gifHead.status + ' ' + gifCt);
        }

        await window.__psEyeApplyDebug({ bg_mode: 'image', bg_cutout: 'ai', bg_image: gifFname, refreshBackgrounds: true });
        let gifFrames = 0;
        let isGifActive = false;
        for (let i = 0; i < 20; i++) {
          await sleep(200);
          const d = window.__psEyeDebug ? window.__psEyeDebug() : null;
          if (d) {
            gifFrames = d.gifFrames || 0;
            isGifActive = !!d.isGifActive;
            if (gifFrames >= 2) break;
          }
        }
        report.gifCheck = {
          ok: isGifFlag && gifHead.status === 200 && gifCt.toLowerCase().includes('image/gif') && gifFrames >= 2,
          filename: gifFname,
          isGif: isGifFlag,
          headStatus: gifHead.status,
          contentType: gifCt,
          gifFrames,
          isGifActive
        };
      } finally {
        if (gifFname) {
          const gifDel = await (await fetch('/api/backgrounds/' + encodeURIComponent(gifFname), { method: 'DELETE' })).json();
          report.gifDelete = { ok: gifDel.ok, remaining: gifDel.backgrounds.length };
        }
      }

      // Test gradient presets (codes 30 and 37)
      await window.__psEyeApplyDebug({ preset_id: 'grad_ultra', bg_mode: 'none' });
      await sleep(600);
      const gu = stats();
      report.gradUltra = { avgLuma: gu.avgLuma, hud: gu.hud, glError: gu.glError };

      await window.__psEyeApplyDebug({ preset_id: 'grad_synth_violet', bg_mode: 'none' });
      await sleep(600);
      const gs = stats();
      report.gradSynth = { avgLuma: gs.avgLuma, hud: gs.hud, glError: gs.glError };

      // Test RU / EN language switcher
      window.__psEyeSetLang('en');
      await sleep(150);
      const enSnap = (document.getElementById('btnSnap') || {}).textContent.trim();
      const enTab = (document.querySelector('.tab-btn') || {}).textContent.trim();
      const enBtn = (document.getElementById('btnLang') || {}).textContent.trim();
      const enClipped = stats().clipped;
      const enOk = document.documentElement.lang === 'en' && enSnap.includes('Snap') && enTab.includes('Filters') && enBtn === 'EN' && enClipped.length === 0;

      window.__psEyeSetLang('ru');
      await sleep(150);
      const ruSnap = (document.getElementById('btnSnap') || {}).textContent.trim();
      const ruTab = (document.querySelector('.tab-btn') || {}).textContent.trim();
      const ruBtn = (document.getElementById('btnLang') || {}).textContent.trim();
      const ruClipped = stats().clipped;
      const ruOk = document.documentElement.lang === 'ru' && ruSnap.includes('Снимок') && ruTab.includes('Фильтры') && ruBtn === 'RU' && ruClipped.length === 0;

      report.langCheck = {
        ok: enOk && ruOk,
        en: { ok: enOk, lang: 'en', snap: enSnap, tab: enTab, btn: enBtn, clipped: enClipped },
        ru: { ok: ruOk, lang: 'ru', snap: ruSnap, tab: ruTab, btn: ruBtn, clipped: ruClipped }
      };
    } catch (e) {
      report.error = String(e);
    }

    await fetch('/api/smoke_result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report)
    });
  }
  window.addEventListener('load', () => setTimeout(runSmoke, 300));
})();
"#;
        builder = builder.with_initialization_script(smoke_js);
    }

    let _webview = builder.build(&window).expect("create webview");
    let cleaned = Arc::new(Mutex::new(false));
    let backend_ev = Arc::clone(&backend);
    let port_file_ev = port_file.clone();
    let smoke_out_ev = smoke_out.clone();
    let mutex_raw = mutex_handle.map(|h| h.0 as isize);

    let cleanup = move || {
        let mut done = cleaned.lock().unwrap();
        if *done {
            return;
        }
        *done = true;
        if smoke_out_ev.is_none() {
            let _ = fs::remove_file(&port_file_ev);
        }
        backend_ev.shutdown();
        if let Some(m) = mutex_raw {
            let _ = unsafe { CloseHandle(windows::Win32::Foundation::HANDLE(m as *mut _)) };
        }
    };

    let smoke_out_write = smoke_out.clone();
    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(UserEvent::ShowWindow) => {
                window.set_minimized(false);
                window.set_visible(true);
                window.set_focus();
            }
            Event::UserEvent(UserEvent::SmokeDone(json_text)) => {
                if let Some(p) = &smoke_out_write {
                    let _ = fs::write(p, json_text);
                }
                cleanup();
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                cleanup();
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
