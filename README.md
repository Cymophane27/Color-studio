<div align="center">

<img src="assets/app_icon.png" width="96" alt="PS3 Eye Color Studio">

# PS3 Eye Color Studio

**Native Rust camera studio for Sony PlayStation Eye with 38 WebGL2 GPU filters, photo & animated GIF AI backgrounds, official NVIDIA DLSS, and a native DirectShow virtual camera — no OBS Studio or Python required.**

**Нативная студия на Rust для Sony PlayStation Eye: 38 GPU-фильтров WebGL2, фото- и анимированные GIF-фоны с офлайн ИИ-вырезкой, официальный NVIDIA DLSS и собственная виртуальная камера DirectShow — без OBS Studio и без Python.**

[English](#english) · [Русский](#русский) · [Download Windows x64 (v2.0.0)](https://github.com/Cymophane27/Color-studio/releases/latest)

<br />

<img src="assets/screenshots/studio_gradients_ru.png" width="880" alt="PS3 Eye Color Studio — Neon Gradients & Velvet Burgundy UI" />

</div>

---

## English

**PS3 Eye Color Studio** (`ps_eye_studio.exe`) is a 100% native **Rust** desktop studio designed for the **Sony PlayStation Eye** camera (`PS3 Eye Universal` DirectShow driver). It combines a velvet-burgundy & moss-olive interface with real-time **WebGL2** color grading, custom static photo and animated GIF backgrounds with offline AI segmentation, official **NVIDIA DLSS** (D3D12 + NGX), and a built-in 64-bit DirectShow virtual camera (`PS3 Eye Color Studio`).

### Screenshots

| Sandevistan (7-Clone Neon Trail) | English UI, RGB Histogram & Before/After Split |
| :---: | :---: |
| <img src="assets/screenshots/studio_sandevistan_ru.png" width="430" alt="Sandevistan 7-clone neon trail effect" /> | <img src="assets/screenshots/studio_color_en.png" width="430" alt="English UI with RGB histogram and split comparison" /> |

*(Hero image above shows the **Gradient** category with 8 neon duotone filters, dual-dot preset cards, and the redesigned Chromatic Eye icon in the top toolbar.)*

### Features

#### 38 Real-Time WebGL2 Filters
- **Gradient** (8 neon duotone filters with dual-dot preset cards):
  - *Ultra Magenta* (`#FF2CDF ↔ #0014FF`)
  - *Cyber Rose* (`#00E1FD ↔ #FC007A`)
  - *Emerald Cobalt* (`#00FF5B ↔ #0014FF`)
  - *Electric Aqua* (`#00E5FF ↔ #1200FF`)
  - *Solar Flame* (`#FFE53B ↔ #FF2525`)
  - *Peach Neon* (`#FFD194 ↔ #FF005B`)
  - *Lime Cyan* (`#FFE53B ↔ #00FFFF`)
  - *Synth Violet* (`#FF0A6C ↔ #2D27FF`)
- **Sandevistan**: *Cyberpunk: Edgerunners*-inspired 7-clone neon motion trail powered by a 16-frame GPU `TEXTURE_2D_ARRAY` ring buffer, AI silhouette mask, neon outline, and *Trail Length*, *Aura Glow*, and *Chroma Pulse* sliders.
- **MOG**: High-contrast sculptural monochrome edit with dual micro-contrast boost, deep blacks, titanium-silver highlights, vignette, and subtle grain.
- **Discipline**: Gritty cinematic bleach-bypass look with cool graphite shadows, bronze-amber highlights, boosted sharpness, and 35mm film grain.
- **Full Preset Library & Studio Tools**: Cinema, Retro, Neon, B&W, and Art presets, instant preset search, custom user presets, **live Russian / English (`RU` / `EN`) UI language switcher** (top-bar toggle & Camera tab selector), Before/After split slider, Eyedropper (color / white balance), Freeze Frame, 2×2 Photo Booth Collage, PNG snapshots, and WebM video recording.

#### Photo & Animated GIF Backgrounds + Offline AI Cutout
- Upload custom photos or **animated GIFs** (up to 40 MB, decoded natively via WebView2 `ImageDecoder` with automatic pause outside background mode and static fallback), or enable **Bokeh** background blur.
- **3 cutout modes**:
  1. **AI Cutout** — offline MediaPipe Selfie Segmentation bundled locally in `web/vendor/mediapipe/`.
  2. **Empty Room Reference** — learns the empty background over 3 seconds.
  3. **Chroma Key** — classic green/blue/custom screen removal with eyedropper picking.

#### Native DirectShow Virtual Camera (No OBS)
- Built-in 64-bit DirectShow source filter named **`PS3 Eye Color Studio`** (`native/PSEyeVirtualCam64.dll`), supporting `YUY2`, `NV12`, and `RGB24`.
- Works directly in **Discord, Telegram, Zoom, Chrome/Edge, OBS**, and games.
- Registers automatically for the current user (`HKCU`) on first launch. If sandboxed apps cannot detect the camera, run **`Install_VirtualCam_Admin.bat`** (or use the UI button in the **Camera** tab) to register it system-wide (`HKLM`). Use **`Uninstall_VirtualCam_Admin.bat`** to unregister.

#### Official NVIDIA DLSS & RTX Neural Enhance
- Pure Rust **D3D12 + NVIDIA NGX** pipeline (`_nvngx.dll` + signed `native/dlss/nvngx_dlss.dll`):
  - **Off** — native camera feed
  - **DLAA 1×** — AI anti-aliasing at native resolution (`640×480`)
  - **DLSS 2× HD** — AI upscaling to `1280×960` (automatically scaled to the `1280×720` virtual camera slot)
- Additional GPU sliders under **Effects → RTX Neural Enhance**: *Local Tone*, *Structure / Details*, and *AI Denoise (low light)*.

### Architecture

| Path | Description |
|---|---|
| `src/capture.rs` | Pure Rust DirectShow COM capture (`PS3 Eye Universal`) and animated Demo scene |
| `src/dlss.rs` | Native D3D12 + official NVIDIA NGX DLSS pipeline |
| `src/vcam.rs` | Shared-memory writer (`PSEyeColorStudioVcam`, `1280×720` slot) for the virtual camera |
| `src/server.rs` | `axum` + `tokio` local HTTP server, binary WebSockets (`/ws/video`, `/ws/vcam`), REST API for cameras, backgrounds (incl. raw GIF), presets, and captures |
| `src/main.rs` | Native `tao` + `wry` Edge WebView2 window, embedded Chromatic Eye icon, single-instance mutex, and `--smoke-test` self-test mode |
| `native/PSEyeVirtualCam.cpp` | 64-bit DirectShow virtual camera filter source (`PSEyeVirtualCam.def` exports) |
| `web/` | Frontend UI (`index.html`, `style.css`), RU/EN i18n (`i18n.js`), WebGL2 shaders (`shaders.js`), offline MediaPipe segmenter (`segmenter.js`), and app logic (`app.js`) |
| `assets/` | Redesigned **Chromatic Eye** squircle app icon (`app_icon.png`, `app_icon.ico`, `app.rc`) |

### Build & Setup (Windows x64)

**Prerequisites**
- Windows 10/11 (x64)
- `PS3 Eye Universal` DirectShow driver (for hardware capture)
- Microsoft Edge WebView2 Runtime
- Rust toolchain (`stable-x86_64-pc-windows-gnu`)
- MinGW-w64 (`windres` for embedding the app icon; `g++` for optionally building the virtual camera DLL)

**1. Build the Rust executable**

```powershell
cargo build --release
```

Copy `target\release\ps_eye_studio.exe` and the x64 `WebView2Loader.dll` into the project root directory, then run **`Launch_PSEye_Studio.bat`** or **`ps_eye_studio.exe`**.

**2. Optional: Build the native virtual camera DLL**

```powershell
g++ -shared -O2 -o native\PSEyeVirtualCam64.dll native\PSEyeVirtualCam.cpp native\PSEyeVirtualCam.def `
    -static-libgcc -static-libstdc++ -lole32 -loleaut32 -luuid -lstrmiids
```

**3. Optional: Enable NVIDIA DLSS**

Download the signed `nvngx_dlss.dll` binary from the official [NVIDIA/DLSS](https://github.com/NVIDIA/DLSS) repository and place it at:

```text
native\dlss\nvngx_dlss.dll
```

### Hotkeys

| Key | Action |
|---|---|
| `V` | Toggle native virtual camera |
| `Space` / `F12` | Capture PNG snapshot |
| `B` | 2×2 Photo Booth collage |
| `R` | Start / stop WebM recording |
| `C` | Before / After split view |
| `F` | Freeze frame |
| `M` | Mirror horizontally |
| `I` | Eyedropper (color / white balance) |
| `0` | Reset all filters |
| Double-click slider | Reset individual parameter |

---

## Русский

**PS3 Eye Color Studio** (`ps_eye_studio.exe`) — приложение для камеры **Sony PlayStation Eye** (`PS3 Eye Universal` DirectShow), полностью переписанное на **Rust**. Интерфейс выполнен в бархатно-бордовой и мохово-оливковой палитре и объединяет 38 цветовых фильтров **на GPU (WebGL2)** в реальном времени, загрузку своих фотографий и **анимированных GIF на фон** с офлайн ИИ-вырезкой, официальный **NVIDIA DLSS** (D3D12 + NGX) и **собственную нативную 64-битную виртуальную камеру** (`PS3 Eye Color Studio`) — **без OBS Studio и без Python**.

### Скриншоты

| Сандевистан (7 хромо-клонов) | Английский интерфейс, гистограмма RGB и «До / После» |
| :---: | :---: |
| <img src="assets/screenshots/studio_sandevistan_ru.png" width="430" alt="Эффект Сандевистан с 7 хромо-клонами" /> | <img src="assets/screenshots/studio_color_en.png" width="430" alt="Английский интерфейс, гистограмма RGB и сравнение До/После" /> |

*(На главном скриншоте вверху показана категория **«Градиент»** с 8 неоновыми дуотон-фильтрами, цветовыми индикаторами на карточках и обновлённой иконкой Chromatic Eye в верхней панели.)*

### Возможности

#### 38 фильтров на GPU (WebGL2) в реальном времени
- **Категория «Градиент»** (8 неоновых дуотон-градиентов с цветовыми индикаторами на карточках):
  - *Ультра-маджента* (`#FF2CDF ↔ #0014FF`)
  - *Кибер-роза* (`#00E1FD ↔ #FC007A`)
  - *Изумруд-кобальт* (`#00FF5B ↔ #0014FF`)
  - *Электро-аква* (`#00E5FF ↔ #1200FF`)
  - *Солнечный пламень* (`#FFE53B ↔ #FF2525`)
  - *Персик-неон* (`#FFD194 ↔ #FF005B`)
  - *Лайм-циан* (`#FFE53B ↔ #00FFFF`)
  - *Синт-фиолет* (`#FF0A6C ↔ #2D27FF`)
- **Сандевистан** (*Неон*): эффект *Cyberpunk: Edgerunners* с 7 разноцветными неоновыми клонами-шлейфами (16-кадровый кольцевой буфер `TEXTURE_2D_ARRAY` на GPU), ИИ-маской силуэта, неоновой обводкой и слайдерами *Длина шлейфа*, *Яркость ауры* и *Хромо-пульс*.
- **Мог (MOG)** (*Ч/Б*): скульптурный высококонтрастный ч/б-эдит с двойным усилением микроконтраста, глубокими чёрными тенями, титаново-серебристыми светами, виньеткой и лёгкой фактурой.
- **Дисциплина** (*Кино*): жёсткий кинематографичный bleach-bypass с холодными графитовыми тенями, бронзово-янтарными светами, усиленной резкостью и 35-мм зерном.
- **Полная библиотека и инструменты студии**: категории *Кино*, *Ретро*, *Неон*, *Ч/Б*, *Арт*, мгновенный поиск по пресетам, пользовательские пресеты, **живой переключатель языка интерфейса (`RU` / `EN`)** в верхней панели и во вкладке «Камера», шторка «До / После», пипетка (цвет / ББ), пауза кадра, коллаж 2×2, снимки PNG и запись видео WebM.

#### Свои фото и анимированные GIF на фон + офлайн ИИ-вырезка
- Вкладка **«Фон»**: загрузка своих фотографий и **анимированных GIF** (до 40 МБ, нативное декодирование через WebView2 `ImageDecoder` с автоматической паузой вне режима фона и фоллбэком на статичное изображение), а также режим **Боке** (размытие фона).
- **3 способа вырезки**:
  1. **ИИ-вырезка** — локальный MediaPipe Selfie Segmentation (полностью офлайн, `web/vendor/mediapipe/`).
  2. **Эталон комнаты** — запоминание пустого фона за 3 секунды.
  3. **Хромакей** — классическое удаление выбранного цвета с пипеткой.

#### Нативная виртуальная камера (без OBS)
- При первом запуске регистрируется собственная 64-битная DirectShow-камера **`PS3 Eye Color Studio`** (`native/PSEyeVirtualCam64.dll`, форматы `YUY2`, `NV12`, `RGB24`).
- Работает напрямую в **Discord, Telegram, Zoom, Chrome/Edge, OBS** и играх.
- Если приложение в песочнице не видит пользовательскую камеру (`HKCU`), нажмите во вкладке **«Камера»** → **«Установить для всех приложений (UAC)»** или запустите **`Install_VirtualCam_Admin.bat`**. Для удаления используйте **`Uninstall_VirtualCam_Admin.bat`**.

#### Официальный NVIDIA DLSS и RTX Neural Enhance
- Кнопка **DLSS** в верхней панели переключает официальный модуль **NVIDIA DLSS** (напрямую на Rust D3D12 + подписанный `native/dlss/nvngx_dlss.dll` через системный `_nvngx.dll`):
  - **Выкл** — обычный поток с камеры
  - **DLAA 1×** — AI-сглаживание в исходном разрешении (`640×480`)
  - **DLSS 2× HD** — AI-апскейл до `1280×960` (для виртуальной камеры автоматически масштабируется в слот `1280×720`)
- Во вкладке **«Эффекты»** также доступны GPU-слайдеры **RTX Neural Enhance**: *Локальный тон (Tone)*, *Структура / детали* и *ИИ-шумодав (для темноты)*.

### Архитектура

| Путь | Назначение |
|---|---|
| `src/capture.rs` | Нативный DirectShow-захват `PS3 Eye Universal` (чистый Rust + COM) и демо-сцена |
| `src/dlss.rs` | Нативный D3D12 + официальный NVIDIA NGX DLSS |
| `src/vcam.rs` | Двойной буфер shared memory (`PSEyeColorStudioVcam`, слот `1280×720`) для виртуальной камеры |
| `src/server.rs` | Локальный сервер `axum` + `tokio`, бинарные WebSocket (`/ws/video`, `/ws/vcam`), REST API фонов (включая raw GIF), пресетов и снимков |
| `src/main.rs` | Нативное окно `tao` + `wry` (WebView2), встроенная иконка Chromatic Eye, защита от дубликатов окна и режим `--smoke-test` |
| `native/PSEyeVirtualCam.cpp` | Исходник 64-битного DirectShow-фильтра виртуальной камеры (`PSEyeVirtualCam.def`) |
| `web/` | Интерфейс (`index.html`, `style.css`), локализация RU/EN (`i18n.js`), шейдеры WebGL2 (`shaders.js`), офлайн MediaPipe (`segmenter.js`) и логика (`app.js`) |
| `assets/` | Обновлённая иконка приложения **Chromatic Eye** (`app_icon.png`, `app_icon.ico`, `app.rc`) |

### Сборка и запуск (Windows x64)

**Требования**
- Windows 10/11 (x64)
- Драйвер `PS3 Eye Universal` (для реальной камеры)
- Microsoft Edge WebView2 Runtime
- Rust (`stable-x86_64-pc-windows-gnu`)
- MinGW-w64 (`windres` для встраивания иконки; `g++` для опциональной сборки DLL виртуальной камеры)

**1. Сборка приложения на Rust**

```powershell
cargo build --release
```

Скопируйте `target\release\ps_eye_studio.exe` и x64-версию `WebView2Loader.dll` в корень проекта, затем запустите **`Launch_PSEye_Studio.bat`** или **`ps_eye_studio.exe`**.

**2. Опционально: сборка DLL виртуальной камеры**

```powershell
g++ -shared -O2 -o native\PSEyeVirtualCam64.dll native\PSEyeVirtualCam.cpp native\PSEyeVirtualCam.def `
    -static-libgcc -static-libstdc++ -lole32 -loleaut32 -luuid -lstrmiids
```

**3. Опционально: подключение NVIDIA DLSS**

Скачайте подписанную библиотеку `nvngx_dlss.dll` из официального репозитория [NVIDIA/DLSS](https://github.com/NVIDIA/DLSS) и положите её по пути:

```text
native\dlss\nvngx_dlss.dll
```

### Горячие клавиши

| Клавиша | Действие |
|---|---|
| `V` | Вкл / выкл нативную виртуальную камеру |
| `Space` / `F12` | Снимок PNG |
| `B` | Коллаж 2×2 (Photo Booth) |
| `R` | Старт / стоп записи WebM |
| `C` | Шторка «До / После» |
| `F` | Пауза кадра (Freeze Frame) |
| `M` | Зеркальное отражение по горизонтали |
| `I` | Пипетка (выбор цвета / ББ) |
| `0` | Сбросить все фильтры |
| Двойной клик по ползунку | Сброс конкретного параметра |
