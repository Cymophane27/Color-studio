/**
 * PS3 Eye Color Studio — Frontend controller.
 */

(function () {
  const { PRESETS, PRESET_BY_ID, PRESET_CATEGORIES, ShaderRenderer } = window.PSEyeShaders;
  const { t, getLang, setLang, applyDom, categoryLabel, presetName, modeLabel, translateServerText } = window.PSEyeI18n;

  const DEFAULT_PARAMS = {
    lang: getLang(),
    preset_id: "original",
    intensity: 1.0,
    exposure: 0.0,
    brightness: 0,
    contrast: 0,
    gamma: 1.0,
    highlights: 0,
    shadows: 0,
    temperature: 0,
    tint: 0,
    saturation: 0,
    vibrance: 0,
    hue_shift: 0,
    red_gain: 1.0,
    green_gain: 1.0,
    blue_gain: 1.0,
    selective_enabled: false,
    selective_hue: 0,
    selective_tolerance: 32,
    duotone_dark: "#14145a",
    duotone_light: "#ffc341",
    sharpen: 0,
    blur: 0,
    bloom: 0,
    vignette: 0,
    chroma: 0,
    grain: 0,
    scanlines: 0,
    crt_curvature: 0,
    posterize: 0,
    pixelate: 0,
    invert: false,
    flip_h: false,
    flip_v: false,
    rotate: 0,
    zoom: 1.0,
    focus_peaking: false,
    zebra: false,
    vcam_autostart: true,
    dlss_mode: "off",
    neural_tone: 0,
    neural_structure: 0,
    neural_denoise: 0,
    sande_trail: 75,
    sande_glow: 80,
    sande_pulse: 45,
    bg_mode: "none",
    bg_image: "",
    bg_cutout: "ai",
    bg_threshold: 50,
    bg_softness: 30,
    bg_blur: 0,
    bg_fit: "cover",
    bg_flip_h: false,
    bg_apply_filter: true,
    bg_chroma_color: "#00b140",
  };

  let params = { ...DEFAULT_PARAMS };
  let userPresets = [];
  let backgroundsList = [];
  let activeCategory = "Все";
  let presetQuery = "";
  let selectedUserPresetId = null;
  let segmenter = null;
  let bgLoadedName = "";
  let bgCaptureBusy = false;

  let splitEnabled = false;
  let splitPos = 0.5;
  let draggingSplit = false;
  let eyedropperMode = false;
  let eyedropperTarget = "selective"; // "selective" | "wb"
  let frozen = false;
  let showHud = true;
  let isDemo = false;
  let cameraFps = 0;
  let cameraBusy = false;
  let lastGoodStatus = { text: "", level: "ok" };
  let lastVcamData = null;
  let lastDlssData = null;
  let lastModesList = [];
  let lastAiState = { st: "idle", err: "" };
  let frameW = 640;
  let frameH = 480;
  let activeTab = "presets";

  let mediaRecorder = null;
  let recChunks = [];
  let recStartMs = 0;
  let recTimer = null;
  let boothBusy = false;

  // Native virtual camera state
  let vcamActive = false;
  let vcamWs = null;
  let vcamAck = true;
  let vcamLastSendMs = 0;
  let vcamPixelBuf = null;

  const sliderRefs = {};
  let toastTimer = null;
  let saveStateTimer = null;

  // Offscreen sampling canvas for histogram & auto-WB
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = 160;
  sampleCanvas.height = 120;
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  // DOM Elements
  const $ = (id) => document.getElementById(id);
  const glCanvas = $("glCanvas");
  const canvasFrame = $("canvasFrame");
  const stageWrap = $("stageWrap");
  const statusPill = $("statusPill");
  const cameraSelect = $("cameraSelect");
  const modeSelect = $("modeSelect");
  const hudPill = $("hudPill");
  const recBadge = $("recBadge");
  const vcamBadge = $("vcamBadge");
  const dlssBadge = $("dlssBadge");
  const btnVcam = $("btnVcam");
  const btnDlss = $("btnDlss");
  const dlssModeSelect = $("dlssModeSelect");
  const dlssStatusPill = $("dlssStatusPill");
  const dlssGpuName = $("dlssGpuName");
  const dlssNote = $("dlssNote");
  const vcamRegStatus = $("vcamRegStatus");
  const chkVcamAuto = $("chkVcamAuto");
  const splitHandle = $("splitHandle");
  const splitLblLeft = $("splitLblLeft");
  const splitLblRight = $("splitLblRight");
  const gridOverlay = $("gridOverlay");
  const eyedropLoupe = $("eyedropLoupe");
  const loupeSwatch = $("loupeSwatch");
  const loupeText = $("loupeText");
  const countdownOverlay = $("countdownOverlay");
  const shutterFlash = $("shutterFlash");
  const toastEl = $("toast");
  const histCanvas = $("histCanvas");
  const histCtx = histCanvas.getContext("2d");

  class GifBackgroundPlayer {
    constructor(getRenderer) {
      this.getRenderer = typeof getRenderer === "function" ? getRenderer : () => getRenderer;
      this.active = false;
      this.framesDecoded = 0;
      this.decoder = null;
      this.timer = null;
      this.abortCtrl = null;
      this.gen = 0;
    }

    stop() {
      this.gen++;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      if (this.abortCtrl) {
        try { this.abortCtrl.abort(); } catch {}
        this.abortCtrl = null;
      }
      this.active = false;
      if (this.decoder) {
        try { this.decoder.close(); } catch {}
        this.decoder = null;
      }
    }

    _fallbackStatic(url, gen) {
      if (gen !== this.gen) return;
      const r = this.getRenderer();
      if (!r) return;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (gen !== this.gen) return;
        const rendererNow = this.getRenderer();
        if (rendererNow) rendererNow.setBackgroundImage(img);
      };
      img.src = url;
    }

    async start(url) {
      this.stop();
      const gen = this.gen;
      this.active = true;
      this.framesDecoded = 0;

      if (typeof ImageDecoder === "undefined") {
        this.active = false;
        this._fallbackStatic(url, gen);
        return;
      }

      const abortCtrl = new AbortController();
      this.abortCtrl = abortCtrl;
      let decoder = null;
      try {
        const res = await fetch(url, { signal: abortCtrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuffer = await res.arrayBuffer();
        if (gen !== this.gen) return;

        decoder = new ImageDecoder({ data: arrayBuffer, type: "image/gif" });
        this.decoder = decoder;
        await decoder.tracks.ready;
        if (gen !== this.gen) {
          try { decoder.close(); } catch {}
          if (this.decoder === decoder) this.decoder = null;
          return;
        }

        const track = decoder.tracks.selectedTrack;
        const frameCount = (track && track.frameCount) || 1;
        let frameIndex = 0;

        const step = async () => {
          if (!this.active || gen !== this.gen || this.decoder !== decoder) return;
          let frame = null;
          let durMs = 100;
          try {
            const decoded = await decoder.decode({ frameIndex });
            frame = decoded.image;
            if (!this.active || gen !== this.gen || this.decoder !== decoder) return;
            durMs = Math.max(20, Math.min(5000, frame.duration ? frame.duration / 1000 : 100));
            const r = this.getRenderer();
            if (r) {
              r.setBackgroundSource(frame, frame.displayWidth, frame.displayHeight);
            }
            this.framesDecoded++;
          } catch (err) {
            if (!this.active || gen !== this.gen) return;
            try { decoder.close(); } catch {}
            if (this.decoder === decoder) this.decoder = null;
            this.active = false;
            if (this.framesDecoded === 0) {
              this._fallbackStatic(url, gen);
            }
            return;
          } finally {
            if (frame) {
              try { frame.close(); } catch {}
            }
          }

          if (!this.active || gen !== this.gen) return;
          frameIndex = (frameIndex + 1) % frameCount;
          this.timer = setTimeout(step, durMs);
        };

        step();
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (gen !== this.gen) return;
        if (decoder) {
          try { decoder.close(); } catch {}
          if (this.decoder === decoder) this.decoder = null;
        }
        this.active = false;
        this._fallbackStatic(url, gen);
      } finally {
        if (this.abortCtrl === abortCtrl) this.abortCtrl = null;
      }
    }
  }

  let renderer = null;
  try {
    renderer = new ShaderRenderer(glCanvas);
    window.__psEyeGLReady = true;
  } catch (err) {
    window.__psEyeGLReady = false;
    window.__psEyeGLError = String(err);
    setStatus(t("status_webgl_err", { err: err.message }), "err");
  }
  const gifPlayer = new GifBackgroundPlayer(() => renderer);

  function showToast(msg, ms = 2300) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), ms);
  }

  function triggerFlash() {
    shutterFlash.classList.add("flash");
    requestAnimationFrame(() => requestAnimationFrame(() => shutterFlash.classList.remove("flash")));
  }

  function setStatus(text, level) {
    statusPill.textContent = text;
    statusPill.className = "status-pill status-" + (level || "warn");
  }

  function scheduleSaveState() {
    clearTimeout(saveStateTimer);
    saveStateTimer = setTimeout(() => {
      fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      }).catch(() => {});
    }, 600);
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, max === 0 ? 0 : d / max, max];
  }

  function fitCanvasFrame() {
    const rotSteps = ((Math.round((params.rotate || 0) / 90) % 4) + 4) % 4;
    const aspect = rotSteps % 2 === 1 ? frameH / frameW : frameW / frameH;
    const maxW = Math.max(120, stageWrap.clientWidth - 28);
    const maxH = Math.max(120, stageWrap.clientHeight - 28);
    let w = maxW;
    let h = w / aspect;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    canvasFrame.style.width = `${Math.floor(w)}px`;
    canvasFrame.style.height = `${Math.floor(h)}px`;
  }

  function updateHud() {
    hudPill.classList.toggle("hidden", !showHud);
    if (!showHud) return;
    const spec = PRESET_BY_ID[params.preset_id];
    const pName = selectedUserPresetId
      ? (userPresets.find((u) => u.id === selectedUserPresetId)?.name || presetName(spec))
      : presetName(spec);
    const parts = [`${frameW}×${frameH}`, `${cameraFps.toFixed(1)} FPS`, pName];
    if (params.zoom > 1.02) parts.push(`${params.zoom.toFixed(1)}×`);
    if (isDemo) parts.push(t("hud_demo"));
    if (frozen) parts.push(t("hud_paused"));
    hudPill.textContent = parts.join("  •  ");
  }

  function syncRangeFill(input) {
    if (!input) return;
    const min = parseFloat(input.min || "0");
    const max = parseFloat(input.max || "100");
    const val = parseFloat(input.value || "0");
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    input.style.setProperty("--pct", `${pct.toFixed(1)}%`);
  }

  function createSlider(container, cfg) {
    const row = document.createElement("div");
    row.className = "slider-row";
    row.title = t("title_slider_dbl_short");

    const head = document.createElement("div");
    head.className = "slider-head";
    const lbl = document.createElement("label");
    const inputId = `sl_${cfg.key}`;
    lbl.htmlFor = inputId;
    const labelKey = `sl_${cfg.key}`;
    lbl.textContent = t(labelKey);
    const val = document.createElement("span");
    val.className = "val-readout";
    head.append(lbl, val);

    const input = document.createElement("input");
    input.id = inputId;
    input.type = "range";
    input.min = cfg.min;
    input.max = cfg.max;
    input.step = cfg.step;
    input.value = cfg.def;
    syncRangeFill(input);

    const format = (v) => (cfg.decimals > 0 ? Number(v).toFixed(cfg.decimals) : String(Math.round(v))) + (cfg.suffix || "");
    val.textContent = format(cfg.def);

    input.addEventListener("input", () => {
      const v = cfg.decimals > 0 ? parseFloat(input.value) : parseInt(input.value, 10);
      params[cfg.key] = v;
      val.textContent = format(v);
      syncRangeFill(input);
      if (cfg.onChange) cfg.onChange(v);
      scheduleSaveState();
    });
    row.addEventListener("dblclick", () => {
      input.value = cfg.def;
      params[cfg.key] = cfg.def;
      val.textContent = format(cfg.def);
      syncRangeFill(input);
      if (cfg.onChange) cfg.onChange(cfg.def);
      scheduleSaveState();
    });

    row.append(head, input);
    container.appendChild(row);
    sliderRefs[cfg.key] = { input, val, format, lbl, labelKey, row };
  }

  function buildSliders() {
    const basic = $("slidersBasic");
    [
      { key: "exposure", label: "Экспозиция (EV)", min: -2, max: 2, step: 0.05, def: 0, decimals: 2 },
      { key: "brightness", label: "Яркость", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "contrast", label: "Контраст", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "gamma", label: "Гамма", min: 0.3, max: 2.5, step: 0.05, def: 1, decimals: 2 },
      { key: "highlights", label: "Света", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "shadows", label: "Тени", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
    ].forEach((c) => createSlider(basic, c));

    const bal = $("slidersBalance");
    [
      { key: "temperature", label: "Температура (Тепло/Холод)", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "tint", label: "Оттенок (Зелёный/Маджента)", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "saturation", label: "Насыщенность", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "vibrance", label: "Сочность (Vibrance)", min: -100, max: 100, step: 1, def: 0, decimals: 0 },
      { key: "hue_shift", label: "Сдвиг оттенка (Hue)", min: -180, max: 180, step: 1, def: 0, decimals: 0, suffix: "°" },
    ].forEach((c) => createSlider(bal, c));

    const rgb = $("slidersRGB");
    [
      { key: "red_gain", label: "Красный (R)", min: 0, max: 2, step: 0.02, def: 1, decimals: 2, suffix: "×" },
      { key: "green_gain", label: "Зелёный (G)", min: 0, max: 2, step: 0.02, def: 1, decimals: 2, suffix: "×" },
      { key: "blue_gain", label: "Синий (B)", min: 0, max: 2, step: 0.02, def: 1, decimals: 2, suffix: "×" },
    ].forEach((c) => createSlider(rgb, c));

    const sel = $("slidersSelective");
    [
      { key: "selective_hue", label: "Тон (Hue)", min: 0, max: 359, step: 1, def: 0, decimals: 0, suffix: "°", onChange: updatePopSwatch },
      { key: "selective_tolerance", label: "Ширина диапазона", min: 8, max: 90, step: 1, def: 32, decimals: 0, suffix: "°" },
    ].forEach((c) => createSlider(sel, c));

    const neural = $("slidersNeural");
    [
      { key: "neural_tone", label: "Локальный тон (Tone)", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "neural_structure", label: "Структура / детали", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "neural_denoise", label: "ИИ-шумодав (для темноты)", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
    ].forEach((c) => createSlider(neural, c));

    const optics = $("slidersOptics");
    [
      { key: "sharpen", label: "Резкость", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "blur", label: "Размытие", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "bloom", label: "Свечение (Bloom)", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "vignette", label: "Виньетка", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "chroma", label: "Хроматическая аберрация", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
    ].forEach((c) => createSlider(optics, c));

    const stylize = $("slidersStylize");
    [
      { key: "grain", label: "Зерно плёнки", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "scanlines", label: "CRT сканлайны", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "crt_curvature", label: "Искривление кинескопа (CRT)", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "posterize", label: "Постеризация (0 = выкл)", min: 0, max: 12, step: 1, def: 0, decimals: 0 },
      { key: "pixelate", label: "Пикселизация (0 = выкл)", min: 0, max: 24, step: 1, def: 0, decimals: 0, suffix: " px" },
    ].forEach((c) => createSlider(stylize, c));

    const sande = $("slidersSandevistan");
    [
      { key: "sande_trail", label: "Длина шлейфа", min: 15, max: 100, step: 1, def: 75, decimals: 0, suffix: "%" },
      { key: "sande_glow", label: "Яркость ауры", min: 10, max: 100, step: 1, def: 80, decimals: 0, suffix: "%" },
      { key: "sande_pulse", label: "Хромо-пульс", min: 0, max: 100, step: 1, def: 45, decimals: 0, suffix: "%" },
    ].forEach((c) => createSlider(sande, c));

    const bgSliders = $("slidersBg");
    [
      { key: "bg_blur", label: "Размытие фона", min: 0, max: 100, step: 1, def: 0, decimals: 0, suffix: "%" },
      { key: "bg_threshold", label: "Порог вырезки", min: 10, max: 90, step: 1, def: 50, decimals: 0, suffix: "%" },
      { key: "bg_softness", label: "Мягкость края", min: 2, max: 80, step: 1, def: 30, decimals: 0, suffix: "%" },
    ].forEach((c) => createSlider(bgSliders, c));
  }

  function needsAiSegmenter() {
    return (params.bg_mode !== "none" && params.bg_cutout === "ai") || params.preset_id === "sandevistan";
  }

  function updateAiStatusBadge(st, err) {
    lastAiState = { st, err: err || "" };
    const el = $("bgAiStatus");
    if (!el) return;
    if (st === "ready_gpu") {
      el.textContent = t("ai_gpu");
      el.className = "status-pill status-ok";
    } else if (st === "ready_cpu") {
      el.textContent = t("ai_cpu");
      el.className = "status-pill status-ok";
    } else if (st === "loading") {
      el.textContent = t("ai_loading");
      el.className = "status-pill status-warn";
    } else if (st === "error") {
      el.textContent = t("ai_err");
      el.title = err || "";
      el.className = "status-pill status-err";
    } else {
      el.textContent = t("ai_idle");
      el.className = "status-pill status-warn";
    }
  }

  function ensureBgImageLoaded(filename) {
    if (!renderer) return;
    if (!filename) {
      gifPlayer.stop();
      bgLoadedName = "";
      renderer.clearBackgroundImage();
      return;
    }
    const item = backgroundsList.find((b) => b.filename === filename);
    if (!item) {
      gifPlayer.stop();
      bgLoadedName = "";
      renderer.clearBackgroundImage();
      return;
    }
    const isGif = !!(item.isGif || filename.toLowerCase().endsWith(".gif"));
    if (isGif) {
      if (bgLoadedName === filename && gifPlayer.active) return;
      bgLoadedName = filename;
      gifPlayer.start(item.url + "?t=" + Date.now());
      return;
    }
    gifPlayer.stop();
    if (bgLoadedName === filename && renderer.hasBgImg) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (params.bg_image === filename) {
        renderer.setBackgroundImage(img);
        bgLoadedName = filename;
      }
    };
    img.src = item.url + "?t=" + Date.now();
  }

  function renderBackgroundGallery() {
    const host = $("bgGallery");
    if (!host) return;
    host.innerHTML = "";

    const makeSpecial = (mode, svg, label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isAct = params.bg_mode === mode;
      btn.className = "bg-tile bg-tile-special" + (isAct ? " active" : "");
      btn.setAttribute("aria-pressed", String(isAct));
      btn.innerHTML = `${svg}<span>${label}</span>`;
      btn.addEventListener("click", () => {
        params.bg_mode = mode;
        syncUI();
        scheduleSaveState();
      });
      return btn;
    };

    const icoNone = `<svg class="ico ico-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="5.7" y1="5.7" x2="18.3" y2="18.3"/></svg>`;
    const icoBlur = `<svg class="ico ico-lg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" stroke-dasharray="2.5 3.5"/><circle cx="12" cy="12" r="10" stroke-opacity="0.45"/></svg>`;
    const icoX = `<svg class="ico ico-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;

    host.appendChild(makeSpecial("none", icoNone, t("bg_tile_none")));
    host.appendChild(makeSpecial("blur", icoBlur, t("bg_tile_blur")));

    for (const bg of backgroundsList) {
      const tile = document.createElement("div");
      const isAct = params.bg_mode === "image" && params.bg_image === bg.filename;
      tile.className = "bg-tile" + (isAct ? " active" : "");
      tile.setAttribute("role", "button");
      tile.setAttribute("tabindex", "0");
      tile.setAttribute("aria-pressed", String(isAct));
      tile.setAttribute("aria-label", t("bg_tile_aria", { name: bg.name }));
      tile.title = bg.name;

      const img = document.createElement("img");
      img.src = bg.url;
      img.alt = "";
      img.loading = "lazy";
      tile.appendChild(img);

      if (bg.isGif || bg.filename.toLowerCase().endsWith(".gif")) {
        const badge = document.createElement("span");
        badge.className = "bg-gif-badge";
        badge.setAttribute("aria-hidden", "true");
        badge.textContent = "GIF";
        tile.appendChild(badge);
      }

      const lbl = document.createElement("div");
      lbl.className = "bg-tile-label";
      lbl.textContent = bg.name;
      tile.appendChild(lbl);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "bg-del-btn";
      del.innerHTML = icoX;
      del.title = t("bg_del_title");
      del.setAttribute("aria-label", t("bg_del_aria", { name: bg.name }));
      del.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const res = await fetch(`/api/backgrounds/${encodeURIComponent(bg.filename)}`, { method: "DELETE" });
          const json = await res.json();
          if (json.ok) {
            backgroundsList = json.backgrounds || [];
            if (params.bg_image === bg.filename) {
              params.bg_image = backgroundsList[0] ? backgroundsList[0].filename : "";
              if (!params.bg_image && params.bg_mode === "image") params.bg_mode = "none";
            }
            ensureBgImageLoaded(params.bg_image);
            syncUI();
            scheduleSaveState();
            showToast(t("toast_bg_deleted"));
          }
        } catch {
          showToast(t("toast_bg_del_err"));
        }
      });
      tile.appendChild(del);

      const activate = () => {
        params.bg_image = bg.filename;
        params.bg_mode = "image";
        ensureBgImageLoaded(bg.filename);
        syncUI();
        scheduleSaveState();
      };
      tile.addEventListener("click", activate);
      tile.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
      host.appendChild(tile);
    }

    if (backgroundsList.length === 0) {
      const hint = document.createElement("div");
      hint.className = "bg-empty-hint";
      hint.textContent = t("bg_empty_hint");
      host.appendChild(hint);
    }
  }

  async function uploadBackgroundFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && ((f.type && f.type.startsWith("image/")) || f.name.toLowerCase().endsWith(".gif")));
    if (files.length === 0) return;
    let lastAdded = null;
    for (const file of files) {
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("read error"));
          reader.readAsDataURL(file);
        });
        const res = await fetch("/api/backgrounds", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, dataUrl }),
        });
        const json = await res.json();
        if (json.ok) {
          backgroundsList = json.backgrounds || [];
          lastAdded = json.background;
        }
      } catch {
        showToast(t("toast_bg_upload_err", { name: file.name }));
      }
    }
    if (lastAdded) {
      params.bg_image = lastAdded.filename;
      params.bg_mode = "image";
      ensureBgImageLoaded(lastAdded.filename);
      syncUI();
      scheduleSaveState();
      showToast(t("toast_bg_added", { name: lastAdded.name }));
    }
  }

  function updatePopSwatch() {
    $("popSwatch").style.background = `hsl(${Math.round(params.selective_hue || 0)}, 92%, 52%)`;
  }

  function syncUI() {
    for (const [key, ref] of Object.entries(sliderRefs)) {
      const v = params[key] ?? DEFAULT_PARAMS[key];
      ref.input.value = v;
      ref.val.textContent = ref.format(v);
      syncRangeFill(ref.input);
    }
    const pct = Math.round((params.intensity ?? 1) * 100);
    $("slIntensity").value = pct;
    $("valIntensity").textContent = `${pct}%`;
    syncRangeFill($("slIntensity"));

    const zm = params.zoom ?? 1;
    $("slZoom").value = zm;
    $("valZoom").textContent = `${Number(zm).toFixed(1)}×`;
    syncRangeFill($("slZoom"));

    $("btnFlipH").classList.toggle("active", !!params.flip_h);
    $("btnFlipH").setAttribute("aria-pressed", String(!!params.flip_h));
    $("btnFlipV").classList.toggle("active", !!params.flip_v);
    $("btnFlipV").setAttribute("aria-pressed", String(!!params.flip_v));
    $("chkSelective").checked = !!params.selective_enabled;
    $("chkInvert").checked = !!params.invert;
    $("chkFocus").checked = !!params.focus_peaking;
    $("chkZebra").checked = !!params.zebra;
    if (chkVcamAuto) chkVcamAuto.checked = params.vcam_autostart !== false;
    if (dlssModeSelect) dlssModeSelect.value = params.dlss_mode || "off";
    $("dtDark").value = params.duotone_dark || "#14145a";
    $("dtLight").value = params.duotone_light || "#ffc341";
    $("duotoneCard").classList.toggle("hidden", params.preset_id !== "duotone");
    $("sandevistanCard").classList.toggle("hidden", params.preset_id !== "sandevistan");

    if ($("bgModeSelect")) $("bgModeSelect").value = params.bg_mode || "none";
    if ($("bgCutoutSelect")) $("bgCutoutSelect").value = params.bg_cutout || "ai";
    if ($("bgFitSelect")) $("bgFitSelect").value = params.bg_fit || "cover";
    if ($("bgChromaColor")) $("bgChromaColor").value = params.bg_chroma_color || "#00b140";
    if ($("chkBgFlipH")) $("chkBgFlipH").checked = !!params.bg_flip_h;
    if ($("chkBgApplyFilter")) $("chkBgApplyFilter").checked = params.bg_apply_filter !== false;
    if ($("bgRefRow")) $("bgRefRow").classList.toggle("hidden", params.bg_cutout !== "ref");
    if ($("bgChromaRow")) $("bgChromaRow").classList.toggle("hidden", params.bg_cutout !== "chroma");

    if (params.bg_mode === "image" && params.bg_image) {
      ensureBgImageLoaded(params.bg_image);
    } else {
      gifPlayer.stop();
      bgLoadedName = "";
    }
    if (segmenter && needsAiSegmenter() && segmenter.status === "idle") {
      segmenter.ensureReady();
    }
    renderBackgroundGallery();
    updatePopSwatch();
    fitCanvasFrame();
    highlightPresetCard();
    updateHud();
  }

  function applyLanguage(lang, opts = {}) {
    const active = setLang(lang === "en" ? "en" : "ru");
    params.lang = active;
    applyDom(document);

    const ls = $("langSelect");
    if (ls) ls.value = active;

    for (const ref of Object.values(sliderRefs)) {
      if (ref.lbl && ref.labelKey) ref.lbl.textContent = t(ref.labelKey);
      if (ref.row) ref.row.title = t("title_slider_dbl_short");
    }

    if (!(mediaRecorder && mediaRecorder.state === "recording")) {
      const rLbl = $("btnRecordLbl");
      if (rLbl) rLbl.textContent = t("btn_record");
    }

    if (cameraBusy) {
      setStatus(t("status_busy"), "err");
    } else if (lastGoodStatus.text) {
      setStatus(translateServerText(lastGoodStatus.text), lastGoodStatus.level);
    }

    const demoOpt = cameraSelect.querySelector('option[value="__demo__"]');
    if (demoOpt) demoOpt.textContent = t("demo_option");

    if (lastModesList.length > 0 && modeSelect.options.length === lastModesList.length) {
      for (let i = 0; i < lastModesList.length; i++) {
        modeSelect.options[i].textContent = modeLabel(lastModesList[i].label);
      }
    }

    updateAiStatusBadge(lastAiState.st, lastAiState.err);
    if (lastVcamData) updateVcamUI(lastVcamData);
    if (lastDlssData) updateDlssUI(lastDlssData);

    renderCategoryChips();
    renderPresetsGrid();
    renderBackgroundGallery();
    updateHud();

    if (opts.persist !== false) scheduleSaveState();
    if (!opts.silent) showToast(t("toast_lang"), 1800);
  }

  function renderCategoryChips() {
    const host = $("categoryChips");
    host.innerHTML = "";
    for (const cat of PRESET_CATEGORIES) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isAct = cat === activeCategory;
      btn.className = "chip-btn" + (isAct ? " active" : "");
      btn.setAttribute("aria-pressed", String(isAct));
      btn.textContent = categoryLabel(cat);
      btn.addEventListener("click", () => {
        activeCategory = cat;
        renderCategoryChips();
        renderPresetsGrid();
      });
      host.appendChild(btn);
    }
  }

  function renderPresetsGrid() {
    const grid = $("presetsGrid");
    grid.innerHTML = "";
    const q = presetQuery.trim().toLowerCase();
    const items = [];
    const matchesQuery = (item, isUser) => {
      const disp = presetName({ ...item, isUser }).toLowerCase();
      const rawName = (item.name || "").toLowerCase();
      const enName = (window.PSEyeI18n.PRESET_NAMES_EN[item.id] || "").toLowerCase();
      const catRaw = (item.category || "").toLowerCase();
      const catDisp = item.category ? categoryLabel(item.category).toLowerCase() : "";
      const id = (item.id || "").toLowerCase();
      return disp.includes(q) || rawName.includes(q) || enName.includes(q) || catRaw.includes(q) || catDisp.includes(q) || id.includes(q);
    };
    if (q) {
      for (const p of PRESETS) {
        if (matchesQuery(p, false)) {
          items.push({ ...p, isUser: false });
        }
      }
      for (const up of userPresets) {
        if (matchesQuery(up, true)) {
          items.push({ ...up, isUser: true });
        }
      }
    } else if (activeCategory === "Мои") {
      for (const up of userPresets) items.push({ ...up, isUser: true });
    } else {
      for (const p of PRESETS) {
        if (activeCategory === "Все" || p.category === activeCategory || p.id === "original") {
          items.push({ ...p, isUser: false });
        }
      }
      if (activeCategory === "Все") {
        for (const up of userPresets) items.push({ ...up, isUser: true });
      }
    }

    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "muted-text";
      empty.style.gridColumn = "1 / -1";
      empty.style.textAlign = "center";
      empty.style.padding = "18px 8px";
      empty.textContent = q
        ? t("empty_search", { q: presetQuery.trim() })
        : t("empty_user_presets");
      grid.appendChild(empty);
      $("btnDeletePreset").disabled = true;
      return;
    }

    const starSvg = `<svg class="ico ico-sm" style="width:10px;height:10px;" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    for (const item of items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "preset-card";
      card.dataset.id = item.id;
      card.dataset.user = item.isUser ? "1" : "0";

      const hasGrad = !!(item.gradA && item.gradB);
      const cols = item.colors || ["#570F1D", "#C85A6B", "#F4F1EA"];
      const sw = document.createElement("div");
      sw.className = "preset-swatch";
      sw.style.background = hasGrad
        ? `linear-gradient(125deg, ${item.gradA}, ${item.gradB})`
        : `linear-gradient(110deg, ${cols[0]}, ${cols[1]}, ${cols[2]})`;
      if (item.isUser) {
        const star = document.createElement("span");
        star.className = "preset-star";
        star.innerHTML = starSvg;
        sw.appendChild(star);
      }

      if (hasGrad) {
        const meta = document.createElement("div");
        meta.className = "preset-meta";

        const dots = document.createElement("span");
        dots.className = "preset-dots";
        dots.setAttribute("aria-hidden", "true");

        const dotA = document.createElement("span");
        dotA.className = "preset-dot";
        dotA.style.background = item.gradA;

        const dotB = document.createElement("span");
        dotB.className = "preset-dot";
        dotB.style.background = item.gradB;

        dots.append(dotA, dotB);

        const name = document.createElement("span");
        name.className = "preset-name";
        name.textContent = presetName(item);

        meta.append(dots, name);
        card.append(sw, meta);
      } else {
        const name = document.createElement("div");
        name.className = "preset-name";
        name.textContent = presetName(item);

        card.append(sw, name);
      }
      card.addEventListener("click", () => {
        if (item.isUser) {
          selectedUserPresetId = item.id;
          const keepGeo = {
            lang: params.lang,
            flip_h: params.flip_h,
            flip_v: params.flip_v,
            rotate: params.rotate,
            zoom: params.zoom,
            focus_peaking: params.focus_peaking,
            zebra: params.zebra,
          };
          params = { ...DEFAULT_PARAMS, ...(item.params || {}), ...keepGeo };
          syncUI();
          showToast(t("toast_preset", { name: item.name }));
        } else {
          selectedUserPresetId = null;
          params.preset_id = item.id;
          $("duotoneCard").classList.toggle("hidden", item.id !== "duotone");
          $("sandevistanCard").classList.toggle("hidden", item.id !== "sandevistan");
          if (item.id === "sandevistan" && segmenter && segmenter.status === "idle") {
            segmenter.ensureReady();
          }
          highlightPresetCard();
          updateHud();
        }
        scheduleSaveState();
      });
      grid.appendChild(card);
    }
    highlightPresetCard();
  }

  function highlightPresetCard() {
    const activeId = selectedUserPresetId || params.preset_id;
    document.querySelectorAll(".preset-card").forEach((c) => {
      const isAct = c.dataset.id === activeId;
      c.classList.toggle("active", isAct);
      c.setAttribute("aria-pressed", String(isAct));
    });
    $("btnDeletePreset").disabled = !selectedUserPresetId;
  }

  function drawGridOverlay(mode) {
    gridOverlay.innerHTML = "";
    const ns = "http://www.w3.org/2000/svg";
    const addLine = (x1, y1, x2, y2, color, dash = "3,2") => {
      const l = document.createElementNS(ns, "line");
      l.setAttribute("x1", x1); l.setAttribute("y1", y1);
      l.setAttribute("x2", x2); l.setAttribute("y2", y2);
      l.setAttribute("stroke", color); l.setAttribute("stroke-width", "0.3");
      if (dash) l.setAttribute("stroke-dasharray", dash);
      gridOverlay.appendChild(l);
    };
    if (mode === "thirds") {
      [33.33, 66.66].forEach((p) => {
        addLine(p, 0, p, 100, "rgba(255,255,255,0.45)");
        addLine(0, p, 100, p, "rgba(255,255,255,0.45)");
      });
    } else if (mode === "golden") {
      [38.2, 61.8].forEach((p) => {
        addLine(p, 0, p, 100, "rgba(255,215,90,0.55)");
        addLine(0, p, 100, p, "rgba(255,215,90,0.55)");
      });
    } else if (mode === "crosshair") {
      addLine(44, 50, 48.5, 50, "rgba(88,166,255,0.8)", "");
      addLine(51.5, 50, 56, 50, "rgba(88,166,255,0.8)", "");
      addLine(50, 43, 50, 48, "rgba(88,166,255,0.8)", "");
      addLine(50, 52, 50, 57, "rgba(88,166,255,0.8)", "");
    } else if (mode === "cinema") {
      const rect = (y, h) => {
        const r = document.createElementNS(ns, "rect");
        r.setAttribute("x", 0); r.setAttribute("y", y);
        r.setAttribute("width", 100); r.setAttribute("height", h);
        r.setAttribute("fill", "rgba(0,0,0,0.78)");
        gridOverlay.appendChild(r);
      };
      rect(0, 12.5);
      rect(87.5, 12.5);
    }
  }

  function updateHistogram() {
    if (activeTab !== "color" || !renderer || !renderer.hasFrame) return;
    sampleCtx.drawImage(glCanvas, 0, 0, 160, 120);
    const data = sampleCtx.getImageData(0, 0, 160, 120).data;
    const bins = 64;
    const rH = new Float32Array(bins);
    const gH = new Float32Array(bins);
    const bH = new Float32Array(bins);
    const yH = new Float32Array(bins);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const y = (r * 54 + g * 183 + b * 19) >> 8;
      rH[r >> 2]++; gH[g >> 2]++; bH[b >> 2]++; yH[y >> 2]++;
    }
    let maxV = 1;
    for (let i = 0; i < bins; i++) {
      if (rH[i] > maxV) maxV = rH[i];
      if (gH[i] > maxV) maxV = gH[i];
      if (bH[i] > maxV) maxV = bH[i];
      if (yH[i] > maxV) maxV = yH[i];
    }

    const w = histCanvas.width, h = histCanvas.height;
    histCtx.clearRect(0, 0, w, h);
    histCtx.strokeStyle = "#21262D";
    histCtx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = (w * i) / 4;
      histCtx.beginPath(); histCtx.moveTo(x, 0); histCtx.lineTo(x, h); histCtx.stroke();
    }

    const drawCurve = (arr, fill, stroke) => {
      histCtx.beginPath();
      histCtx.moveTo(0, h);
      for (let i = 0; i < bins; i++) {
        const x = (i / (bins - 1)) * w;
        const y = h - 4 - (arr[i] / maxV) * (h - 10);
        histCtx.lineTo(x, y);
      }
      histCtx.lineTo(w, h);
      histCtx.closePath();
      histCtx.fillStyle = fill;
      histCtx.fill();
      histCtx.strokeStyle = stroke;
      histCtx.lineWidth = 1.2;
      histCtx.stroke();
    };
    drawCurve(yH, "rgba(230,237,243,0.16)", "rgba(230,237,243,0.55)");
    drawCurve(rH, "rgba(248,81,73,0.28)", "rgba(248,81,73,0.85)");
    drawCurve(gH, "rgba(63,185,80,0.28)", "rgba(63,185,80,0.85)");
    drawCurve(bH, "rgba(59,158,255,0.28)", "rgba(59,158,255,0.85)");
  }

  function applyAutoWB() {
    if (!renderer || !renderer.hasFrame) return;
    sampleCtx.drawImage(glCanvas, 0, 0, 160, 120);
    const data = sampleCtx.getImageData(0, 0, 160, 120).data;
    let sr = 0, sg = 0, sb = 0, n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sr += data[i]; sg += data[i + 1]; sb += data[i + 2];
    }
    const mr = sr / n, mg = sg / n, mb = sb / n;
    const avg = (mr + mg + mb) / 3;
    const clampG = (v) => Math.round(Math.max(0.5, Math.min(1.8, v)) * 100) / 100;
    params.red_gain = clampG(avg / Math.max(mr, 1));
    params.green_gain = clampG(avg / Math.max(mg, 1));
    params.blue_gain = clampG(avg / Math.max(mb, 1));
    syncUI();
    scheduleSaveState();
    showToast(t("toast_autowb", { r: params.red_gain.toFixed(2), g: params.green_gain.toFixed(2), b: params.blue_gain.toFixed(2) }));
  }

  function setSplitEnabled(on) {
    splitEnabled = !!on;
    $("btnSplit").classList.toggle("active", splitEnabled);
    $("btnSplit").setAttribute("aria-pressed", String(splitEnabled));
    splitHandle.classList.toggle("hidden", !splitEnabled);
    splitLblLeft.classList.toggle("hidden", !splitEnabled);
    splitLblRight.classList.toggle("hidden", !splitEnabled);
    splitHandle.style.left = `${(splitPos * 100).toFixed(2)}%`;
  }

  function setEyedropper(on, target = "selective") {
    eyedropperMode = !!on;
    eyedropperTarget = target;
    $("btnEyedrop").classList.toggle("active", eyedropperMode);
    $("btnEyedrop").setAttribute("aria-pressed", String(eyedropperMode));
    canvasFrame.classList.toggle("eyedrop-active", eyedropperMode);
    if (!eyedropperMode) eyedropLoupe.classList.add("hidden");
  }

  async function takeSnapshot(kind = "single") {
    if (!renderer || !renderer.hasFrame) return null;
    renderer.render(params, { cleanExport: true });
    const dataUrl = glCanvas.toDataURL("image/png");
    renderer.render(params, { splitEnabled, splitPos });
    triggerFlash();
    if (kind === "booth") return dataUrl;
    try {
      const res = await fetch("/api/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl, kind: "single" }),
      });
      const json = await res.json();
      if (json.ok) showToast(t("toast_snap_saved", { name: json.filename }));
    } catch {
      showToast(t("toast_snap_err"));
    }
    return dataUrl;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function startPhotoBooth() {
    if (boothBusy || !renderer || !renderer.hasFrame) return;
    boothBusy = true;
    const shots = [];
    try {
      for (let i = 1; i <= 4; i++) {
        for (let c = 3; c >= 1; c--) {
          countdownOverlay.textContent = String(c);
          countdownOverlay.classList.remove("hidden");
          await sleep(650);
        }
        countdownOverlay.classList.add("hidden");
        const url = await takeSnapshot("booth");
        if (url) shots.push(url);
        if (i < 4) await sleep(350);
      }
      // Compose 2x2 collage with dark PlayStation-styled border
      const cw = glCanvas.width, ch = glCanvas.height;
      const pad = 22, footerH = 44;
      const out = document.createElement("canvas");
      out.width = cw * 2 + pad * 3;
      out.height = ch * 2 + pad * 3 + footerH;
      const ctx = out.getContext("2d");
      ctx.fillStyle = "#0D1117";
      ctx.fillRect(0, 0, out.width, out.height);
      for (let i = 0; i < shots.length; i++) {
        const img = new Image();
        await new Promise((res) => { img.onload = res; img.src = shots[i]; });
        const x = pad + (i % 2) * (cw + pad);
        const y = pad + Math.floor(i / 2) * (ch + pad);
        ctx.drawImage(img, x, y, cw, ch);
        ctx.strokeStyle = "#30363D";
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, cw, ch);
      }
      ctx.fillStyle = "#58A6FF";
      ctx.font = "bold 18px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      const pName = presetName(PRESET_BY_ID[params.preset_id]);
      ctx.fillText(`PS3 EYE COLOR STUDIO  •  ${pName}`, out.width / 2, out.height - 16);

      const res = await fetch("/api/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: out.toDataURL("image/png"), kind: "booth" }),
      });
      const json = await res.json();
      if (json.ok) showToast(t("toast_booth_saved", { name: json.filename }), 3000);
    } finally {
      countdownOverlay.classList.add("hidden");
      boothBusy = false;
    }
  }

  function toggleRecord() {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    if (!renderer || !renderer.hasFrame) return;
    try {
      const stream = glCanvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      recChunks = [];
      mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        clearInterval(recTimer);
        recBadge.classList.add("hidden");
        $("btnRecord").classList.remove("recording");
        $("btnRecord").setAttribute("aria-pressed", "false");
        const rLbl = $("btnRecordLbl");
        if (rLbl) rLbl.textContent = t("btn_record");
        const blob = new Blob(recChunks, { type: "video/webm" });
        const dur = ((performance.now() - recStartMs) / 1000).toFixed(1);
        try {
          const res = await fetch("/api/video", { method: "POST", body: blob });
          const json = await res.json();
          if (json.ok) showToast(t("toast_vid_saved", { name: json.filename, dur }), 3000);
        } catch {
          showToast(t("toast_vid_err"));
        }
      };
      mediaRecorder.start(250);
      recStartMs = performance.now();
      $("btnRecord").classList.add("recording");
      $("btnRecord").setAttribute("aria-pressed", "true");
      recBadge.classList.remove("hidden");
      recTimer = setInterval(() => {
        const s = Math.floor((performance.now() - recStartMs) / 1000);
        const mm = String(Math.floor(s / 60)).padStart(2, "0");
        const ss = String(s % 60).padStart(2, "0");
        recBadge.textContent = `● REC ${mm}:${ss}`;
        const rLbl = $("btnRecordLbl");
        if (rLbl) rLbl.textContent = `${mm}:${ss}`;
      }, 250);
    } catch (err) {
      showToast(t("toast_rec_unsup", { err: err.message }));
    }
  }

  function updateVcamUI(vcam) {
    if (!vcam) return;
    lastVcamData = vcam;
    vcamActive = !!vcam.active;
    btnVcam.classList.toggle("active", vcamActive);
    btnVcam.setAttribute("aria-pressed", String(vcamActive));
    vcamBadge.classList.toggle("hidden", !vcamActive);
    if (vcam.registeredSystem) {
      vcamRegStatus.textContent = t("vcam_sys");
      vcamRegStatus.className = "status-pill status-ok";
    } else if (vcam.registeredUser) {
      vcamRegStatus.textContent = t("vcam_user");
      vcamRegStatus.className = "status-pill status-ok";
    } else {
      vcamRegStatus.textContent = t("vcam_not_inst");
      vcamRegStatus.className = "status-pill status-err";
    }
  }

  function ensureVcamWs() {
    if (vcamWs && (vcamWs.readyState === WebSocket.OPEN || vcamWs.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/vcam`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { vcamAck = true; };
    ws.onmessage = (ev) => {
      if (ev.data === "ack") vcamAck = true;
    };
    ws.onclose = () => {
      if (vcamWs === ws) vcamWs = null;
      vcamAck = true;
      if (vcamActive) setTimeout(ensureVcamWs, 800);
    };
    vcamWs = ws;
  }

  function sendVcamFrameIfReady() {
    if (!vcamActive || !renderer || !renderer.hasFrame || !vcamAck) return;
    if (!vcamWs || vcamWs.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    if (now - vcamLastSendMs < 32) return; // ~30 FPS cap
    vcamLastSendMs = now;

    const w = glCanvas.width;
    const h = glCanvas.height;
    const pixBytes = w * h * 4;
    const total = 6 + pixBytes;
    if (!vcamPixelBuf || vcamPixelBuf.byteLength !== total) {
      vcamPixelBuf = new Uint8Array(total);
    }
    // Render cleanly without preview-only overlays (split / focus peaking / zebra)
    const needClean = splitEnabled || params.focus_peaking || params.zebra;
    if (needClean) {
      renderer.render(params, { cleanExport: true });
    }
    const gl = renderer.gl;
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, vcamPixelBuf, 6);
    if (needClean) {
      renderer.render(params, { splitEnabled, splitPos });
    }
    const dv = new DataView(vcamPixelBuf.buffer);
    dv.setUint16(0, w, true);
    dv.setUint16(2, h, true);
    dv.setUint16(4, 1, true); // bit 0 = bottom-up RGBA (WebGL readPixels)
    vcamAck = false;
    try {
      vcamWs.send(vcamPixelBuf);
      window.__psEyeVcamSent = (window.__psEyeVcamSent || 0) + 1;
    } catch {
      vcamAck = true;
    }
  }

  async function setVcamActive(active, silent = false) {
    try {
      const res = await fetch("/api/vcam/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !!active }),
      });
      const json = await res.json();
      updateVcamUI(json.vcam);
      if (vcamActive) {
        ensureVcamWs();
        if (!silent) showToast(t("toast_vcam_on"), 2600);
      } else if (!silent) {
        showToast(t("toast_vcam_off"));
      }
    } catch {
      if (!silent) showToast(t("toast_vcam_err"));
    }
  }

  let dlssInfo = { mode: "off", srReady: false, nrReady: false, gpuName: "NVIDIA RTX", lastMs: 0, statusText: "" };

  function updateDlssUI(dlss) {
    if (!dlss) return;
    lastDlssData = dlss;
    dlssInfo = dlss;
    params.dlss_mode = dlss.mode || "off";
    const active = params.dlss_mode !== "off";
    btnDlss.classList.toggle("active", active);
    btnDlss.setAttribute("aria-pressed", String(active));
    dlssBadge.classList.toggle("hidden", !active);
    if (dlssModeSelect) dlssModeSelect.value = params.dlss_mode;
    if (dlssGpuName) dlssGpuName.textContent = dlss.gpuName || "NVIDIA RTX";
    if (active && dlss.srReady) {
      const tag = params.dlss_mode === "upscale2x" ? "DLSS 2×" : "DLAA";
      const msTxt = dlss.lastMs > 0 ? ` · ${dlss.lastMs.toFixed(1)} ${t("ms_unit")}` : "";
      dlssBadge.textContent = `${tag}${msTxt}`;
      dlssStatusPill.textContent = t("dlss_active", { tag, ms: msTxt });
      dlssStatusPill.className = "status-pill status-ok";
    } else if (!dlss.srReady) {
      dlssStatusPill.textContent = t("dlss_unavail");
      dlssStatusPill.className = "status-pill status-err";
    } else {
      dlssStatusPill.textContent = t("dlss_off_ready");
      dlssStatusPill.className = "status-pill status-warn";
    }
    if (dlssNote) {
      dlssNote.innerHTML = dlss.nrReady ? t("dlss_note_nr") : t("dlss_note_rtx");
    }
  }

  async function setDlssMode(mode, silent = false) {
    try {
      const res = await fetch("/api/dlss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const json = await res.json();
      updateDlssUI(json.dlss);
      if (!silent) {
        const names = { off: t("toast_dlss_off"), dlaa: t("toast_dlss_dlaa"), upscale2x: t("toast_dlss_2x") };
        showToast(names[mode] || t("toast_dlss_upd"), 2600);
      }
    } catch {
      if (!silent) showToast(t("toast_dlss_err"));
    }
  }

  function applyStatusPayload(data) {
    lastGoodStatus = { text: data.statusText, level: data.statusLevel };
    setStatus(translateServerText(data.statusText), data.statusLevel);
    isDemo = !!data.isDemo;
    cameraSelect.innerHTML = "";
    for (const dev of data.devices || []) {
      const opt = document.createElement("option");
      opt.value = dev;
      opt.textContent = dev;
      cameraSelect.appendChild(opt);
    }
    const demoOpt = document.createElement("option");
    demoOpt.value = "__demo__";
    demoOpt.textContent = t("demo_option");
    cameraSelect.appendChild(demoOpt);
    cameraSelect.value = data.currentDevice || "__demo__";

    if (data.modes && data.modes.length > 0) {
      lastModesList = data.modes;
    }
    if (modeSelect.options.length === 0) {
      for (const m of lastModesList) {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = modeLabel(m.label);
        modeSelect.appendChild(opt);
      }
    }
    modeSelect.value = data.currentMode;
    if (data.vcam) updateVcamUI(data.vcam);
    if (data.dlss) updateDlssUI(data.dlss);
    updateHud();
  }

  function connectVideoWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/video`);
    ws.binaryType = "arraybuffer";

    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength < 8) return;
      if (frozen) {
        if (ws.readyState === WebSocket.OPEN) ws.send("ack");
        return;
      }
      const dv = new DataView(ev.data);
      const w = dv.getUint16(0, true);
      const h = dv.getUint16(2, true);
      const flags = dv.getUint16(4, true);
      const fps = dv.getUint16(6, true) / 10.0;
      const bottomUp = (flags & 1) !== 0;
      isDemo = (flags & 2) !== 0;
      const dlssFrame = (flags & 4) !== 0;
      const isBusy = (flags & 8) !== 0;
      if (isBusy !== cameraBusy) {
        cameraBusy = isBusy;
        if (isBusy) {
          setStatus(t("status_busy"), "err");
        } else if (lastGoodStatus.text) {
          setStatus(translateServerText(lastGoodStatus.text), lastGoodStatus.level);
        }
      }
      dlssBadge.classList.toggle("hidden", !dlssFrame && params.dlss_mode === "off");
      cameraFps = fps;

      if (w !== frameW || h !== frameH) {
        frameW = w;
        frameH = h;
        fitCanvasFrame();
      }
      const pixels = new Uint8Array(ev.data, 8);
      if (renderer && pixels.byteLength === w * h * 4) {
        if (segmenter && needsAiSegmenter()) {
          if (segmenter.status === "idle") {
            segmenter.ensureReady();
          } else if (segmenter.isReady) {
            const mask = segmenter.segmentBGRA(pixels, w, h, bottomUp);
            if (mask) renderer.uploadMask(mask.data, mask.width, mask.height);
          }
        }
        renderer.uploadFrame(pixels, w, h, bottomUp);
      }
      window.__psEyeFrames = (window.__psEyeFrames || 0) + 1;
      if (ws.readyState === WebSocket.OPEN) ws.send("ack");
    };

    ws.onclose = () => {
      setTimeout(connectVideoWS, 900);
    };
  }

  // Render loop (smooth animated shader effects + freeze frame live tweaking!)
  let histTick = 0;
  function animate() {
    if (renderer && renderer.hasFrame) {
      const recording = mediaRecorder && mediaRecorder.state === "recording";
      renderer.render(params, {
        cleanExport: !!recording,
        splitEnabled,
        splitPos,
      });
      sendVcamFrameIfReady();
      histTick++;
      if (histTick % 6 === 0) {
        updateHistogram();
        updateHud();
      }
    }
    requestAnimationFrame(animate);
  }

  function wireEvents() {
    window.addEventListener("resize", fitCanvasFrame);

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll(".tab-btn").forEach((b) => {
          const isAct = b === btn;
          b.classList.toggle("active", isAct);
          b.setAttribute("aria-selected", String(isAct));
        });
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("active", p.id === `tab-${activeTab}`));
      });
    });

    // Preset search
    const searchEl = $("presetSearch");
    const clearSearchEl = $("btnClearSearch");
    if (searchEl && clearSearchEl) {
      searchEl.addEventListener("input", () => {
        presetQuery = searchEl.value;
        clearSearchEl.classList.toggle("hidden", !presetQuery);
        renderPresetsGrid();
      });
      clearSearchEl.addEventListener("click", () => {
        presetQuery = "";
        searchEl.value = "";
        clearSearchEl.classList.add("hidden");
        renderPresetsGrid();
        searchEl.focus();
      });
      searchEl.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          presetQuery = "";
          searchEl.value = "";
          clearSearchEl.classList.add("hidden");
          renderPresetsGrid();
          searchEl.blur();
        }
      });
    }

    // Camera controls
    cameraSelect.addEventListener("change", async () => {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device: cameraSelect.value }),
      });
      applyStatusPayload(await res.json());
    });
    modeSelect.addEventListener("change", async () => {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: modeSelect.value }),
      });
      applyStatusPayload(await res.json());
    });
    $("btnRefresh").addEventListener("click", async () => {
      const res = await fetch("/api/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device: "__refresh__" }),
      });
      applyStatusPayload(await res.json());
      showToast(t("toast_cam_reconn"));
    });

    // Top actions
    $("btnSnap").addEventListener("click", () => takeSnapshot("single"));
    $("btnBooth").addEventListener("click", startPhotoBooth);
    $("btnRecord").addEventListener("click", toggleRecord);
    btnVcam.addEventListener("click", () => setVcamActive(!vcamActive));
    btnDlss.addEventListener("click", () => {
      const order = { off: "dlaa", dlaa: "upscale2x", upscale2x: "off" };
      setDlssMode(order[params.dlss_mode || "off"] || "dlaa");
    });
    dlssModeSelect.addEventListener("change", () => setDlssMode(dlssModeSelect.value));
    $("btnSplit").addEventListener("click", () => setSplitEnabled(!splitEnabled));
    $("btnEyedrop").addEventListener("click", () => setEyedropper(!eyedropperMode, "selective"));
    $("btnRandom").addEventListener("click", () => {
      const pool = PRESETS.filter((p) => p.id !== "original");
      const pick = pool[Math.floor(Math.random() * pool.length)];
      selectedUserPresetId = null;
      params.preset_id = pick.id;
      syncUI();
      showToast(t("toast_rand", { name: presetName(pick) }));
      scheduleSaveState();
    });
    $("btnFolder").addEventListener("click", () => fetch("/api/open_captures", { method: "POST" }));
    const btnLang = $("btnLang");
    if (btnLang) {
      btnLang.addEventListener("click", () => {
        applyLanguage(getLang() === "ru" ? "en" : "ru");
      });
    }
    const langSelect = $("langSelect");
    if (langSelect) {
      langSelect.addEventListener("change", (e) => {
        applyLanguage(e.target.value);
      });
    }

    // Bottom bar
    $("slIntensity").addEventListener("input", (e) => {
      params.intensity = parseInt(e.target.value, 10) / 100;
      $("valIntensity").textContent = `${e.target.value}%`;
      syncRangeFill(e.target);
      scheduleSaveState();
    });
    $("slIntensity").addEventListener("dblclick", () => {
      params.intensity = 1.0;
      syncUI();
    });
    $("slZoom").addEventListener("input", (e) => {
      params.zoom = parseFloat(e.target.value);
      $("valZoom").textContent = `${params.zoom.toFixed(1)}×`;
      syncRangeFill(e.target);
      updateHud();
    });
    $("slZoom").addEventListener("dblclick", () => {
      params.zoom = 1.0;
      syncUI();
    });
    $("btnFlipH").addEventListener("click", () => { params.flip_h = !params.flip_h; syncUI(); scheduleSaveState(); });
    $("btnFlipV").addEventListener("click", () => { params.flip_v = !params.flip_v; syncUI(); scheduleSaveState(); });
    $("btnRotate").addEventListener("click", () => { params.rotate = (params.rotate + 90) % 360; syncUI(); scheduleSaveState(); });
    $("btnFreeze").addEventListener("click", () => {
      frozen = !frozen;
      $("btnFreeze").classList.toggle("active", frozen);
      $("btnFreeze").setAttribute("aria-pressed", String(frozen));
      updateHud();
    });
    $("btnResetAll").addEventListener("click", () => {
      selectedUserPresetId = null;
      const keepLang = params.lang;
      params = { ...DEFAULT_PARAMS, lang: keepLang };
      syncUI();
      scheduleSaveState();
      showToast(t("toast_reset_all"));
    });

    // Color & FX tab controls
    $("btnAutoWB").addEventListener("click", applyAutoWB);
    $("btnPointWB").addEventListener("click", () => {
      setEyedropper(true, "wb");
      showToast(t("toast_pick_wb"), 2800);
    });
    $("btnPickPop").addEventListener("click", () => {
      setEyedropper(true, "selective");
      showToast(t("toast_pick_pop"), 2800);
    });
    $("chkSelective").addEventListener("change", (e) => { params.selective_enabled = e.target.checked; scheduleSaveState(); });
    $("chkInvert").addEventListener("change", (e) => { params.invert = e.target.checked; scheduleSaveState(); });
    $("dtDark").addEventListener("input", (e) => { params.duotone_dark = e.target.value; scheduleSaveState(); });
    $("dtLight").addEventListener("input", (e) => { params.duotone_light = e.target.value; scheduleSaveState(); });

    // Background tab controls
    $("bgModeSelect").addEventListener("change", (e) => {
      params.bg_mode = e.target.value;
      if (params.bg_mode === "image" && !params.bg_image && backgroundsList.length > 0) {
        params.bg_image = backgroundsList[0].filename;
      }
      syncUI();
      scheduleSaveState();
    });
    $("bgCutoutSelect").addEventListener("change", (e) => {
      params.bg_cutout = e.target.value;
      syncUI();
      scheduleSaveState();
    });
    $("bgFitSelect").addEventListener("change", (e) => {
      params.bg_fit = e.target.value;
      scheduleSaveState();
    });
    $("chkBgFlipH").addEventListener("change", (e) => {
      params.bg_flip_h = e.target.checked;
      scheduleSaveState();
    });
    $("chkBgApplyFilter").addEventListener("change", (e) => {
      params.bg_apply_filter = e.target.checked;
      scheduleSaveState();
    });
    $("bgChromaColor").addEventListener("input", (e) => {
      params.bg_chroma_color = e.target.value;
      scheduleSaveState();
    });
    $("btnPickChroma").addEventListener("click", () => {
      setEyedropper(true, "chroma");
      showToast(t("toast_pick_chroma"), 2600);
    });
    $("btnBgUpload").addEventListener("click", () => $("bgFileInput").click());
    $("bgFileInput").addEventListener("change", async (e) => {
      await uploadBackgroundFiles(e.target.files);
      e.target.value = "";
    });
    $("btnBgFolder").addEventListener("click", () => fetch("/api/open_backgrounds", { method: "POST" }));
    $("btnBgRefresh").addEventListener("click", async () => {
      try {
        backgroundsList = await (await fetch("/api/backgrounds")).json();
        renderBackgroundGallery();
        showToast(t("toast_bg_refreshed"));
      } catch {}
    });
    $("btnCaptureRefBg").addEventListener("click", async () => {
      if (bgCaptureBusy || !renderer || !renderer.hasFrame) return;
      bgCaptureBusy = true;
      try {
        showToast(t("toast_step_out"), 1200);
        for (let c = 3; c >= 1; c--) {
          countdownOverlay.textContent = String(c);
          countdownOverlay.classList.remove("hidden");
          await sleep(950);
        }
        countdownOverlay.classList.add("hidden");
        if (renderer.captureRefBackground(params)) {
          triggerFlash();
          showToast(t("toast_ref_saved"), 2400);
        }
      } finally {
        bgCaptureBusy = false;
      }
    });

    const bgGallery = $("bgGallery");
    bgGallery.addEventListener("dragover", (e) => {
      e.preventDefault();
      bgGallery.classList.add("drag-over");
    });
    bgGallery.addEventListener("dragleave", () => bgGallery.classList.remove("drag-over"));
    bgGallery.addEventListener("drop", async (e) => {
      e.preventDefault();
      bgGallery.classList.remove("drag-over");
      if (e.dataTransfer && e.dataTransfer.files) {
        await uploadBackgroundFiles(e.dataTransfer.files);
      }
    });

    $("btnResetColor").addEventListener("click", () => {
      Object.assign(params, {
        exposure: 0, brightness: 0, contrast: 0, gamma: 1, highlights: 0, shadows: 0,
        temperature: 0, tint: 0, saturation: 0, vibrance: 0, hue_shift: 0,
        red_gain: 1, green_gain: 1, blue_gain: 1,
        selective_enabled: false, selective_hue: 0, selective_tolerance: 32,
      });
      syncUI();
      scheduleSaveState();
      showToast(t("toast_reset_color"));
    });
    $("btnResetFX").addEventListener("click", () => {
      Object.assign(params, {
        sharpen: 0, blur: 0, bloom: 0, vignette: 0, chroma: 0,
        grain: 0, scanlines: 0, crt_curvature: 0, posterize: 0, pixelate: 0, invert: false,
        neural_tone: 0, neural_structure: 0, neural_denoise: 0,
      });
      syncUI();
      scheduleSaveState();
      showToast(t("toast_reset_fx"));
    });

    // Camera/Studio overlays
    $("overlaySelect").addEventListener("change", (e) => drawGridOverlay(e.target.value));
    $("chkFocus").addEventListener("change", (e) => { params.focus_peaking = e.target.checked; });
    $("chkZebra").addEventListener("change", (e) => { params.zebra = e.target.checked; });
    $("chkHud").addEventListener("change", (e) => { showHud = e.target.checked; updateHud(); });

    // Virtual camera management buttons
    chkVcamAuto.addEventListener("change", (e) => {
      params.vcam_autostart = e.target.checked;
      scheduleSaveState();
    });
    $("btnVcamInstallSys").addEventListener("click", async () => {
      const res = await fetch("/api/vcam/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "system" }),
      });
      const json = await res.json();
      updateVcamUI(json.vcam);
      showToast(translateServerText(json.message) || t("toast_done"), 3600);
      setTimeout(async () => {
        const st = await (await fetch("/api/vcam/status")).json();
        updateVcamUI(st);
      }, 2500);
    });
    $("btnVcamRefresh").addEventListener("click", async () => {
      const st = await (await fetch("/api/vcam/status")).json();
      updateVcamUI(st);
      showToast(t("toast_status_upd"));
    });
    $("btnVcamUninstall").addEventListener("click", async () => {
      await setVcamActive(false, true);
      const res = await fetch("/api/vcam/unregister", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "user" }),
      });
      const json = await res.json();
      updateVcamUI(json.vcam);
      showToast(translateServerText(json.message) || t("toast_cam_removed"), 2800);
    });

    // Save/Delete user preset modal
    const modal = $("saveModal");
    const nameInput = $("presetNameInput");
    $("btnSavePreset").addEventListener("click", () => {
      nameInput.value = "";
      modal.classList.remove("hidden");
      setTimeout(() => nameInput.focus(), 40);
    });
    $("modalCancel").addEventListener("click", () => modal.classList.add("hidden"));
    $("modalConfirm").addEventListener("click", async () => {
      const name = nameInput.value.trim();
      if (!name) return;
      const base = PRESET_BY_ID[params.preset_id] || PRESETS[0];
      const res = await fetch("/api/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, colors: base.colors, params }),
      });
      const json = await res.json();
      if (json.ok) {
        userPresets = json.userPresets || [];
        selectedUserPresetId = json.preset.id;
        renderPresetsGrid();
        showToast(t("toast_preset_saved", { name }));
      }
      modal.classList.add("hidden");
    });
    nameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("modalConfirm").click();
      if (e.key === "Escape") modal.classList.add("hidden");
    });
    $("btnDeletePreset").addEventListener("click", async () => {
      if (!selectedUserPresetId) return;
      const res = await fetch(`/api/presets/${encodeURIComponent(selectedUserPresetId)}`, { method: "DELETE" });
      const json = await res.json();
      if (json.ok) {
        userPresets = json.userPresets || [];
        selectedUserPresetId = null;
        renderPresetsGrid();
        showToast(t("toast_preset_deleted"));
      }
    });

    // Canvas mouse interactions: Split drag & Eyedropper
    canvasFrame.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const rect = canvasFrame.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      if (eyedropperMode && renderer && renderer.hasFrame) {
        const [r, g, b] = renderer.samplePixelRGB(nx, ny);
        if (eyedropperTarget === "wb") {
          const avg = (r + g + b) / 3;
          const clampG = (v) => Math.round(Math.max(0.5, Math.min(1.8, v)) * 100) / 100;
          params.red_gain = clampG(avg / Math.max(r, 8));
          params.green_gain = clampG(avg / Math.max(g, 8));
          params.blue_gain = clampG(avg / Math.max(b, 8));
          showToast(t("toast_wb_point", { r: params.red_gain.toFixed(2), g: params.green_gain.toFixed(2), b: params.blue_gain.toFixed(2) }));
        } else if (eyedropperTarget === "chroma") {
          const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
          params.bg_chroma_color = hex;
          params.bg_cutout = "chroma";
          if (params.bg_mode === "none") params.bg_mode = backgroundsList.length > 0 ? "image" : "blur";
          showToast(t("toast_chroma_key", { hex: hex.toUpperCase() }));
        } else {
          const [h] = rgbToHsv(r, g, b);
          params.selective_hue = Math.round(h) % 360;
          params.selective_enabled = true;
          showToast(t("toast_hue_picked", { h: params.selective_hue }));
        }
        setEyedropper(false);
        syncUI();
        scheduleSaveState();
        return;
      }
      if (splitEnabled) {
        draggingSplit = true;
        splitPos = Math.max(0.02, Math.min(0.98, nx));
        splitHandle.style.left = `${(splitPos * 100).toFixed(2)}%`;
      }
    });
    window.addEventListener("mousemove", (e) => {
      const rect = canvasFrame.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      if (draggingSplit) {
        splitPos = Math.max(0.02, Math.min(0.98, nx));
        splitHandle.style.left = `${(splitPos * 100).toFixed(2)}%`;
        return;
      }
      if (eyedropperMode && renderer && renderer.hasFrame && nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
        const [r, g, b] = renderer.samplePixelRGB(nx, ny);
        const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
        loupeSwatch.style.background = hex;
        loupeText.textContent = `${hex} (${r},${g},${b})`;
        eyedropLoupe.style.left = `${Math.min(e.clientX - rect.left + 14, rect.width - 175)}px`;
        eyedropLoupe.style.top = `${Math.max(10, e.clientY - rect.top - 34)}px`;
        eyedropLoupe.classList.remove("hidden");
      } else if (eyedropperMode) {
        eyedropLoupe.classList.add("hidden");
      }
      if (splitEnabled && !eyedropperMode) {
        const near = Math.abs(nx - splitPos) < 0.03 && ny >= 0 && ny <= 1;
        canvasFrame.classList.toggle("split-hover", near);
      }
    });
    window.addEventListener("mouseup", () => { draggingSplit = false; });

    // Hotkeys
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const modal = $("saveModal");
        if (modal && !modal.classList.contains("hidden")) {
          modal.classList.add("hidden");
          return;
        }
        if (eyedropperMode) {
          setEyedropper(false);
          return;
        }
      }
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      const k = e.key.toLowerCase();
      if (e.code === "Space" || e.key === "F12") { e.preventDefault(); takeSnapshot("single"); }
      else if (k === "b") startPhotoBooth();
      else if (k === "r") toggleRecord();
      else if (k === "v") setVcamActive(!vcamActive);
      else if (k === "c") setSplitEnabled(!splitEnabled);
      else if (k === "f") $("btnFreeze").click();
      else if (k === "m") $("btnFlipH").click();
      else if (k === "i") setEyedropper(!eyedropperMode, "selective");
      else if (k === "0") $("btnResetAll").click();
    });
  }

  async function boot() {
    if (window.PSEyeSegmenter) {
      segmenter = new window.PSEyeSegmenter(updateAiStatusBadge);
    }
    buildSliders();
    applyLanguage(getLang(), { persist: false, silent: true });
    wireEvents();
    try {
      const res = await fetch("/api/init");
      const data = await res.json();
      userPresets = data.userPresets || [];
      backgroundsList = data.backgrounds || [];
      if (data.lastState && typeof data.lastState === "object") {
        params = { ...DEFAULT_PARAMS, ...data.lastState };
      }
      if (params.lang === "ru" || params.lang === "en") {
        applyLanguage(params.lang, { persist: false, silent: true });
      }
      applyStatusPayload(data);
    } catch (err) {
      setStatus(t("status_server_err"), "err");
    }

    window.__psEyeSetLang = (lang) => applyLanguage(lang, { persist: false, silent: true });
    window.__psEyeDebug = () => ({
      lang: params.lang,
      preset: params.preset_id,
      bgMode: params.bg_mode,
      bgCutout: params.bg_cutout,
      bgImage: params.bg_image,
      backgroundsCount: backgroundsList.length,
      histCount: renderer ? renderer.histCount : 0,
      hasMask: renderer ? renderer.hasMask : false,
      hasBgImg: renderer ? renderer.hasBgImg : false,
      gifFrames: gifPlayer ? gifPlayer.framesDecoded : 0,
      isGifActive: !!(gifPlayer && gifPlayer.active),
      seg: segmenter ? segmenter.getDebugInfo() : null,
      glError: renderer ? renderer.gl.getError() : -1,
    });
    window.__psEyeApplyDebug = async (patch) => {
      Object.assign(params, patch || {});
      syncUI();
      if (patch && patch.refreshBackgrounds) {
        backgroundsList = await (await fetch("/api/backgrounds")).json();
        renderBackgroundGallery();
        if (params.bg_image) ensureBgImageLoaded(params.bg_image);
      }
      if (needsAiSegmenter() && segmenter) {
        await segmenter.ensureReady();
      }
      return window.__psEyeDebug();
    };

    renderPresetsGrid();
    syncUI();
    connectVideoWS();
    if (params.vcam_autostart !== false) {
      setVcamActive(true, true);
    }
    setInterval(async () => {
      if (params.dlss_mode !== "off") {
        try {
          const d = await (await fetch("/api/dlss/status")).json();
          updateDlssUI(d);
        } catch {}
      }
    }, 1500);
    requestAnimationFrame(animate);
  }

  boot();
})();
