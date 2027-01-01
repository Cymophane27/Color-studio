/**
 * WebGL2 Real-Time GPU Color Grading & FX Engine for PS3 Eye Color Studio.
 * Uploads raw BGRA frames straight to a GPU texture with zero CPU conversion.
 */

(function () {
  const PRESET_CATEGORIES = ["Все", "Кино", "Ретро", "Неон", "Градиент", "Ч/Б", "Арт", "Мои"];

  const PRESETS = [
    { id: "original", code: 0, name: "Оригинал", category: "Все", colors: ["#30363D", "#6E7681", "#C9D1D9"] },
    // Кино
    { id: "discipline", code: 29, name: "Дисциплина", category: "Кино", colors: ["#070708", "#3D3024", "#C8A97E"] },
    { id: "teal_orange", code: 1, name: "Teal & Orange", category: "Кино", colors: ["#0B4F6C", "#20A4F3", "#FF8C42"] },
    { id: "warm_cinema", code: 2, name: "Тёплое кино", category: "Кино", colors: ["#3D1E14", "#C86D3B", "#F6C28B"] },
    { id: "cold_nordic", code: 3, name: "Холодный триллер", category: "Кино", colors: ["#10212E", "#4A7C9D", "#B7D3E3"] },
    { id: "matrix", code: 4, name: "Матрица", category: "Кино", colors: ["#021506", "#16A34A", "#86EFAC"] },
    { id: "golden_dune", code: 5, name: "Дюна", category: "Кино", colors: ["#3B2610", "#C88A3B", "#F7D9A0"] },
    // Ретро
    { id: "kodak_portra", code: 6, name: "Kodak Portra", category: "Ретро", colors: ["#5A463B", "#D7A688", "#F7E6CF"] },
    { id: "fuji_velvia", code: 7, name: "Fuji Velvia", category: "Ретро", colors: ["#1B5E3F", "#38A169", "#F6AD55"] },
    { id: "polaroid", code: 8, name: "Полароид 80-х", category: "Ретро", colors: ["#3E3151", "#C29B61", "#EFE7C8"] },
    { id: "sepia", code: 9, name: "Сепия", category: "Ретро", colors: ["#3B2514", "#8C6239", "#DEC49E"] },
    { id: "vhs_tape", code: 10, name: "VHS Кассета", category: "Ретро", colors: ["#241C3B", "#5271FF", "#FF5C8D"] },
    { id: "gameboy", code: 11, name: "Game Boy DMG", category: "Ретро", colors: ["#0F380F", "#306230", "#9BBC0F"] },
    // Неон
    { id: "sandevistan", code: 27, name: "Сандевистан", category: "Неон", colors: ["#00F5D4", "#B8FF00", "#FF2E97"] },
    { id: "cyberpunk", code: 12, name: "Киберпанк", category: "Неон", colors: ["#1A0B2E", "#00F5D4", "#FF2E97"] },
    { id: "vaporwave", code: 13, name: "Vaporwave", category: "Неон", colors: ["#3C1C7A", "#FF71CE", "#01CDFE"] },
    { id: "infrared", code: 14, name: "Инфракрасный", category: "Неон", colors: ["#1E293B", "#06B6D4", "#F43F5E"] },
    { id: "night_vision", code: 15, name: "Ночное видение", category: "Неон", colors: ["#031707", "#22C55E", "#D9F99D"] },
    { id: "thermal", code: 16, name: "Тепловизор", category: "Неон", colors: ["#1E0A47", "#D94646", "#FEF08A"] },
    { id: "duotone", code: 17, name: "Дуотон", category: "Неон", colors: ["#14145A", "#7C3AED", "#FFC341"] },
    { id: "glitch", code: 18, name: "Глитч RGB", category: "Неон", colors: ["#0F172A", "#06B6D4", "#F43F5E"] },
    // Градиент
    { id: "grad_ultra", code: 30, name: "Ультра-маджента", category: "Градиент", gradA: "#FF2CDF", gradB: "#0014FF", colors: ["#FF2CDF", "#8020EF", "#0014FF"] },
    { id: "grad_cyber_rose", code: 31, name: "Кибер-роза", category: "Градиент", gradA: "#00E1FD", gradB: "#FC007A", colors: ["#00E1FD", "#7E71BC", "#FC007A"] },
    { id: "grad_emerald_cobalt", code: 32, name: "Изумруд-кобальт", category: "Градиент", gradA: "#00FF5B", gradB: "#0014FF", colors: ["#00FF5B", "#008AAD", "#0014FF"] },
    { id: "grad_aqua_indigo", code: 33, name: "Электро-аква", category: "Градиент", gradA: "#00E5FF", gradB: "#1200FF", colors: ["#00E5FF", "#0973FF", "#1200FF"] },
    { id: "grad_solar_flame", code: 34, name: "Солнечный пламень", category: "Градиент", gradA: "#FFE53B", gradB: "#FF2525", colors: ["#FFE53B", "#FF8530", "#FF2525"] },
    { id: "grad_peach_neon", code: 35, name: "Персик-неон", category: "Градиент", gradA: "#FFD194", gradB: "#FF005B", colors: ["#FFD194", "#FF6978", "#FF005B"] },
    { id: "grad_lime_cyan", code: 36, name: "Лайм-циан", category: "Градиент", gradA: "#FFE53B", gradB: "#00FFFF", colors: ["#FFE53B", "#80F29D", "#00FFFF"] },
    { id: "grad_synth_violet", code: 37, name: "Синт-фиолет", category: "Градиент", gradA: "#FF0A6C", gradB: "#2D27FF", colors: ["#FF0A6C", "#9619B6", "#2D27FF"] },
    // Ч/Б
    { id: "mog", code: 28, name: "Мог (MOG)", category: "Ч/Б", colors: ["#050608", "#4B5563", "#F3F4F6"] },
    { id: "noir", code: 19, name: "Нуар Ч/Б", category: "Ч/Б", colors: ["#08080A", "#52525B", "#F4F4F5"] },
    { id: "silver_bw", code: 20, name: "Мягкий Ч/Б", category: "Ч/Б", colors: ["#232528", "#8A8F98", "#E5E7EB"] },
    { id: "cyanotype", code: 21, name: "Цианотипия", category: "Ч/Б", colors: ["#091B38", "#1E5AA8", "#C8E3FF"] },
    // Арт
    { id: "cartoon", code: 22, name: "Комикс", category: "Арт", colors: ["#1D3557", "#E63946", "#F1FAEE"] },
    { id: "sketch", code: 23, name: "Карандаш", category: "Арт", colors: ["#334155", "#94A3B8", "#F8FAFC"] },
    { id: "pixel_retro", code: 24, name: "Пиксель-арт", category: "Арт", colors: ["#2E1065", "#DB2777", "#FDE047"] },
    { id: "kaleidoscope", code: 25, name: "Калейдоскоп", category: "Арт", colors: ["#312E81", "#A855F7", "#22D3EE"] },
    { id: "negative", code: 26, name: "Негатив", category: "Арт", colors: ["#00D4FF", "#7B2CBF", "#FF006E"] },
  ];

  const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));

  const VERT_SRC = `#version 300 es
  in vec2 aPos;
  out vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }`;

  const FRAG_SRC = `#version 300 es
  precision highp float;

  in vec2 vUv;
  out vec4 fragColor;

  uniform sampler2D uTex;
  uniform sampler2D uMaskTex;
  uniform sampler2D uBgTex;
  uniform sampler2D uRefBgTex;
  uniform highp sampler2DArray uHistTex;
  uniform vec2 uTexSize;
  uniform vec2 uOutSize;
  uniform vec2 uBgImgSize;
  uniform float uTime;
  uniform int uBottomUp;
  uniform int uHasMask;
  uniform int uHasBgImg;
  uniform int uHasRefBg;
  uniform int uHistHead;
  uniform int uHistCount;

  // Virtual Background
  uniform int uBgMode;        // 0=off, 1=blur, 2=image
  uniform int uBgCutout;      // 0=ai, 1=ref, 2=chroma
  uniform float uBgThreshold; // 0..1
  uniform float uBgSoftness;  // 0.01..0.5
  uniform float uBgBlur;      // 0..1
  uniform int uBgFit;         // 0=cover, 1=contain
  uniform int uBgFlipH;
  uniform int uBgApplyFilter;
  uniform vec3 uChromaColor;

  // Sandevistan FX
  uniform float uSandeTrail;  // 0..1
  uniform float uSandeGlow;   // 0..1
  uniform float uSandePulse;  // 0..1

  // Geometry
  uniform int uFlipH;
  uniform int uFlipV;
  uniform int uRotate; // 0, 1, 2, 3 (x90 deg)
  uniform float uZoom;
  uniform float uCurvature;

  // Preset & Mix
  uniform int uPreset;
  uniform float uIntensity;
  uniform vec3 uDuotoneDark;
  uniform vec3 uDuotoneLight;

  // Color Grading
  uniform float uExposure;
  uniform float uBrightness;
  uniform float uContrast;
  uniform float uGamma;
  uniform float uHighlights;
  uniform float uShadows;
  uniform float uTemperature;
  uniform float uTint;
  uniform float uSaturation;
  uniform float uVibrance;
  uniform float uHueShift;
  uniform vec3 uRgbGain;

  // Selective Color
  uniform int uSelectiveEnabled;
  uniform float uSelectiveHue; // 0..1
  uniform float uSelectiveTol; // 0.02..0.35

  // FX
  uniform float uSharpen;
  uniform float uBlur;
  uniform float uBloom;
  uniform float uVignette;
  uniform float uChroma;
  uniform float uGrain;
  uniform float uScanlines;
  uniform float uPosterize;
  uniform float uPixelate;
  uniform int uInvert;
  uniform float uNeuralTone;
  uniform float uNeuralStructure;
  uniform float uNeuralDenoise;

  // Preview-only helpers & Split
  uniform int uSplitEnabled;
  uniform float uSplitPos;
  uniform int uFocusPeaking;
  uniform int uZebra;

  const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float luma(vec3 c) { return dot(c, LUMA_W); }

  vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-6;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
  }

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  vec3 sCurve(vec3 c, float s) {
    return clamp(c - s * sin(6.2831853 * c) * 0.5, 0.0, 1.0);
  }

  vec3 splitTone(vec3 c, vec3 sh, vec3 mid, vec3 hi, float strength, float sc) {
    vec3 b = sc != 0.0 ? sCurve(c, sc) : c;
    vec3 wSh = clamp(1.0 - 2.0 * c, 0.0, 1.0);
    vec3 wHi = clamp(2.0 * c - 1.0, 0.0, 1.0);
    vec3 wMid = 1.0 - abs(2.0 * c - 1.0);
    vec3 tint = wSh * sh + wMid * mid + wHi * hi;
    return clamp(mix(b, tint, strength), 0.0, 1.0);
  }

  vec3 inferno(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.02, 0.01, 0.09);
    vec3 c1 = vec3(0.28, 0.05, 0.44);
    vec3 c2 = vec3(0.73, 0.19, 0.31);
    vec3 c3 = vec3(0.98, 0.55, 0.06);
    vec3 c4 = vec3(0.99, 0.99, 0.64);
    if (t < 0.25) return mix(c0, c1, t / 0.25);
    if (t < 0.50) return mix(c1, c2, (t - 0.25) / 0.25);
    if (t < 0.75) return mix(c2, c3, (t - 0.50) / 0.25);
    return mix(c3, c4, (t - 0.75) / 0.25);
  }

  vec2 applyGeometry(vec2 uv) {
    vec2 p = uv;
    if (uCurvature > 0.001) {
      vec2 dc = p * 2.0 - 1.0;
      float d2 = dot(dc, dc);
      dc *= 1.0 + uCurvature * 0.22 * d2;
      p = dc * 0.5 + 0.5;
    }
    if (uFlipH == 1) p.x = 1.0 - p.x;
    if (uFlipV == 1) p.y = 1.0 - p.y;
    if (uRotate == 1) p = vec2(1.0 - p.y, p.x);
    else if (uRotate == 2) p = vec2(1.0 - p.x, 1.0 - p.y);
    else if (uRotate == 3) p = vec2(p.y, 1.0 - p.x);
    if (uZoom > 1.005) {
      p = (p - 0.5) / uZoom + 0.5;
    }
    return p;
  }

  vec3 sampleRaw(vec2 uv) {
    vec2 s = clamp(uv, 0.0, 1.0);
    // DirectShow RGB32 (BGRA) bottom-up buffer maps directly to WebGL v=0..1;
    // top-down buffers (demo scene) flip Y.
    if (uBottomUp == 0) s.y = 1.0 - s.y;
    return texture(uTex, s).bgr;
  }

  vec3 boostSat(vec3 c, float factor) {
    float g = luma(c);
    return clamp(mix(vec3(g), c, factor), 0.0, 1.0);
  }

  float edgeMag(vec2 uv, vec2 px) {
    float tl = luma(sampleRaw(uv + px * vec2(-1.0,  1.0)));
    float tc = luma(sampleRaw(uv + px * vec2( 0.0,  1.0)));
    float tr = luma(sampleRaw(uv + px * vec2( 1.0,  1.0)));
    float ml = luma(sampleRaw(uv + px * vec2(-1.0,  0.0)));
    float mr = luma(sampleRaw(uv + px * vec2( 1.0,  0.0)));
    float bl = luma(sampleRaw(uv + px * vec2(-1.0, -1.0)));
    float bc = luma(sampleRaw(uv + px * vec2( 0.0, -1.0)));
    float br = luma(sampleRaw(uv + px * vec2( 1.0, -1.0)));
    float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
    float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
    return length(vec2(gx, gy));
  }

  vec3 sampleFXBlur(vec2 uv, vec2 px, float radius) {
    vec2 o = px * radius;
    vec3 sum = sampleRaw(uv) * 0.24;
    sum += sampleRaw(uv + vec2( o.x,  0.0)) * 0.12;
    sum += sampleRaw(uv + vec2(-o.x,  0.0)) * 0.12;
    sum += sampleRaw(uv + vec2( 0.0,  o.y)) * 0.12;
    sum += sampleRaw(uv + vec2( 0.0, -o.y)) * 0.12;
    sum += sampleRaw(uv + vec2( o.x,  o.y)) * 0.07;
    sum += sampleRaw(uv + vec2(-o.x,  o.y)) * 0.07;
    sum += sampleRaw(uv + vec2( o.x, -o.y)) * 0.07;
    sum += sampleRaw(uv + vec2(-o.x, -o.y)) * 0.07;
    return sum;
  }

  vec3 applyGradientFilter(vec3 col, vec2 uv, vec3 colA, vec3 colB) {
    float g = clamp(luma(col), 0.0, 1.0);
    // Gentle S-curve to preserve 3D facial depth & contours
    float l = clamp(g - 0.20 * sin(6.2831853 * g) * 0.5, 0.0, 1.0);
    l = clamp((l - 0.03) * 1.06, 0.0, 1.0);

    vec3 deepShadow = colB * 0.14;
    vec3 highlight = mix(colA, vec3(1.0), 0.12);

    // Sculpted gradient map: deep shadow anchor -> vibrant mix(colB, colA) -> luminous highlight
    vec3 mapped;
    if (l < 0.28) {
      mapped = mix(deepShadow, colB, l / 0.28);
    } else if (l < 0.78) {
      mapped = mix(colB, colA, (l - 0.28) / 0.50);
    } else {
      mapped = mix(colA, highlight, (l - 0.78) / 0.22);
    }

    // Subtle diagonal spatial gradient wash for dual-gel lighting
    float diag = clamp(uv.x * 0.6 + (1.0 - uv.y) * 0.4, 0.0, 1.0);
    vec3 wash = mix(colB, colA, diag);
    float washW = 0.22 * smoothstep(0.06, 0.35, l) * (1.0 - 0.35 * smoothstep(0.75, 1.0, l));
    vec3 graded = mix(mapped, wash, washW);

    // Gentle highlight lift preserving fine skin/contour modeling
    float spec = smoothstep(0.62, 1.0, l);
    graded = mix(graded, highlight, spec * 0.18);

    return clamp(graded, 0.0, 1.0);
  }

  vec3 applyPreset(vec3 col, vec2 uv, vec2 px) {
    if (uPreset == 0) return col;
    float g = luma(col);

    if (uPreset == 1) { // Teal & Orange
      return boostSat(splitTone(col, vec3(0.03, 0.36, 0.44), vec3(0.48, 0.51, 0.50), vec3(1.0, 0.62, 0.30), 0.38, 0.22), 1.18);
    }
    if (uPreset == 2) { // Warm Cinema
      return boostSat(splitTone(col, vec3(0.18, 0.09, 0.05), vec3(0.58, 0.46, 0.36), vec3(1.0, 0.85, 0.64), 0.36, 0.18), 1.06);
    }
    if (uPreset == 3) { // Cold Nordic
      return boostSat(splitTone(col, vec3(0.05, 0.14, 0.24), vec3(0.40, 0.52, 0.60), vec3(0.78, 0.90, 1.0), 0.38, 0.20), 0.78);
    }
    if (uPreset == 4) { // Matrix
      return mix(vec3(0.01, 0.08, 0.02), vec3(0.55, 1.0, 0.64), pow(max(g, 0.0), 0.88));
    }
    if (uPreset == 5) { // Golden Dune
      return boostSat(splitTone(col, vec3(0.24, 0.14, 0.05), vec3(0.68, 0.50, 0.26), vec3(1.0, 0.88, 0.62), 0.42, 0.16), 1.10);
    }
    if (uPreset == 6) { // Kodak Portra
      return boostSat(splitTone(col, vec3(0.18, 0.15, 0.16), vec3(0.58, 0.52, 0.47), vec3(0.99, 0.91, 0.81), 0.28, 0.06), 0.94);
    }
    if (uPreset == 7) { // Fuji Velvia
      return boostSat(splitTone(col, vec3(0.04, 0.12, 0.10), vec3(0.48, 0.53, 0.49), vec3(1.0, 0.92, 0.82), 0.24, 0.26), 1.38);
    }
    if (uPreset == 8) { // Polaroid 80s
      vec3 c = splitTone(col, vec3(0.22, 0.18, 0.30), vec3(0.56, 0.52, 0.44), vec3(0.96, 0.92, 0.78), 0.34, -0.05);
      float d = length(uv - 0.5);
      return c * clamp(1.0 - 0.45 * d * d, 0.4, 1.0);
    }
    if (uPreset == 9) { // Sepia
      return clamp(vec3(
        dot(col, vec3(0.393, 0.769, 0.189)),
        dot(col, vec3(0.349, 0.686, 0.168)),
        dot(col, vec3(0.272, 0.534, 0.131))
      ), 0.0, 1.0);
    }
    if (uPreset == 10) { // VHS Tape
      float wobble = sin(uv.y * 90.0 + uTime * 9.0) * 0.0018;
      float band = smoothstep(0.97, 1.0, sin(uv.y * 4.0 - uTime * 1.4));
      vec2 vuv = uv + vec2(wobble + band * 0.015, 0.0);
      vec3 v = vec3(
        sampleRaw(vuv + vec2(px.x * 3.5, 0.0)).r,
        sampleRaw(vuv).g,
        sampleRaw(vuv - vec2(px.x * 3.5, 0.0)).b
      );
      v = v * 0.90 + 0.06;
      v *= 0.88 + 0.12 * sin(uv.y * uTexSize.y * 3.14159);
      v += (hash21(uv * uTexSize + uTime * 60.0) - 0.5) * 0.09;
      return clamp(v, 0.0, 1.0);
    }
    if (uPreset == 11) { // Game Boy DMG
      vec2 gUv = floor(uv * vec2(160.0, 120.0)) / vec2(160.0, 120.0);
      float lg = luma(sampleRaw(gUv));
      int lv = int(clamp(floor(lg * 4.0), 0.0, 3.0));
      if (lv == 0) return vec3(0.059, 0.220, 0.059);
      if (lv == 1) return vec3(0.188, 0.384, 0.188);
      if (lv == 2) return vec3(0.545, 0.675, 0.059);
      return vec3(0.608, 0.737, 0.059);
    }
    if (uPreset == 12) { // Cyberpunk
      return boostSat(splitTone(col, vec3(0.08, 0.02, 0.24), vec3(0.04, 0.72, 0.85), vec3(1.0, 0.18, 0.62), 0.40, 0.28), 1.42);
    }
    if (uPreset == 13) { // Vaporwave
      vec3 vw = splitTone(col, vec3(0.22, 0.08, 0.42), vec3(0.90, 0.44, 0.78), vec3(0.16, 0.92, 1.0), 0.42, 0.05);
      return vw + max(vec3(0.0), vw - 0.65) * 0.35;
    }
    if (uPreset == 14) { // Infrared Aerochrome
      vec3 ir = vec3(col.g * 0.85 + col.r * 0.45, col.b * 0.70 + col.r * 0.20, col.b * 0.85 + col.g * 0.15);
      return boostSat(clamp(ir, 0.0, 1.0), 1.28);
    }
    if (uPreset == 15) { // Night Vision
      vec3 nv = mix(vec3(0.01, 0.07, 0.01), vec3(0.76, 1.0, 0.50), pow(max(g, 0.0), 0.78));
      nv *= 0.88 + 0.12 * sin(uv.y * uTexSize.y * 2.5);
      nv += (hash21(uv * uTexSize + uTime * 47.0) - 0.5) * 0.11;
      float d = length(uv - 0.5);
      nv *= clamp(1.0 - 0.95 * d * d, 0.15, 1.0);
      return clamp(nv, 0.0, 1.0);
    }
    if (uPreset == 16) { // Thermal
      return inferno(g);
    }
    if (uPreset == 17) { // Duotone
      return mix(uDuotoneDark, uDuotoneLight, g);
    }
    if (uPreset == 18) { // Glitch RGB
      float slice = floor(uv.y * 24.0);
      float trig = step(0.86, hash21(vec2(slice, floor(uTime * 8.0))));
      float shift = (hash21(vec2(slice, floor(uTime * 12.0) + 7.1)) - 0.5) * 0.08 * trig;
      vec2 guv = uv + vec2(shift, 0.0);
      float sep = 0.004 + trig * 0.014;
      vec3 gc = vec3(
        sampleRaw(guv + vec2(sep, 0.0)).r,
        sampleRaw(guv).g,
        sampleRaw(guv - vec2(sep, 0.0)).b
      );
      return clamp(gc, 0.0, 1.0);
    }
    if (uPreset == 19) { // Noir B&W
      vec3 bw = sCurve(vec3(g), 0.45);
      float d = length(uv - 0.5);
      return bw * clamp(1.0 - 0.85 * d * d, 0.2, 1.0);
    }
    if (uPreset == 20) { // Silver B&W
      return 0.04 + sCurve(vec3(g), 0.14) * 0.92;
    }
    if (uPreset == 21) { // Cyanotype
      return mix(vec3(0.03, 0.10, 0.24), vec3(0.85, 0.93, 1.0), pow(max(g, 0.0), 0.94));
    }
    if (uPreset == 22) { // Cartoon / Comic
      float e = edgeMag(uv, px * 1.2);
      float ink = smoothstep(0.28, 0.45, e);
      vec3 q = floor(col * 5.0 + 0.5) / 5.0;
      return mix(boostSat(q, 1.25), vec3(0.05, 0.05, 0.08), ink);
    }
    if (uPreset == 23) { // Pencil Sketch
      float e = edgeMag(uv, px * 1.1);
      float stroke = clamp(1.0 - e * 2.1, 0.0, 1.0);
      float paper = 0.94 + (hash21(uv * uTexSize * 0.5) - 0.5) * 0.06;
      return vec3(mix(0.12, paper, stroke));
    }
    if (uPreset == 24) { // Pixel Art
      vec2 pUv = (floor(uv * vec2(80.0, 60.0)) + 0.5) / vec2(80.0, 60.0);
      vec3 pc = sampleRaw(pUv);
      return floor(pc * 5.0 + 0.5) / 5.0;
    }
    if (uPreset == 25) { // Kaleidoscope
      vec2 d = uv - 0.5;
      float r = length(d);
      float a = atan(d.y, d.x);
      float seg = 6.2831853 / 6.0;
      a = mod(a, seg);
      a = abs(a - seg * 0.5);
      vec2 kuv = 0.5 + vec2(cos(a), sin(a)) * r;
      return sampleRaw(kuv);
    }
    if (uPreset == 26) { // Negative
      return 1.0 - col;
    }
    if (uPreset == 28) { // Мог (MOG) — high-clarity sculpted titanium monochrome edit
      vec3 fine = sampleFXBlur(uv, px, 1.3);
      vec3 mid = sampleFXBlur(uv, px, 3.8);
      vec3 sculpted = clamp(col + (col - fine) * 0.72 + (fine - mid) * 0.45, 0.0, 1.0);
      float m = clamp(dot(sculpted, vec3(0.28, 0.54, 0.18)), 0.0, 1.0);
      // Deep obsidian black crush + luminous metallic silver highlights
      m = clamp((m - 0.07) * 1.16, 0.0, 1.0);
      m = sCurve(vec3(m), 0.52).r;
      m = pow(max(m, 0.0), 1.08);
      vec3 mono = mix(vec3(0.015, 0.018, 0.025), vec3(0.95, 0.98, 1.04), m);
      float d = length((uv - 0.5) * vec2(1.08, 1.0));
      mono *= clamp(1.0 - 0.88 * d * d, 0.18, 1.0);
      float grit = (hash21(uv * uTexSize + fract(uTime * 11.3) * 100.0) - 0.5) * 0.025;
      return clamp(mono + grit, 0.0, 1.0);
    }
    if (uPreset == 29) { // Дисциплина — gritty bleach-bypass stoic bronze & obsidian edit
      vec3 b = sampleFXBlur(uv, px, 2.2);
      vec3 raw = clamp(col + (col - b) * 0.65, 0.0, 1.0);
      float dL = luma(raw);
      // Bleach-bypass heavy desaturation + crushed blacks
      vec3 base = mix(vec3(dL), raw, 0.32);
      base = clamp((base - 0.06) * 1.15, 0.0, 1.0);
      vec3 graded = splitTone(
        base,
        vec3(0.03, 0.05, 0.08),
        vec3(0.30, 0.32, 0.34),
        vec3(0.92, 0.80, 0.62),
        0.58,
        0.44
      );
      float vd = length((uv - 0.5) * vec2(1.12, 1.0));
      graded *= clamp(1.0 - 0.95 * vd * vd, 0.16, 1.0);
      float grain = (hash21(uv * uTexSize + fract(uTime * 15.7) * 100.0) - 0.5) * 0.045;
      return clamp(graded + grain, 0.0, 1.0);
    }
    if (uPreset == 30) { // Ультра-маджента
      return applyGradientFilter(col, uv, vec3(1.000, 0.173, 0.875), vec3(0.000, 0.078, 1.000));
    }
    if (uPreset == 31) { // Кибер-роза
      return applyGradientFilter(col, uv, vec3(0.000, 0.882, 0.992), vec3(0.988, 0.000, 0.478));
    }
    if (uPreset == 32) { // Изумруд-кобальт
      return applyGradientFilter(col, uv, vec3(0.000, 1.000, 0.357), vec3(0.000, 0.078, 1.000));
    }
    if (uPreset == 33) { // Электро-аква
      return applyGradientFilter(col, uv, vec3(0.000, 0.898, 1.000), vec3(0.071, 0.000, 1.000));
    }
    if (uPreset == 34) { // Солнечный пламень
      return applyGradientFilter(col, uv, vec3(1.000, 0.898, 0.231), vec3(1.000, 0.145, 0.145));
    }
    if (uPreset == 35) { // Персик-неон
      return applyGradientFilter(col, uv, vec3(1.000, 0.820, 0.580), vec3(1.000, 0.000, 0.357));
    }
    if (uPreset == 36) { // Лайм-циан
      return applyGradientFilter(col, uv, vec3(1.000, 0.898, 0.231), vec3(0.000, 1.000, 1.000));
    }
    if (uPreset == 37) { // Синт-фиолет
      return applyGradientFilter(col, uv, vec3(1.000, 0.039, 0.424), vec3(0.176, 0.153, 1.000));
    }
    return col;
  }

  vec2 rgb2cbcr(vec3 c) {
    float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
    float cr =  0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
    return vec2(cb, cr);
  }

  float sampleRawMask(vec2 uv) {
    vec2 muv = clamp(vec2(uv.x, 1.0 - uv.y), 0.0, 1.0);
    return texture(uMaskTex, muv).r;
  }

  float computePersonMask(vec2 uv, vec2 px) {
    if (uBgCutout == 0) {
      if (uHasMask == 0) return 1.0;
      vec2 mp = px * 2.2;
      float m = sampleRawMask(uv) * 0.40
              + sampleRawMask(uv + vec2(mp.x, 0.0)) * 0.15
              + sampleRawMask(uv - vec2(mp.x, 0.0)) * 0.15
              + sampleRawMask(uv + vec2(0.0, mp.y)) * 0.15
              + sampleRawMask(uv - vec2(0.0, mp.y)) * 0.15;
      float lo = clamp(uBgThreshold - uBgSoftness * 0.6, 0.02, 0.94);
      float hi = clamp(uBgThreshold + uBgSoftness * 0.6 + 0.02, lo + 0.02, 0.99);
      return smoothstep(lo, hi, m);
    }
    if (uBgCutout == 1) {
      if (uHasRefBg == 0) return 1.0;
      vec3 cur = sampleRaw(uv);
      vec3 ref = texture(uRefBgTex, clamp(uv, 0.0, 1.0)).rgb;
      float dCol = length(rgb2cbcr(cur) - rgb2cbcr(ref)) * 2.4;
      float dLum = abs(luma(cur) - luma(ref)) * 0.85;
      float dist = max(dCol, dLum);
      float lo = mix(0.05, 0.48, uBgThreshold);
      float hi = lo + mix(0.03, 0.35, uBgSoftness);
      return smoothstep(lo, hi, dist);
    }
    // Chroma key (uBgCutout == 2)
    vec3 cur = sampleRaw(uv);
    float dist = length(rgb2cbcr(cur) - rgb2cbcr(uChromaColor));
    float lo = mix(0.04, 0.42, uBgThreshold);
    float hi = lo + mix(0.02, 0.30, uBgSoftness);
    return smoothstep(lo, hi, dist);
  }

  vec3 sampleBgPhoto(vec2 screenUv, vec2 px) {
    if (uBgMode == 1) {
      float rad = mix(4.0, 15.0, max(uBgBlur, 0.35));
      vec2 o1 = px * rad;
      vec2 o2 = px * (rad * 0.55);
      vec3 s = sampleRaw(screenUv) * 0.16;
      s += sampleRaw(screenUv + vec2( o1.x,  0.0)) * 0.08;
      s += sampleRaw(screenUv + vec2(-o1.x,  0.0)) * 0.08;
      s += sampleRaw(screenUv + vec2( 0.0,  o1.y)) * 0.08;
      s += sampleRaw(screenUv + vec2( 0.0, -o1.y)) * 0.08;
      s += sampleRaw(screenUv + vec2( o1.x,  o1.y) * 0.72) * 0.07;
      s += sampleRaw(screenUv + vec2(-o1.x,  o1.y) * 0.72) * 0.07;
      s += sampleRaw(screenUv + vec2( o1.x, -o1.y) * 0.72) * 0.07;
      s += sampleRaw(screenUv + vec2(-o1.x, -o1.y) * 0.72) * 0.07;
      s += sampleRaw(screenUv + vec2( o2.x,  o2.y)) * 0.06;
      s += sampleRaw(screenUv + vec2(-o2.x,  o2.y)) * 0.06;
      s += sampleRaw(screenUv + vec2( o2.x, -o2.y)) * 0.06;
      s += sampleRaw(screenUv + vec2(-o2.x, -o2.y)) * 0.06;
      return s;
    }
    if (uHasBgImg == 0) return sampleRaw(screenUv);

    float outAspect = uOutSize.x / max(uOutSize.y, 1.0);
    float imgAspect = uBgImgSize.x / max(uBgImgSize.y, 1.0);
    vec2 buv = screenUv;
    if (uBgFlipH == 1) buv.x = 1.0 - buv.x;
    vec2 centered = buv - 0.5;
    if (uBgFit == 0) {
      // Cover
      if (imgAspect > outAspect) {
        centered.x *= outAspect / imgAspect;
      } else {
        centered.y *= imgAspect / outAspect;
      }
    } else {
      // Contain
      if (imgAspect > outAspect) {
        centered.y *= outAspect / imgAspect;
      } else {
        centered.x *= imgAspect / outAspect;
      }
    }
    vec2 fuv = centered + 0.5;
    if (uBgFit == 1 && (fuv.x < 0.0 || fuv.x > 1.0 || fuv.y < 0.0 || fuv.y > 1.0)) {
      return vec3(0.05, 0.07, 0.09);
    }
    fuv = clamp(fuv, 0.0, 1.0);
    vec2 tUv = vec2(fuv.x, 1.0 - fuv.y);
    if (uBgBlur <= 0.01) {
      return texture(uBgTex, tUv).rgb;
    }
    vec2 bo = (1.0 / max(uBgImgSize, vec2(1.0))) * (uBgBlur * 11.0);
    vec3 acc = texture(uBgTex, tUv).rgb * 0.24;
    acc += texture(uBgTex, clamp(tUv + vec2( bo.x,  0.0), 0.0, 1.0)).rgb * 0.12;
    acc += texture(uBgTex, clamp(tUv + vec2(-bo.x,  0.0), 0.0, 1.0)).rgb * 0.12;
    acc += texture(uBgTex, clamp(tUv + vec2( 0.0,  bo.y), 0.0, 1.0)).rgb * 0.12;
    acc += texture(uBgTex, clamp(tUv + vec2( 0.0, -bo.y), 0.0, 1.0)).rgb * 0.12;
    acc += texture(uBgTex, clamp(tUv + vec2( bo.x,  bo.y), 0.0, 1.0)).rgb * 0.07;
    acc += texture(uBgTex, clamp(tUv + vec2(-bo.x,  bo.y), 0.0, 1.0)).rgb * 0.07;
    acc += texture(uBgTex, clamp(tUv + vec2( bo.x, -bo.y), 0.0, 1.0)).rgb * 0.07;
    acc += texture(uBgTex, clamp(tUv + vec2(-bo.x, -bo.y), 0.0, 1.0)).rgb * 0.07;
    return acc;
  }

  vec3 sandevistanColor(int idx) {
    if (idx == 0) return vec3(0.42, 0.15, 1.00); // Violet
    if (idx == 1) return vec3(0.00, 0.90, 1.00); // Electric Cyan
    if (idx == 2) return vec3(0.00, 1.00, 0.58); // Teal-Green
    if (idx == 3) return vec3(0.72, 1.00, 0.00); // Acid Lime
    if (idx == 4) return vec3(1.00, 0.88, 0.05); // Solar Yellow
    if (idx == 5) return vec3(1.00, 0.36, 0.05); // Blaze Orange
    return vec3(1.00, 0.08, 0.55);               // Hot Magenta
  }

  vec4 computeSandevistanTrails(vec2 uv, vec2 px, vec3 orig, float personMask) {
    if (uHistCount <= 1) return vec4(0.0);
    int maxAgo = uHistCount - 1;
    float maxLagF = mix(4.0, float(min(15, maxAgo)), clamp(uSandeTrail, 0.1, 1.0));
    vec3 acc = vec3(0.0);
    float totalW = 0.0;

    for (int k = 0; k < 7; ++k) {
      float frac = float(7 - k) / 7.0; // oldest (k=0) -> newest (k=6)
      int ago = int(clamp(floor(frac * maxLagF + 0.5), 1.0, float(maxAgo)));
      int layer = uHistHead - ago;
      if (layer < 0) layer += 16;
      vec4 h = texture(uHistTex, vec3(uv, float(layer)));

      float cloneW = 0.0;
      float edgeW = 0.0;
      if (uHasMask == 1) {
        float hm = h.a;
        // Edge detection on past silhouette for glowing Edgerunners outline
        float hx = texture(uHistTex, vec3(clamp(uv + vec2(px.x * 3.0, 0.0), 0.0, 1.0), float(layer))).a;
        float hy = texture(uHistTex, vec3(clamp(uv + vec2(0.0, px.y * 3.0), 0.0, 1.0), float(layer))).a;
        float outline = clamp(abs(hm - hx) + abs(hm - hy), 0.0, 1.0) * 2.4;
        cloneW = smoothstep(0.28, 0.72, hm) * (1.0 - personMask * 0.88);
        edgeW = outline * (1.0 - personMask * 0.75);
      } else {
        // Motion-difference fallback when AI mask is still warming up
        float diff = length(h.rgb - orig);
        float d2 = length(texture(uHistTex, vec3(clamp(uv + px * 2.5, 0.0, 1.0), float(layer))).rgb - orig);
        cloneW = smoothstep(0.09, 0.34, max(diff, d2 * 0.8));
        edgeW = smoothstep(0.18, 0.45, abs(diff - d2)) * 1.1;
      }

      float fade = mix(0.32, 0.95, float(k) / 6.0);
      float strength = clamp(cloneW * 0.65 + edgeW * 0.85, 0.0, 1.35) * fade;
      vec3 tint = sandevistanColor(k);
      // Mix ghostly original luminance with strong neon Edgerunners tint
      float hl = luma(h.rgb);
      vec3 cloneCol = tint * (0.48 + hl * 0.95) + tint * edgeW * 0.9;
      acc += cloneCol * strength;
      totalW += strength;
    }

    float glowMul = mix(0.25, 1.45, uSandeGlow);
    acc *= glowMul;
    float alpha = clamp(totalW * 0.42 * glowMul, 0.0, 0.92);
    return vec4(acc, alpha);
  }

  void main() {
    vec2 uv = applyGeometry(vUv);

    // Out-of-bounds mask when CRT curvature is active
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      fragColor = vec4(0.02, 0.02, 0.03, 1.0);
      return;
    }

    vec2 px = 1.0 / max(uTexSize, vec2(1.0));
    vec3 orig = sampleRaw(uv);

    // Split screen original side
    if (uSplitEnabled == 1 && vUv.x < uSplitPos) {
      fragColor = vec4(orig, 1.0);
      return;
    }

    vec2 workUv = uv;
    if (uPixelate >= 2.0) {
      vec2 cells = max(vec2(8.0), uTexSize / uPixelate);
      workUv = (floor(uv * cells) + 0.5) / cells;
    }

    vec3 col = sampleRaw(workUv);
    float personMask = 1.0;
    bool needMask = (uBgMode > 0) || (uPreset == 27);
    if (needMask) {
      personMask = computePersonMask(workUv, px);
    }

    vec3 bgPhoto = vec3(0.0);
    if (uBgMode > 0) {
      vec2 bgUv = (uBgMode == 1) ? workUv : vUv;
      bgPhoto = sampleBgPhoto(bgUv, px);
      // Gentle green/blue spill suppression for chroma key mode
      if (uBgCutout == 2 && personMask > 0.05 && personMask < 0.95) {
        float avg = (col.r + col.b) * 0.5;
        if (uChromaColor.g > uChromaColor.r && uChromaColor.g > uChromaColor.b && col.g > avg) {
          col.g = mix(col.g, avg, (1.0 - personMask) * 0.85);
        }
      }
      if (uBgApplyFilter == 1) {
        col = mix(bgPhoto, col, personMask);
      }
    }

    // Chromatic aberration
    if (uChroma > 0.001) {
      float shift = px.x * uChroma * 11.0;
      col.r = sampleRaw(workUv + vec2(shift, 0.0)).r;
      col.b = sampleRaw(workUv - vec2(shift, 0.0)).b;
    }

    // Soft blur
    if (uBlur > 0.001) {
      col = mix(col, sampleFXBlur(workUv, px, uBlur * 6.5), min(1.0, uBlur * 1.15));
    }

    // RTX Neural Enhance: edge-preserving low-light denoise (fast 5-tap bilateral)
    if (uNeuralDenoise > 0.001) {
      vec3 acc = col * 1.2;
      float wsum = 1.2;
      float sigma = 0.06 + uNeuralDenoise * 0.14;
      vec2 offs[4] = vec2[4](vec2(px.x, 0.0), vec2(-px.x, 0.0), vec2(0.0, px.y), vec2(0.0, -px.y));
      for (int i = 0; i < 4; ++i) {
        vec3 s = sampleRaw(workUv + offs[i]);
        float diff = length(s - col);
        float w = exp(-(diff * diff) / max(2.0 * sigma * sigma, 1e-4));
        acc += s * w;
        wsum += w;
      }
      col = mix(col, acc / wsum, uNeuralDenoise * 0.9);
    }

    // RTX Neural Enhance: local tone mapping & structure/detail reconstruction
    if (uNeuralTone > 0.001) {
      vec3 localAvg = sampleFXBlur(workUv, px, 5.5);
      float lc = luma(col);
      float la = luma(localAvg);
      float lift = (0.5 - la) * 0.28 * uNeuralTone;
      vec3 boosted = clamp(col + lift * (1.0 - lc * 0.55), 0.0, 1.0);
      col = mix(col, boosted + (col - localAvg) * 0.35 * uNeuralTone, uNeuralTone * 0.85);
    }
    if (uNeuralStructure > 0.001) {
      vec3 fineBlur = sampleFXBlur(workUv, px, 1.1);
      vec3 midBlur = sampleFXBlur(workUv, px, 3.0);
      vec3 detail = (col - fineBlur) * 1.45 + (fineBlur - midBlur) * 0.65;
      col = clamp(col + detail * (uNeuralStructure * 1.15), 0.0, 1.0);
    }

    // Sharpen (unsharp mask)
    if (uSharpen > 0.001) {
      vec3 b = sampleFXBlur(workUv, px, 1.25);
      col = clamp(col + (col - b) * (uSharpen * 2.4), 0.0, 1.0);
    }

    // Preset
    if (uPreset == 27) {
      // Sandevistan cyberpunk time-dilation grade
      col = boostSat(splitTone(col, vec3(0.02, 0.14, 0.18), vec3(0.32, 0.52, 0.50), vec3(0.84, 1.0, 0.72), 0.34, 0.22), 1.15);
    } else {
      col = applyPreset(col, workUv, px);
    }

    // Exposure & Brightness
    if (abs(uExposure) > 0.001) col *= exp2(uExposure);
    col += uBrightness * 0.45;

    // Contrast
    if (abs(uContrast) > 0.001) {
      float cf = (1.0 + uContrast * 0.95) / max(1.0 - uContrast * 0.55, 0.2);
      col = (col - 0.5) * cf + 0.5;
    }

    // Shadows & Highlights
    if (abs(uShadows) > 0.001) {
      vec3 wSh = pow(clamp(1.0 - col, 0.0, 1.0), vec3(2.0));
      col += uShadows * 0.30 * wSh;
    }
    if (abs(uHighlights) > 0.001) {
      vec3 wHi = pow(clamp(col, 0.0, 1.0), vec3(2.0));
      col += uHighlights * 0.30 * wHi;
    }

    col = clamp(col, 0.0, 1.0);

    // Gamma
    if (abs(uGamma - 1.0) > 0.005) {
      col = pow(max(col, vec3(0.0)), vec3(1.0 / max(uGamma, 0.2)));
    }

    // Temperature & Tint & RGB Gain
    col.r = (col.r + uTemperature * 0.22 + uTint * 0.09) * uRgbGain.r;
    col.g = (col.g - uTint * 0.16) * uRgbGain.g;
    col.b = (col.b - uTemperature * 0.22 + uTint * 0.09) * uRgbGain.b;
    col = clamp(col, 0.0, 1.0);

    // HSV adjustments (Hue, Saturation, Vibrance, Selective Color)
    if (abs(uHueShift) > 0.001 || abs(uSaturation) > 0.001 || abs(uVibrance) > 0.001 || uSelectiveEnabled == 1) {
      vec3 hsv = rgb2hsv(col);
      hsv.x = fract(hsv.x + uHueShift);
      if (abs(uSaturation) > 0.001) {
        hsv.y *= max(0.0, 1.0 + uSaturation);
      }
      if (abs(uVibrance) > 0.001) {
        hsv.y += uVibrance * (1.0 - hsv.y) * hsv.y * 1.6;
      }
      if (uSelectiveEnabled == 1) {
        float diff = abs(hsv.x - uSelectiveHue);
        float dist = min(diff, 1.0 - diff);
        float w = 1.0 - smoothstep(uSelectiveTol * 0.55, uSelectiveTol * 1.15, dist);
        hsv.y *= w;
      }
      hsv.y = clamp(hsv.y, 0.0, 1.0);
      col = hsv2rgb(hsv);
    }

    // Bloom / Glow
    if (uBloom > 0.001) {
      vec3 g1 = sampleFXBlur(workUv, px, 4.0);
      vec3 g2 = sampleFXBlur(workUv, px, 8.5);
      vec3 glow = max(vec3(0.0), (g1 + g2) * 0.5 - 0.52) * 2.1;
      col = clamp(col + glow * uBloom * 0.95, 0.0, 1.0);
    }

    // Posterize
    if (uPosterize >= 2.0) {
      col = floor(col * (uPosterize - 1.0) + 0.5) / (uPosterize - 1.0);
    }

    // Invert
    if (uInvert == 1) col = 1.0 - col;

    // Film grain
    if (uGrain > 0.001) {
      float n = hash21(vUv * uTexSize + fract(uTime * 17.3) * 100.0) - 0.5;
      col += n * uGrain * 0.28;
    }

    // CRT Scanlines
    if (uScanlines > 0.001) {
      float sl = sin(uv.y * uTexSize.y * 3.14159265);
      col *= 1.0 - uScanlines * 0.38 * (0.5 - 0.5 * sl);
    }

    // Vignette
    if (uVignette > 0.001) {
      vec2 dc = vUv - 0.5;
      float dist = length(dc * vec2(1.12, 1.0));
      col *= clamp(1.0 - uVignette * 1.35 * dist * dist, 0.08, 1.0);
    }

    // Sandevistan rainbow afterimages, neon rim & radial pulse
    vec4 sandeTrail = vec4(0.0);
    if (uPreset == 27) {
      sandeTrail = computeSandevistanTrails(workUv, px, orig, personMask);
      if (uSandePulse > 0.01) {
        vec2 dc = vUv - 0.5;
        float r = length(dc);
        float ang = atan(dc.y, dc.x);
        float pulse = 0.65 + 0.35 * sin(uTime * 5.2);
        float speedLine = pow(max(0.0, sin(ang * 28.0 + uTime * 9.0)), 6.0) * smoothstep(0.28, 0.68, r);
        col += vec3(0.0, 0.92, 0.85) * speedLine * (uSandePulse * 0.42 * pulse);
        // Subtle radial chromatic edge pulse
        float edgePulse = smoothstep(0.36, 0.78, r) * uSandePulse * pulse;
        col.r = mix(col.r, sampleRaw(workUv + dc * 0.012 * edgePulse).r, edgePulse * 0.7);
        col.b = mix(col.b, sampleRaw(workUv - dc * 0.012 * edgePulse).b, edgePulse * 0.7);
      }
      if (uHasMask == 1 && uSandeGlow > 0.01) {
        float rim = abs(personMask - computePersonMask(workUv + vec2(px.x * 2.5, 0.0), px))
                  + abs(personMask - computePersonMask(workUv + vec2(0.0, px.y * 2.5), px));
        col += vec3(0.55, 1.0, 0.25) * clamp(rim * 1.4, 0.0, 1.0) * uSandeGlow * 0.65;
      }
      if (uBgMode == 0 || uBgApplyFilter == 1) {
        col = clamp(col + sandeTrail.rgb, 0.0, 1.0);
      }
    }

    // Global intensity mix
    vec3 origComp = (uBgMode > 0 && uBgApplyFilter == 1) ? mix(bgPhoto, orig, personMask) : orig;
    col = clamp(mix(origComp, clamp(col, 0.0, 1.0), uIntensity), 0.0, 1.0);

    // Composite ungraded custom background behind foreground (+ Sandevistan clones)
    if (uBgMode > 0 && uBgApplyFilter == 0) {
      vec3 bgWithClones = bgPhoto;
      if (uPreset == 27) {
        bgWithClones = clamp(bgWithClones + sandeTrail.rgb * uIntensity, 0.0, 1.0);
      }
      col = mix(bgWithClones, col, personMask);
    }

    // Preview-only helpers
    if (uFocusPeaking == 1) {
      float e = edgeMag(uv, px);
      if (e > 0.26) col = mix(col, vec3(0.18, 1.0, 0.32), 0.85);
    }
    if (uZebra == 1) {
      if (luma(col) > 0.96) {
        float stripe = mod(floor((gl_FragCoord.x + gl_FragCoord.y + uTime * 28.0) / 6.0), 2.0);
        col = stripe < 1.0 ? vec3(0.95, 0.22, 0.22) : vec3(0.98, 0.98, 1.0);
      }
    }

    fragColor = vec4(col, 1.0);
  }`;

  const HIST_FRAG_SRC = `#version 300 es
  precision highp float;
  in vec2 vUv;
  out vec4 fragColor;
  uniform sampler2D uTex;
  uniform sampler2D uMaskTex;
  uniform int uBottomUp;
  uniform int uHasMask;
  uniform int uFlipH;
  uniform int uFlipV;
  uniform int uRotate;
  uniform float uZoom;
  void main() {
    vec2 p = vUv;
    if (uFlipH == 1) p.x = 1.0 - p.x;
    if (uFlipV == 1) p.y = 1.0 - p.y;
    if (uRotate == 1) p = vec2(1.0 - p.y, p.x);
    else if (uRotate == 2) p = vec2(1.0 - p.x, 1.0 - p.y);
    else if (uRotate == 3) p = vec2(p.y, 1.0 - p.x);
    if (uZoom > 1.005) p = (p - 0.5) / uZoom + 0.5;
    vec2 s = clamp(p, 0.0, 1.0);
    if (uBottomUp == 0) s.y = 1.0 - s.y;
    vec3 rgb = texture(uTex, s).bgr;
    float m = (uHasMask == 1) ? texture(uMaskTex, clamp(vec2(p.x, 1.0 - p.y), 0.0, 1.0)).r : 0.0;
    fragColor = vec4(rgb, m);
  }`;

  const HIST_W = 320;
  const HIST_H = 240;
  const HIST_LAYERS = 16;

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error("Shader compile error: " + log);
    }
    return sh;
  }

  function hexToVec3(hex) {
    const h = (hex || "#000000").replace("#", "");
    const n = parseInt(h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  class ShaderRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext("webgl2", {
        preserveDrawingBuffer: true,
        antialias: false,
        alpha: false,
      });
      if (!gl) throw new Error("WebGL2 не поддерживается в данном окружении");
      this.gl = gl;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error("Program link error: " + gl.getProgramInfoLog(prog));
      }
      this.prog = prog;
      gl.useProgram(prog);

      // Fullscreen quad
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const locPos = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(locPos);
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);

      // Video texture
      this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      this.texW = 0;
      this.texH = 0;
      this.bottomUp = 1;
      this.hasFrame = false;

      // Uniform locations
      const names = [
        "uTex", "uMaskTex", "uBgTex", "uRefBgTex", "uHistTex",
        "uTexSize", "uOutSize", "uBgImgSize", "uTime", "uBottomUp",
        "uHasMask", "uHasBgImg", "uHasRefBg", "uHistHead", "uHistCount",
        "uBgMode", "uBgCutout", "uBgThreshold", "uBgSoftness", "uBgBlur",
        "uBgFit", "uBgFlipH", "uBgApplyFilter", "uChromaColor",
        "uSandeTrail", "uSandeGlow", "uSandePulse",
        "uFlipH", "uFlipV", "uRotate", "uZoom", "uCurvature",
        "uPreset", "uIntensity", "uDuotoneDark", "uDuotoneLight",
        "uExposure", "uBrightness", "uContrast", "uGamma",
        "uHighlights", "uShadows", "uTemperature", "uTint",
        "uSaturation", "uVibrance", "uHueShift", "uRgbGain",
        "uSelectiveEnabled", "uSelectiveHue", "uSelectiveTol",
        "uSharpen", "uBlur", "uBloom", "uVignette", "uChroma",
        "uGrain", "uScanlines", "uPosterize", "uPixelate", "uInvert",
        "uNeuralTone", "uNeuralStructure", "uNeuralDenoise",
        "uSplitEnabled", "uSplitPos", "uFocusPeaking", "uZebra",
      ];
      this.u = {};
      for (const n of names) {
        this.u[n] = gl.getUniformLocation(prog, n);
      }
      gl.uniform1i(this.u.uTex, 0);
      gl.uniform1i(this.u.uMaskTex, 1);
      gl.uniform1i(this.u.uBgTex, 2);
      gl.uniform1i(this.u.uRefBgTex, 3);
      gl.uniform1i(this.u.uHistTex, 4);

      // AI mask texture (TEXTURE1, R8)
      this.maskTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
      this.maskW = 1;
      this.maskH = 1;
      this.hasMask = false;

      // Custom background photo texture (TEXTURE2)
      this.bgTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([13, 17, 23, 255]));
      this.bgImgW = 1;
      this.bgImgH = 1;
      this.hasBgImg = false;

      // Reference empty-room background texture (TEXTURE3)
      this.refBgTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.refBgTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, HIST_W, HIST_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.hasRefBg = false;
      this.refBgFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.refBgFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.refBgTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // Sandevistan 16-frame ring buffer (TEXTURE4, TEXTURE_2D_ARRAY)
      this.histTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.histTex);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, HIST_W, HIST_H, HIST_LAYERS);
      this.histFbo = gl.createFramebuffer();
      this.histHead = 0;
      this.histCount = 0;
      this._frameDirty = false;

      // Secondary program for history & ref background capture
      const hfs = compileShader(gl, gl.FRAGMENT_SHADER, HIST_FRAG_SRC);
      const hprog = gl.createProgram();
      gl.attachShader(hprog, vs);
      gl.attachShader(hprog, hfs);
      gl.linkProgram(hprog);
      if (!gl.getProgramParameter(hprog, gl.LINK_STATUS)) {
        throw new Error("Hist program link error: " + gl.getProgramInfoLog(hprog));
      }
      this.histProg = hprog;
      this.hu = {
        uTex: gl.getUniformLocation(hprog, "uTex"),
        uMaskTex: gl.getUniformLocation(hprog, "uMaskTex"),
        uBottomUp: gl.getUniformLocation(hprog, "uBottomUp"),
        uHasMask: gl.getUniformLocation(hprog, "uHasMask"),
        uFlipH: gl.getUniformLocation(hprog, "uFlipH"),
        uFlipV: gl.getUniformLocation(hprog, "uFlipV"),
        uRotate: gl.getUniformLocation(hprog, "uRotate"),
        uZoom: gl.getUniformLocation(hprog, "uZoom"),
      };
      gl.useProgram(hprog);
      gl.uniform1i(this.hu.uTex, 0);
      gl.uniform1i(this.hu.uMaskTex, 1);
      gl.useProgram(prog);
    }

    uploadFrame(bytes, width, height, bottomUp) {
      const gl = this.gl;
      this.bottomUp = bottomUp ? 1 : 0;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      if (width !== this.texW || height !== this.texH) {
        this.texW = width;
        this.texH = height;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      }
      this.hasFrame = true;
      this._frameDirty = true;
    }

    uploadMask(u8Data, width, height) {
      if (!u8Data || width < 4 || height < 4) return;
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (width !== this.maskW || height !== this.maskH) {
        this.maskW = width;
        this.maskH = height;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, u8Data);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.UNSIGNED_BYTE, u8Data);
      }
      this.hasMask = true;
    }

    setBackgroundSource(source, width, height) {
      if (!source || width < 1 || height < 1) return;
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      if (this.hasBgImg && width === this.bgImgW && height === this.bgImgH) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      }
      this.bgImgW = width;
      this.bgImgH = height;
      this.hasBgImg = true;
    }

    setBackgroundImage(imgEl) {
      if (!imgEl) return;
      this.setBackgroundSource(imgEl, imgEl.naturalWidth, imgEl.naturalHeight);
    }

    clearBackgroundImage() {
      this.hasBgImg = false;
      this.bgImgW = 1;
      this.bgImgH = 1;
    }

    _blitToHist(fbo, layerIdx, params) {
      const gl = this.gl;
      const rotSteps = ((Math.round((params.rotate || 0) / 90) % 4) + 4) % 4;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      if (layerIdx >= 0) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.histTex, 0, layerIdx);
      }
      gl.viewport(0, 0, HIST_W, HIST_H);
      gl.useProgram(this.histProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.uniform1i(this.hu.uBottomUp, this.bottomUp);
      gl.uniform1i(this.hu.uHasMask, this.hasMask ? 1 : 0);
      gl.uniform1i(this.hu.uFlipH, params.flip_h ? 1 : 0);
      gl.uniform1i(this.hu.uFlipV, params.flip_v ? 1 : 0);
      gl.uniform1i(this.hu.uRotate, rotSteps);
      gl.uniform1f(this.hu.uZoom, Math.max(1.0, Math.min(3.0, params.zoom || 1.0)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    pushHistoryFrame(params) {
      if (!this.hasFrame) return;
      const nextLayer = (this.histHead + 1) % HIST_LAYERS;
      this._blitToHist(this.histFbo, nextLayer, params);
      this.histHead = nextLayer;
      if (this.histCount < HIST_LAYERS) this.histCount++;
    }

    captureRefBackground(params) {
      if (!this.hasFrame) return false;
      this._blitToHist(this.refBgFbo, -1, params || {});
      this.hasRefBg = true;
      return true;
    }

    render(params, opts = {}) {
      if (!this.hasFrame) return;
      const gl = this.gl;
      const u = this.u;
      const rotSteps = ((Math.round((params.rotate || 0) / 90) % 4) + 4) % 4;
      const outW = rotSteps % 2 === 1 ? this.texH : this.texW;
      const outH = rotSteps % 2 === 1 ? this.texW : this.texH;
      if (this.canvas.width !== outW || this.canvas.height !== outH) {
        this.canvas.width = outW;
        this.canvas.height = outH;
      }

      const preset = PRESET_BY_ID[params.preset_id] || PRESETS[0];
      if (this._frameDirty) {
        this._frameDirty = false;
        if (preset.code === 27) {
          this.pushHistoryFrame(params);
        }
      }

      gl.viewport(0, 0, outW, outH);
      gl.useProgram(this.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.refBgTex);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.histTex);

      const dtDark = hexToVec3(params.duotone_dark);
      const dtLight = hexToVec3(params.duotone_light);
      const chromaRgb = hexToVec3(params.bg_chroma_color || "#00b140");

      const cleanExport = !!opts.cleanExport;
      const splitEnabled = !cleanExport && opts.splitEnabled ? 1 : 0;
      const focusEnabled = !cleanExport && params.focus_peaking ? 1 : 0;
      const zebraEnabled = !cleanExport && params.zebra ? 1 : 0;
      const bgModeInt = params.bg_mode === "blur" ? 1 : (params.bg_mode === "image" ? 2 : 0);
      const bgCutInt = params.bg_cutout === "ref" ? 1 : (params.bg_cutout === "chroma" ? 2 : 0);

      gl.uniform2f(u.uTexSize, this.texW, this.texH);
      gl.uniform2f(u.uOutSize, outW, outH);
      gl.uniform2f(u.uBgImgSize, this.bgImgW, this.bgImgH);
      gl.uniform1f(u.uTime, (performance.now() * 0.001) % 1000.0);
      gl.uniform1i(u.uBottomUp, this.bottomUp);
      gl.uniform1i(u.uHasMask, this.hasMask ? 1 : 0);
      gl.uniform1i(u.uHasBgImg, this.hasBgImg ? 1 : 0);
      gl.uniform1i(u.uHasRefBg, this.hasRefBg ? 1 : 0);
      gl.uniform1i(u.uHistHead, this.histHead);
      gl.uniform1i(u.uHistCount, this.histCount);

      gl.uniform1i(u.uBgMode, bgModeInt);
      gl.uniform1i(u.uBgCutout, bgCutInt);
      gl.uniform1f(u.uBgThreshold, (params.bg_threshold ?? 50) / 100.0);
      gl.uniform1f(u.uBgSoftness, Math.max(0.02, (params.bg_softness ?? 30) / 100.0));
      gl.uniform1f(u.uBgBlur, (params.bg_blur || 0) / 100.0);
      gl.uniform1i(u.uBgFit, params.bg_fit === "contain" ? 1 : 0);
      gl.uniform1i(u.uBgFlipH, params.bg_flip_h ? 1 : 0);
      gl.uniform1i(u.uBgApplyFilter, params.bg_apply_filter !== false ? 1 : 0);
      gl.uniform3f(u.uChromaColor, chromaRgb[0], chromaRgb[1], chromaRgb[2]);

      gl.uniform1f(u.uSandeTrail, (params.sande_trail ?? 75) / 100.0);
      gl.uniform1f(u.uSandeGlow, (params.sande_glow ?? 80) / 100.0);
      gl.uniform1f(u.uSandePulse, (params.sande_pulse ?? 45) / 100.0);

      gl.uniform1i(u.uFlipH, params.flip_h ? 1 : 0);
      gl.uniform1i(u.uFlipV, params.flip_v ? 1 : 0);
      gl.uniform1i(u.uRotate, rotSteps);
      gl.uniform1f(u.uZoom, Math.max(1.0, Math.min(3.0, params.zoom || 1.0)));
      gl.uniform1f(u.uCurvature, (params.crt_curvature || 0) / 100.0);

      gl.uniform1i(u.uPreset, preset.code);
      gl.uniform1f(u.uIntensity, Math.max(0.0, Math.min(1.0, params.intensity ?? 1.0)));
      gl.uniform3f(u.uDuotoneDark, dtDark[0], dtDark[1], dtDark[2]);
      gl.uniform3f(u.uDuotoneLight, dtLight[0], dtLight[1], dtLight[2]);

      gl.uniform1f(u.uExposure, params.exposure || 0);
      gl.uniform1f(u.uBrightness, (params.brightness || 0) / 100.0);
      gl.uniform1f(u.uContrast, (params.contrast || 0) / 100.0);
      gl.uniform1f(u.uGamma, params.gamma ?? 1.0);
      gl.uniform1f(u.uHighlights, (params.highlights || 0) / 100.0);
      gl.uniform1f(u.uShadows, (params.shadows || 0) / 100.0);
      gl.uniform1f(u.uTemperature, (params.temperature || 0) / 100.0);
      gl.uniform1f(u.uTint, (params.tint || 0) / 100.0);
      gl.uniform1f(u.uSaturation, (params.saturation || 0) / 100.0);
      gl.uniform1f(u.uVibrance, (params.vibrance || 0) / 100.0);
      gl.uniform1f(u.uHueShift, (params.hue_shift || 0) / 360.0);
      gl.uniform3f(u.uRgbGain, params.red_gain ?? 1.0, params.green_gain ?? 1.0, params.blue_gain ?? 1.0);

      gl.uniform1i(u.uSelectiveEnabled, params.selective_enabled ? 1 : 0);
      gl.uniform1f(u.uSelectiveHue, ((params.selective_hue || 0) % 360) / 360.0);
      gl.uniform1f(u.uSelectiveTol, (params.selective_tolerance || 30) / 360.0);

      gl.uniform1f(u.uSharpen, (params.sharpen || 0) / 100.0);
      gl.uniform1f(u.uBlur, (params.blur || 0) / 100.0);
      gl.uniform1f(u.uBloom, (params.bloom || 0) / 100.0);
      gl.uniform1f(u.uVignette, (params.vignette || 0) / 100.0);
      gl.uniform1f(u.uChroma, (params.chroma || 0) / 100.0);
      gl.uniform1f(u.uGrain, (params.grain || 0) / 100.0);
      gl.uniform1f(u.uScanlines, (params.scanlines || 0) / 100.0);
      gl.uniform1f(u.uPosterize, params.posterize || 0);
      gl.uniform1f(u.uPixelate, params.pixelate || 0);
      gl.uniform1i(u.uInvert, params.invert ? 1 : 0);
      gl.uniform1f(u.uNeuralTone, (params.neural_tone || 0) / 100.0);
      gl.uniform1f(u.uNeuralStructure, (params.neural_structure || 0) / 100.0);
      gl.uniform1f(u.uNeuralDenoise, (params.neural_denoise || 0) / 100.0);

      gl.uniform1i(u.uSplitEnabled, splitEnabled);
      gl.uniform1f(u.uSplitPos, opts.splitPos ?? 0.5);
      gl.uniform1i(u.uFocusPeaking, focusEnabled);
      gl.uniform1i(u.uZebra, zebraEnabled);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    samplePixelRGB(normX, normY) {
      const gl = this.gl;
      const x = Math.max(0, Math.min(this.canvas.width - 1, Math.floor(normX * this.canvas.width)));
      const y = Math.max(0, Math.min(this.canvas.height - 1, Math.floor((1.0 - normY) * this.canvas.height)));
      const px = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [px[0], px[1], px[2]];
    }
  }

  window.PSEyeShaders = {
    PRESETS,
    PRESET_BY_ID,
    PRESET_CATEGORIES,
    ShaderRenderer,
  };
})();
