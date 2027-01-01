#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include <windows.h>
#include <objbase.h>
#include <olectl.h>
#include <dshow.h>
#include <dvdmedia.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <wchar.h>

// {7E4C9A12-5B8D-4F31-9C2E-6A1B8D4E2F90}
static const GUID CLSID_PSEyeVirtualCam =
{ 0x7e4c9a12, 0x5b8d, 0x4f31, { 0x9c, 0x2e, 0x6a, 0x1b, 0x8d, 0x4e, 0x2f, 0x90 } };

static const wchar_t* kFilterName = L"PS3 Eye Color Studio";
static const wchar_t* kClsidStr   = L"{7E4C9A12-5B8D-4F31-9C2E-6A1B8D4E2F90}";
static const wchar_t* kVidCatStr  = L"{860BB310-5D01-11d0-BD3B-00A0C911CE86}";
static const wchar_t* kShmName    = L"PSEyeColorStudioVcam";

// Shared memory layout (must match app.py VirtualCamWriter exactly)
static const uint32_t kShmMagic     = 0x50534559u; // 'PSEY'
static const uint32_t kShmVersion   = 1u;
static const uint32_t kMaxShmWidth  = 1280u;
static const uint32_t kMaxShmHeight = 720u;
static const size_t   kMaxSlotBytes = (size_t)kMaxShmWidth * (size_t)kMaxShmHeight * 4u;
static const size_t   kHeaderBytes  = 64u;
static const size_t   kTotalShmSize = kHeaderBytes + 2u * kMaxSlotBytes;

#pragma pack(push, 1)
struct SharedFrameHeader {
    uint32_t magic;
    uint32_t version;
    uint32_t active;
    uint32_t width;
    uint32_t height;
    uint32_t bottomUp;   // 1 = WebGL readPixels bottom-up RGBA
    uint32_t writeIndex; // 0 or 1
    uint32_t reserved0;
    uint64_t frameSeq;
    uint64_t timestampMs;
    uint8_t  pad[16];
};
#pragma pack(pop)

// Global module state
static HINSTANCE g_hModule = NULL;
static LONG g_cDllRefs = 0;

static inline void ModuleAddRef()  { InterlockedIncrement(&g_cDllRefs); }
static inline void ModuleRelease() { InterlockedDecrement(&g_cDllRefs); }

// ---------------------------------------------------------------------------
// Supported output formats
// ---------------------------------------------------------------------------
enum PixelFmt {
    FMT_YUY2 = 0,
    FMT_NV12 = 1,
    FMT_RGB24 = 2
};

struct OutputMode {
    int width;
    int height;
    int fps;
    PixelFmt fmt;
};

static const OutputMode kModes[] = {
    { 640,  480, 30, FMT_YUY2  },
    { 640,  480, 30, FMT_NV12  },
    { 640,  480, 30, FMT_RGB24 },
    { 640,  480, 60, FMT_YUY2  },
    { 1280, 720, 30, FMT_YUY2  },
    { 1280, 720, 30, FMT_NV12  },
    { 1280, 960, 30, FMT_YUY2  },
    { 1280, 960, 30, FMT_NV12  },
    { 320,  240, 60, FMT_YUY2  },
    { 320,  240, 30, FMT_RGB24 },
};
static const int kNumModes = (int)(sizeof(kModes) / sizeof(kModes[0]));

// ---------------------------------------------------------------------------
// AM_MEDIA_TYPE helpers
// ---------------------------------------------------------------------------
static void FreeMTFields(AM_MEDIA_TYPE* pmt) {
    if (!pmt) return;
    if (pmt->cbFormat != 0 && pmt->pbFormat != NULL) {
        CoTaskMemFree(pmt->pbFormat);
        pmt->pbFormat = NULL;
        pmt->cbFormat = 0;
    }
    if (pmt->pUnk != NULL) {
        pmt->pUnk->Release();
        pmt->pUnk = NULL;
    }
}

static HRESULT CopyMediaType(AM_MEDIA_TYPE* dst, const AM_MEDIA_TYPE* src) {
    if (!dst || !src) return E_POINTER;
    *dst = *src;
    dst->pbFormat = NULL;
    dst->pUnk = NULL;
    if (src->cbFormat > 0 && src->pbFormat != NULL) {
        dst->pbFormat = (BYTE*)CoTaskMemAlloc(src->cbFormat);
        if (!dst->pbFormat) return E_OUTOFMEMORY;
        memcpy(dst->pbFormat, src->pbFormat, src->cbFormat);
    }
    if (src->pUnk) {
        src->pUnk->AddRef();
        dst->pUnk = src->pUnk;
    }
    return S_OK;
}

static AM_MEDIA_TYPE* AllocMediaTypeFromMode(const OutputMode& m) {
    AM_MEDIA_TYPE* pmt = (AM_MEDIA_TYPE*)CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE));
    if (!pmt) return NULL;
    memset(pmt, 0, sizeof(AM_MEDIA_TYPE));

    VIDEOINFOHEADER* vih = (VIDEOINFOHEADER*)CoTaskMemAlloc(sizeof(VIDEOINFOHEADER));
    if (!vih) { CoTaskMemFree(pmt); return NULL; }
    memset(vih, 0, sizeof(VIDEOINFOHEADER));

    vih->rcSource.left = 0; vih->rcSource.top = 0;
    vih->rcSource.right = m.width; vih->rcSource.bottom = m.height;
    vih->rcTarget = vih->rcSource;
    vih->AvgTimePerFrame = 10000000LL / (LONGLONG)m.fps;

    BITMAPINFOHEADER& bih = vih->bmiHeader;
    bih.biSize = sizeof(BITMAPINFOHEADER);
    bih.biWidth = m.width;
    bih.biPlanes = 1;

    pmt->majortype = MEDIATYPE_Video;
    pmt->bFixedSizeSamples = TRUE;
    pmt->bTemporalCompression = FALSE;
    pmt->formattype = FORMAT_VideoInfo;
    pmt->cbFormat = sizeof(VIDEOINFOHEADER);
    pmt->pbFormat = (BYTE*)vih;

    if (m.fmt == FMT_YUY2) {
        pmt->subtype = MEDIASUBTYPE_YUY2;
        bih.biBitCount = 16;
        bih.biCompression = MAKEFOURCC('Y', 'U', 'Y', '2');
        bih.biHeight = -m.height; // top-down
        bih.biSizeImage = m.width * m.height * 2;
    } else if (m.fmt == FMT_NV12) {
        pmt->subtype = MEDIASUBTYPE_NV12;
        bih.biBitCount = 12;
        bih.biCompression = MAKEFOURCC('N', 'V', '1', '2');
        bih.biHeight = -m.height; // top-down
        bih.biSizeImage = m.width * m.height * 3 / 2;
    } else {
        pmt->subtype = MEDIASUBTYPE_RGB24;
        bih.biBitCount = 24;
        bih.biCompression = BI_RGB;
        bih.biHeight = m.height; // bottom-up DIB
        int stride = ((m.width * 3 + 3) & ~3);
        bih.biSizeImage = stride * m.height;
    }

    vih->dwBitRate = (DWORD)((uint64_t)bih.biSizeImage * 8ULL * (uint64_t)m.fps);
    pmt->lSampleSize = bih.biSizeImage;
    return pmt;
}

static bool MatchMediaTypeToMode(const AM_MEDIA_TYPE* pmt, OutputMode* outMode) {
    if (!pmt || pmt->majortype != MEDIATYPE_Video) return false;
    if (pmt->formattype != FORMAT_VideoInfo || !pmt->pbFormat || pmt->cbFormat < sizeof(VIDEOINFOHEADER))
        return false;
    const VIDEOINFOHEADER* vih = (const VIDEOINFOHEADER*)pmt->pbFormat;
    int w = vih->bmiHeader.biWidth;
    int h = vih->bmiHeader.biHeight < 0 ? -vih->bmiHeader.biHeight : vih->bmiHeader.biHeight;
    PixelFmt fmt;
    if (pmt->subtype == MEDIASUBTYPE_YUY2) fmt = FMT_YUY2;
    else if (pmt->subtype == MEDIASUBTYPE_NV12) fmt = FMT_NV12;
    else if (pmt->subtype == MEDIASUBTYPE_RGB24) fmt = FMT_RGB24;
    else return false;

    for (int i = 0; i < kNumModes; ++i) {
        if (kModes[i].width == w && kModes[i].height == h && kModes[i].fmt == fmt) {
            if (outMode) *outMode = kModes[i];
            return true;
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// Pixel format conversion (RGBA -> YUY2 / NV12 / RGB24) with aspect-fit
// ---------------------------------------------------------------------------
static inline uint8_t ClampByte(int v) {
    return (uint8_t)(v < 0 ? 0 : (v > 255 ? 255 : v));
}

// BT.601 studio-swing RGB -> YUV
static inline uint8_t RgbToY(int r, int g, int b) {
    return ClampByte(((66 * r + 129 * g + 25 * b + 128) >> 8) + 16);
}
static inline uint8_t RgbToU(int r, int g, int b) {
    return ClampByte(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
}
static inline uint8_t RgbToV(int r, int g, int b) {
    return ClampByte(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
}

static void FillPlaceholderRGBA(uint8_t* dst, int w, int h, double tSec) {
    double wave = 0.5 + 0.5 * sin(tSec * 2.1);
    for (int y = 0; y < h; ++y) {
        float ny = (float)y / (float)(h > 1 ? h - 1 : 1);
        uint8_t* row = dst + (size_t)y * (size_t)w * 4u;
        for (int x = 0; x < w; ++x) {
            float nx = (float)x / (float)(w > 1 ? w - 1 : 1);
            float dx = nx - 0.5f;
            float dy = ny - 0.5f;
            float dist = sqrtf(dx * dx + dy * dy);
            float glow = (float)fmax(0.0, 1.0 - dist * (1.85 - 0.25 * wave));
            int r = (int)(11 + nx * 10 + glow * 10);
            int g = (int)(16 + (1.0f - ny) * 28 + glow * 85);
            int b = (int)(26 + (1.0f - ny) * 62 + glow * 180);

            // Subtle crisp ring near center
            float ring = fabsf(dist - (0.16f + 0.015f * (float)wave));
            if (ring < 0.008f) {
                r = 59; g = 158; b = 255;
            }
            row[x * 4 + 0] = ClampByte(r);
            row[x * 4 + 1] = ClampByte(g);
            row[x * 4 + 2] = ClampByte(b);
            row[x * 4 + 3] = 255;
        }
    }
}

// Samples top-down RGBA pixel from source (handles bottom-up source buffers)
static inline void SampleFit(
    const uint8_t* src, int sw, int sh, bool srcBottomUp,
    int dx, int dy, int dw, int dh,
    int& r, int& g, int& b
) {
    float sxRatio = (float)sw / (float)dw;
    float syRatio = (float)sh / (float)dh;
    float scale = sxRatio > syRatio ? sxRatio : syRatio; // contain (letterbox)
    int drawW = (int)(sw / scale + 0.5f);
    int drawH = (int)(sh / scale + 0.5f);
    int offX = (dw - drawW) / 2;
    int offY = (dh - drawH) / 2;

    if (dx < offX || dx >= offX + drawW || dy < offY || dy >= offY + drawH) {
        r = 10; g = 14; b = 20;
        return;
    }
    int sx = (int)((dx - offX) * sw / drawW);
    int syTop = (int)((dy - offY) * sh / drawH);
    if (sx < 0) sx = 0;
    if (sx >= sw) sx = sw - 1;
    if (syTop < 0) syTop = 0;
    if (syTop >= sh) syTop = sh - 1;

    int sy = srcBottomUp ? (sh - 1 - syTop) : syTop;
    const uint8_t* p = src + ((size_t)sy * (size_t)sw + (size_t)sx) * 4u;
    r = p[0]; g = p[1]; b = p[2];
}

static void ConvertRGBAToOutput(
    const uint8_t* src, int sw, int sh, bool srcBottomUp,
    uint8_t* dst, int dw, int dh, PixelFmt fmt
) {
    if (fmt == FMT_YUY2) {
        // Top-down YUY2: 2 pixels = [Y0, U, Y1, V]
        for (int y = 0; y < dh; ++y) {
            uint8_t* out = dst + (size_t)y * (size_t)dw * 2u;
            for (int x = 0; x < dw; x += 2) {
                int r0, g0, b0, r1, g1, b1;
                SampleFit(src, sw, sh, srcBottomUp, x, y, dw, dh, r0, g0, b0);
                SampleFit(src, sw, sh, srcBottomUp, x + 1, y, dw, dh, r1, g1, b1);
                int ra = (r0 + r1) >> 1;
                int ga = (g0 + g1) >> 1;
                int ba = (b0 + b1) >> 1;
                out[x * 2 + 0] = RgbToY(r0, g0, b0);
                out[x * 2 + 1] = RgbToU(ra, ga, ba);
                out[x * 2 + 2] = RgbToY(r1, g1, b1);
                out[x * 2 + 3] = RgbToV(ra, ga, ba);
            }
        }
    } else if (fmt == FMT_NV12) {
        // Top-down NV12: Y plane (dw*dh), then interleaved UV plane (dw*dh/2)
        uint8_t* yPlane = dst;
        uint8_t* uvPlane = dst + (size_t)dw * (size_t)dh;
        for (int y = 0; y < dh; ++y) {
            uint8_t* yRow = yPlane + (size_t)y * (size_t)dw;
            for (int x = 0; x < dw; ++x) {
                int r, g, b;
                SampleFit(src, sw, sh, srcBottomUp, x, y, dw, dh, r, g, b);
                yRow[x] = RgbToY(r, g, b);
            }
        }
        for (int y = 0; y < dh; y += 2) {
            uint8_t* uvRow = uvPlane + (size_t)(y / 2) * (size_t)dw;
            for (int x = 0; x < dw; x += 2) {
                int r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3;
                SampleFit(src, sw, sh, srcBottomUp, x,     y,     dw, dh, r0, g0, b0);
                SampleFit(src, sw, sh, srcBottomUp, x + 1, y,     dw, dh, r1, g1, b1);
                SampleFit(src, sw, sh, srcBottomUp, x,     y + 1, dw, dh, r2, g2, b2);
                SampleFit(src, sw, sh, srcBottomUp, x + 1, y + 1, dw, dh, r3, g3, b3);
                int ra = (r0 + r1 + r2 + r3) >> 2;
                int ga = (g0 + g1 + g2 + g3) >> 2;
                int ba = (b0 + b1 + b2 + b3) >> 2;
                uvRow[x + 0] = RgbToU(ra, ga, ba);
                uvRow[x + 1] = RgbToV(ra, ga, ba);
            }
        }
    } else {
        // Bottom-up RGB24 (BGR byte order)
        int stride = (dw * 3 + 3) & ~3;
        for (int dy = 0; dy < dh; ++dy) {
            int dstRowIdx = dh - 1 - dy;
            uint8_t* out = dst + (size_t)dstRowIdx * (size_t)stride;
            for (int dx = 0; dx < dw; ++dx) {
                int r, g, b;
                SampleFit(src, sw, sh, srcBottomUp, dx, dy, dw, dh, r, g, b);
                out[dx * 3 + 0] = (uint8_t)b;
                out[dx * 3 + 1] = (uint8_t)g;
                out[dx * 3 + 2] = (uint8_t)r;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Forward declarations
// ---------------------------------------------------------------------------
class PSEyeVcamFilter;
class PSEyeVcamPin;

// ---------------------------------------------------------------------------
// IEnumMediaTypes implementation
// ---------------------------------------------------------------------------
class EnumMediaTypesImpl : public IEnumMediaTypes {
public:
    EnumMediaTypesImpl(int pos) : m_ref(1), m_pos(pos) { ModuleAddRef(); }
    ~EnumMediaTypesImpl() { ModuleRelease(); }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IEnumMediaTypes) {
            *ppv = static_cast<IEnumMediaTypes*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    HRESULT STDMETHODCALLTYPE Next(ULONG cMediaTypes, AM_MEDIA_TYPE** ppMediaTypes, ULONG* pcFetched) override {
        if (!ppMediaTypes) return E_POINTER;
        ULONG fetched = 0;
        while (fetched < cMediaTypes && m_pos < kNumModes) {
            ppMediaTypes[fetched] = AllocMediaTypeFromMode(kModes[m_pos++]);
            if (!ppMediaTypes[fetched]) break;
            ++fetched;
        }
        if (pcFetched) *pcFetched = fetched;
        return fetched == cMediaTypes ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Skip(ULONG cMediaTypes) override {
        m_pos += (int)cMediaTypes;
        if (m_pos > kNumModes) { m_pos = kNumModes; return S_FALSE; }
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Reset() override { m_pos = 0; return S_OK; }
    HRESULT STDMETHODCALLTYPE Clone(IEnumMediaTypes** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new EnumMediaTypesImpl(m_pos);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }

private:
    LONG m_ref;
    int m_pos;
};

// ---------------------------------------------------------------------------
// IEnumPins implementation
// ---------------------------------------------------------------------------
class EnumPinsImpl : public IEnumPins {
public:
    EnumPinsImpl(IPin* pin, int pos) : m_ref(1), m_pin(pin), m_pos(pos) {
        if (m_pin) m_pin->AddRef();
        ModuleAddRef();
    }
    ~EnumPinsImpl() {
        if (m_pin) m_pin->Release();
        ModuleRelease();
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IEnumPins) {
            *ppv = static_cast<IEnumPins*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    HRESULT STDMETHODCALLTYPE Next(ULONG cPins, IPin** ppPins, ULONG* pcFetched) override {
        if (!ppPins) return E_POINTER;
        ULONG fetched = 0;
        if (cPins > 0 && m_pos == 0 && m_pin) {
            ppPins[0] = m_pin;
            m_pin->AddRef();
            m_pos = 1;
            fetched = 1;
        }
        if (pcFetched) *pcFetched = fetched;
        return fetched == cPins ? S_OK : S_FALSE;
    }
    HRESULT STDMETHODCALLTYPE Skip(ULONG cPins) override {
        m_pos += (int)cPins;
        if (m_pos > 1) { m_pos = 1; return S_FALSE; }
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Reset() override { m_pos = 0; return S_OK; }
    HRESULT STDMETHODCALLTYPE Clone(IEnumPins** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new EnumPinsImpl(m_pin, m_pos);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }

private:
    LONG m_ref;
    IPin* m_pin;
    int m_pos;
};

// ---------------------------------------------------------------------------
// Output Capture Pin
// ---------------------------------------------------------------------------
class PSEyeVcamPin : public IPin, public IAMStreamConfig, public IKsPropertySet, public IQualityControl {
public:
    PSEyeVcamPin(PSEyeVcamFilter* owner);
    ~PSEyeVcamPin();

    void StartStreaming();
    void StopStreaming();
    void DetachOwner() { EnterCriticalSection(&m_cs); m_owner = NULL; LeaveCriticalSection(&m_cs); }

    // IUnknown
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override;
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    // IPin
    HRESULT STDMETHODCALLTYPE Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE ReceiveConnection(IPin*, const AM_MEDIA_TYPE*) override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE Disconnect() override;
    HRESULT STDMETHODCALLTYPE ConnectedTo(IPin** pPin) override;
    HRESULT STDMETHODCALLTYPE ConnectionMediaType(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE QueryPinInfo(PIN_INFO* pInfo) override;
    HRESULT STDMETHODCALLTYPE QueryDirection(PIN_DIRECTION* pPinDir) override;
    HRESULT STDMETHODCALLTYPE QueryId(LPWSTR* Id) override;
    HRESULT STDMETHODCALLTYPE QueryAccept(const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE EnumMediaTypes(IEnumMediaTypes** ppEnum) override;
    HRESULT STDMETHODCALLTYPE QueryInternalConnections(IPin**, ULONG*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE EndOfStream() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE BeginFlush() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE EndFlush() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE NewSegment(REFERENCE_TIME, REFERENCE_TIME, double) override { return S_OK; }

    // IAMStreamConfig
    HRESULT STDMETHODCALLTYPE SetFormat(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE GetFormat(AM_MEDIA_TYPE** ppmt) override;
    HRESULT STDMETHODCALLTYPE GetNumberOfCapabilities(int* piCount, int* piSize) override;
    HRESULT STDMETHODCALLTYPE GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) override;

    // IKsPropertySet
    HRESULT STDMETHODCALLTYPE Set(REFGUID, DWORD, LPVOID, DWORD, LPVOID, DWORD) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE Get(REFGUID guidPropSet, DWORD dwPropID, LPVOID, DWORD, LPVOID pPropData, DWORD cbPropData, DWORD* pcbReturned) override;
    HRESULT STDMETHODCALLTYPE QuerySupported(REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport) override;

    // IQualityControl
    HRESULT STDMETHODCALLTYPE Notify(IBaseFilter*, Quality) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE SetSink(IQualityControl*) override { return S_OK; }

private:
    static DWORD WINAPI ThreadEntry(LPVOID param);
    void PushLoop();
    void OpenShmIfNeeded();
    void CloseShm();

    LONG m_ref;
    CRITICAL_SECTION m_cs;
    PSEyeVcamFilter* m_owner;
    IPin* m_connectedPin;
    IMemInputPin* m_inputPin;
    IMemAllocator* m_allocator;
    AM_MEDIA_TYPE m_mt;
    bool m_hasMt;
    OutputMode m_mode;

    HANDLE m_hThread;
    HANDLE m_hStopEvent;
    HANDLE m_hShm;
    uint8_t* m_shmView;
};

// ---------------------------------------------------------------------------
// DirectShow Source Filter
// ---------------------------------------------------------------------------
class PSEyeVcamFilter : public IBaseFilter, public IAMFilterMiscFlags {
public:
    PSEyeVcamFilter()
        : m_ref(1), m_state(State_Stopped), m_clock(NULL), m_graph(NULL)
    {
        InitializeCriticalSection(&m_cs);
        m_name[0] = L'\0';
        wcscpy(m_name, kFilterName);
        m_pin = new PSEyeVcamPin(this);
        ModuleAddRef();
    }

    ~PSEyeVcamFilter() {
        if (m_pin) {
            m_pin->StopStreaming();
            m_pin->DetachOwner();
            m_pin->Release();
            m_pin = NULL;
        }
        if (m_clock) { m_clock->Release(); m_clock = NULL; }
        DeleteCriticalSection(&m_cs);
        ModuleRelease();
    }

    // IUnknown
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IPersist || riid == IID_IMediaFilter || riid == IID_IBaseFilter) {
            *ppv = static_cast<IBaseFilter*>(this);
            AddRef();
            return S_OK;
        }
        if (riid == IID_IAMFilterMiscFlags) {
            *ppv = static_cast<IAMFilterMiscFlags*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    // IPersist
    HRESULT STDMETHODCALLTYPE GetClassID(CLSID* pClsID) override {
        if (!pClsID) return E_POINTER;
        *pClsID = CLSID_PSEyeVirtualCam;
        return S_OK;
    }

    // IMediaFilter
    HRESULT STDMETHODCALLTYPE Stop() override {
        EnterCriticalSection(&m_cs);
        m_state = State_Stopped;
        PSEyeVcamPin* pin = m_pin;
        LeaveCriticalSection(&m_cs);
        if (pin) pin->StopStreaming();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Pause() override {
        EnterCriticalSection(&m_cs);
        m_state = State_Paused;
        LeaveCriticalSection(&m_cs);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Run(REFERENCE_TIME) override {
        EnterCriticalSection(&m_cs);
        m_state = State_Running;
        PSEyeVcamPin* pin = m_pin;
        LeaveCriticalSection(&m_cs);
        if (pin) pin->StartStreaming();
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetState(DWORD, FILTER_STATE* State) override {
        if (!State) return E_POINTER;
        EnterCriticalSection(&m_cs);
        *State = m_state;
        FILTER_STATE st = m_state;
        LeaveCriticalSection(&m_cs);
        return st == State_Paused ? VFW_S_CANT_CUE : S_OK;
    }
    HRESULT STDMETHODCALLTYPE SetSyncSource(IReferenceClock* pClock) override {
        EnterCriticalSection(&m_cs);
        if (m_clock) m_clock->Release();
        m_clock = pClock;
        if (m_clock) m_clock->AddRef();
        LeaveCriticalSection(&m_cs);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetSyncSource(IReferenceClock** pClock) override {
        if (!pClock) return E_POINTER;
        EnterCriticalSection(&m_cs);
        *pClock = m_clock;
        if (m_clock) m_clock->AddRef();
        LeaveCriticalSection(&m_cs);
        return S_OK;
    }

    // IBaseFilter
    HRESULT STDMETHODCALLTYPE EnumPins(IEnumPins** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new EnumPinsImpl(static_cast<IPin*>(m_pin), 0);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }
    HRESULT STDMETHODCALLTYPE FindPin(LPCWSTR Id, IPin** ppPin) override {
        if (!ppPin) return E_POINTER;
        if (Id && wcscmp(Id, L"Capture") == 0) {
            *ppPin = static_cast<IPin*>(m_pin);
            m_pin->AddRef();
            return S_OK;
        }
        *ppPin = NULL;
        return VFW_E_NOT_FOUND;
    }
    HRESULT STDMETHODCALLTYPE QueryFilterInfo(FILTER_INFO* pInfo) override {
        if (!pInfo) return E_POINTER;
        EnterCriticalSection(&m_cs);
        wcsncpy(pInfo->achName, m_name, MAX_FILTER_NAME - 1);
        pInfo->achName[MAX_FILTER_NAME - 1] = L'\0';
        pInfo->pGraph = m_graph;
        if (m_graph) m_graph->AddRef();
        LeaveCriticalSection(&m_cs);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE JoinFilterGraph(IFilterGraph* pGraph, LPCWSTR pName) override {
        EnterCriticalSection(&m_cs);
        m_graph = pGraph; // weak ref per DirectShow rules
        if (pName && pName[0]) {
            wcsncpy(m_name, pName, MAX_FILTER_NAME - 1);
            m_name[MAX_FILTER_NAME - 1] = L'\0';
        } else {
            wcscpy(m_name, kFilterName);
        }
        LeaveCriticalSection(&m_cs);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE QueryVendorInfo(LPWSTR* pVendorInfo) override {
        if (!pVendorInfo) return E_POINTER;
        const wchar_t* v = L"PS3 Eye Color Studio";
        size_t bytes = (wcslen(v) + 1) * sizeof(wchar_t);
        *pVendorInfo = (LPWSTR)CoTaskMemAlloc(bytes);
        if (!*pVendorInfo) return E_OUTOFMEMORY;
        memcpy(*pVendorInfo, v, bytes);
        return S_OK;
    }

    // IAMFilterMiscFlags
    ULONG STDMETHODCALLTYPE GetMiscFlags() override {
        return AM_FILTER_MISC_FLAGS_IS_SOURCE;
    }

    bool IsStopped() {
        EnterCriticalSection(&m_cs);
        bool s = (m_state == State_Stopped);
        LeaveCriticalSection(&m_cs);
        return s;
    }

private:
    LONG m_ref;
    CRITICAL_SECTION m_cs;
    FILTER_STATE m_state;
    IReferenceClock* m_clock;
    IFilterGraph* m_graph;
    wchar_t m_name[MAX_FILTER_NAME];
    PSEyeVcamPin* m_pin;
};

// ---------------------------------------------------------------------------
// PSEyeVcamPin method definitions
// ---------------------------------------------------------------------------
PSEyeVcamPin::PSEyeVcamPin(PSEyeVcamFilter* owner)
    : m_ref(1), m_owner(owner), m_connectedPin(NULL), m_inputPin(NULL),
      m_allocator(NULL), m_hasMt(false), m_mode(kModes[0]),
      m_hThread(NULL), m_hStopEvent(NULL), m_hShm(NULL), m_shmView(NULL)
{
    InitializeCriticalSection(&m_cs);
    memset(&m_mt, 0, sizeof(m_mt));
    m_hStopEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
    ModuleAddRef();
}

PSEyeVcamPin::~PSEyeVcamPin() {
    StopStreaming();
    Disconnect();
    CloseShm();
    if (m_hStopEvent) { CloseHandle(m_hStopEvent); m_hStopEvent = NULL; }
    FreeMTFields(&m_mt);
    DeleteCriticalSection(&m_cs);
    ModuleRelease();
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QueryInterface(REFIID riid, void** ppv) {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IPin) {
        *ppv = static_cast<IPin*>(this);
        AddRef();
        return S_OK;
    }
    if (riid == IID_IAMStreamConfig) {
        *ppv = static_cast<IAMStreamConfig*>(this);
        AddRef();
        return S_OK;
    }
    if (riid == IID_IKsPropertySet) {
        *ppv = static_cast<IKsPropertySet*>(this);
        AddRef();
        return S_OK;
    }
    if (riid == IID_IQualityControl) {
        *ppv = static_cast<IQualityControl*>(this);
        AddRef();
        return S_OK;
    }
    *ppv = NULL;
    return E_NOINTERFACE;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) {
    if (!pReceivePin) return E_POINTER;

    EnterCriticalSection(&m_cs);
    if (m_connectedPin) {
        LeaveCriticalSection(&m_cs);
        return VFW_E_ALREADY_CONNECTED;
    }

    IMemInputPin* inputPin = NULL;
    HRESULT hr = pReceivePin->QueryInterface(IID_IMemInputPin, (void**)&inputPin);
    if (FAILED(hr) || !inputPin) {
        LeaveCriticalSection(&m_cs);
        return VFW_E_NO_TRANSPORT;
    }

    AM_MEDIA_TYPE* chosen = NULL;
    OutputMode chosenMode = m_mode;

    if (pmt && pmt->majortype != GUID_NULL) {
        if (MatchMediaTypeToMode(pmt, &chosenMode)) {
            chosen = AllocMediaTypeFromMode(chosenMode);
            if (chosen && SUCCEEDED(pReceivePin->ReceiveConnection(this, chosen))) {
                hr = S_OK;
            } else {
                if (chosen) { FreeMTFields(chosen); CoTaskMemFree(chosen); chosen = NULL; }
                hr = VFW_E_TYPE_NOT_ACCEPTED;
            }
        } else {
            hr = VFW_E_TYPE_NOT_ACCEPTED;
        }
    } else {
        // Try current mode first, then remaining modes
        hr = VFW_E_TYPE_NOT_ACCEPTED;
        for (int pass = -1; pass < kNumModes; ++pass) {
            OutputMode candidate = (pass == -1) ? m_mode : kModes[pass];
            chosen = AllocMediaTypeFromMode(candidate);
            if (!chosen) continue;
            if (SUCCEEDED(pReceivePin->ReceiveConnection(this, chosen))) {
                chosenMode = candidate;
                hr = S_OK;
                break;
            }
            FreeMTFields(chosen);
            CoTaskMemFree(chosen);
            chosen = NULL;
        }
    }

    if (FAILED(hr) || !chosen) {
        inputPin->Release();
        LeaveCriticalSection(&m_cs);
        return hr;
    }

    // Negotiate allocator
    IMemAllocator* alloc = NULL;
    hr = inputPin->GetAllocator(&alloc);
    if (FAILED(hr) || !alloc) {
        hr = CoCreateInstance(CLSID_MemoryAllocator, NULL, CLSCTX_INPROC_SERVER, IID_IMemAllocator, (void**)&alloc);
    }
    if (SUCCEEDED(hr) && alloc) {
        ALLOCATOR_PROPERTIES req, actual;
        memset(&req, 0, sizeof(req));
        req.cBuffers = 3;
        req.cbBuffer = chosen->lSampleSize;
        req.cbAlign = 1;
        req.cbPrefix = 0;
        hr = alloc->SetProperties(&req, &actual);
        if (SUCCEEDED(hr)) {
            hr = inputPin->NotifyAllocator(alloc, FALSE);
        }
    }

    if (FAILED(hr)) {
        if (alloc) alloc->Release();
        pReceivePin->Disconnect();
        inputPin->Release();
        FreeMTFields(chosen);
        CoTaskMemFree(chosen);
        LeaveCriticalSection(&m_cs);
        return hr;
    }

    FreeMTFields(&m_mt);
    CopyMediaType(&m_mt, chosen);
    m_hasMt = true;
    m_mode = chosenMode;
    m_connectedPin = pReceivePin;
    m_connectedPin->AddRef();
    m_inputPin = inputPin;
    m_allocator = alloc;

    FreeMTFields(chosen);
    CoTaskMemFree(chosen);
    LeaveCriticalSection(&m_cs);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::Disconnect() {
    StopStreaming();
    EnterCriticalSection(&m_cs);
    if (!m_connectedPin) {
        LeaveCriticalSection(&m_cs);
        return S_FALSE;
    }
    if (m_allocator) { m_allocator->Decommit(); m_allocator->Release(); m_allocator = NULL; }
    if (m_inputPin)  { m_inputPin->Release(); m_inputPin = NULL; }
    m_connectedPin->Release();
    m_connectedPin = NULL;
    FreeMTFields(&m_mt);
    m_hasMt = false;
    LeaveCriticalSection(&m_cs);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::ConnectedTo(IPin** pPin) {
    if (!pPin) return E_POINTER;
    EnterCriticalSection(&m_cs);
    if (!m_connectedPin) {
        *pPin = NULL;
        LeaveCriticalSection(&m_cs);
        return VFW_E_NOT_CONNECTED;
    }
    *pPin = m_connectedPin;
    m_connectedPin->AddRef();
    LeaveCriticalSection(&m_cs);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::ConnectionMediaType(AM_MEDIA_TYPE* pmt) {
    if (!pmt) return E_POINTER;
    EnterCriticalSection(&m_cs);
    if (!m_connectedPin || !m_hasMt) {
        LeaveCriticalSection(&m_cs);
        return VFW_E_NOT_CONNECTED;
    }
    HRESULT hr = CopyMediaType(pmt, &m_mt);
    LeaveCriticalSection(&m_cs);
    return hr;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QueryPinInfo(PIN_INFO* pInfo) {
    if (!pInfo) return E_POINTER;
    EnterCriticalSection(&m_cs);
    pInfo->dir = PINDIR_OUTPUT;
    wcscpy(pInfo->achName, L"Capture");
    pInfo->pFilter = static_cast<IBaseFilter*>(m_owner);
    if (pInfo->pFilter) pInfo->pFilter->AddRef();
    LeaveCriticalSection(&m_cs);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QueryDirection(PIN_DIRECTION* pPinDir) {
    if (!pPinDir) return E_POINTER;
    *pPinDir = PINDIR_OUTPUT;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QueryId(LPWSTR* Id) {
    if (!Id) return E_POINTER;
    const wchar_t* s = L"Capture";
    size_t bytes = (wcslen(s) + 1) * sizeof(wchar_t);
    *Id = (LPWSTR)CoTaskMemAlloc(bytes);
    if (!*Id) return E_OUTOFMEMORY;
    memcpy(*Id, s, bytes);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QueryAccept(const AM_MEDIA_TYPE* pmt) {
    return MatchMediaTypeToMode(pmt, NULL) ? S_OK : S_FALSE;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::EnumMediaTypes(IEnumMediaTypes** ppEnum) {
    if (!ppEnum) return E_POINTER;
    *ppEnum = new EnumMediaTypesImpl(0);
    return *ppEnum ? S_OK : E_OUTOFMEMORY;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::SetFormat(AM_MEDIA_TYPE* pmt) {
    if (!pmt) return E_POINTER;
    OutputMode newMode;
    if (!MatchMediaTypeToMode(pmt, &newMode)) return VFW_E_INVALIDMEDIATYPE;
    EnterCriticalSection(&m_cs);
    if (m_connectedPin) {
        LeaveCriticalSection(&m_cs);
        return VFW_E_WRONG_STATE;
    }
    m_mode = newMode;
    LeaveCriticalSection(&m_cs);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::GetFormat(AM_MEDIA_TYPE** ppmt) {
    if (!ppmt) return E_POINTER;
    EnterCriticalSection(&m_cs);
    *ppmt = AllocMediaTypeFromMode(m_mode);
    LeaveCriticalSection(&m_cs);
    return *ppmt ? S_OK : E_OUTOFMEMORY;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::GetNumberOfCapabilities(int* piCount, int* piSize) {
    if (!piCount || !piSize) return E_POINTER;
    *piCount = kNumModes;
    *piSize = sizeof(VIDEO_STREAM_CONFIG_CAPS);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) {
    if (!ppmt || !pSCC) return E_POINTER;
    if (iIndex < 0 || iIndex >= kNumModes) return S_FALSE;
    const OutputMode& m = kModes[iIndex];
    *ppmt = AllocMediaTypeFromMode(m);
    if (!*ppmt) return E_OUTOFMEMORY;

    VIDEO_STREAM_CONFIG_CAPS* scc = (VIDEO_STREAM_CONFIG_CAPS*)pSCC;
    memset(scc, 0, sizeof(VIDEO_STREAM_CONFIG_CAPS));
    scc->guid = FORMAT_VideoInfo;
    scc->VideoStandard = AnalogVideo_None;
    scc->InputSize.cx = m.width;
    scc->InputSize.cy = m.height;
    scc->MinCroppingSize = scc->InputSize;
    scc->MaxCroppingSize = scc->InputSize;
    scc->CropGranularityX = 1;
    scc->CropGranularityY = 1;
    scc->CropAlignX = 1;
    scc->CropAlignY = 1;
    scc->MinOutputSize = scc->InputSize;
    scc->MaxOutputSize = scc->InputSize;
    scc->OutputGranularityX = 1;
    scc->OutputGranularityY = 1;
    scc->MinFrameInterval = 10000000LL / (LONGLONG)m.fps;
    scc->MaxFrameInterval = 10000000LL / (LONGLONG)m.fps;
    scc->MinBitsPerSecond = (LONG)((uint64_t)(*ppmt)->lSampleSize * 8ULL * (uint64_t)m.fps);
    scc->MaxBitsPerSecond = scc->MinBitsPerSecond;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::Get(
    REFGUID guidPropSet, DWORD dwPropID, LPVOID, DWORD, LPVOID pPropData, DWORD cbPropData, DWORD* pcbReturned
) {
    if (guidPropSet != AMPROPSETID_Pin) return E_PROP_SET_UNSUPPORTED;
    if (dwPropID != AMPROPERTY_PIN_CATEGORY) return E_PROP_ID_UNSUPPORTED;
    if (pcbReturned) *pcbReturned = sizeof(GUID);
    if (!pPropData || cbPropData < sizeof(GUID)) return E_POINTER;
    *(GUID*)pPropData = PIN_CATEGORY_CAPTURE;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE PSEyeVcamPin::QuerySupported(REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport) {
    if (guidPropSet != AMPROPSETID_Pin) return E_PROP_SET_UNSUPPORTED;
    if (dwPropID != AMPROPERTY_PIN_CATEGORY) return E_PROP_ID_UNSUPPORTED;
    if (pTypeSupport) *pTypeSupport = KSPROPERTY_SUPPORT_GET;
    return S_OK;
}

void PSEyeVcamPin::OpenShmIfNeeded() {
    if (m_shmView) return;
    if (!m_hShm) {
        m_hShm = OpenFileMappingW(FILE_MAP_READ, FALSE, kShmName);
    }
    if (m_hShm) {
        m_shmView = (uint8_t*)MapViewOfFile(m_hShm, FILE_MAP_READ, 0, 0, kTotalShmSize);
        if (!m_shmView) {
            CloseHandle(m_hShm);
            m_hShm = NULL;
        }
    }
}

void PSEyeVcamPin::CloseShm() {
    if (m_shmView) { UnmapViewOfFile(m_shmView); m_shmView = NULL; }
    if (m_hShm)    { CloseHandle(m_hShm); m_hShm = NULL; }
}

void PSEyeVcamPin::StartStreaming() {
    EnterCriticalSection(&m_cs);
    if (m_hThread || !m_connectedPin || !m_allocator || !m_inputPin) {
        LeaveCriticalSection(&m_cs);
        return;
    }
    m_allocator->Commit();
    ResetEvent(m_hStopEvent);
    m_hThread = CreateThread(NULL, 0, &PSEyeVcamPin::ThreadEntry, this, 0, NULL);
    LeaveCriticalSection(&m_cs);
}

void PSEyeVcamPin::StopStreaming() {
    EnterCriticalSection(&m_cs);
    HANDLE hThread = m_hThread;
    IMemAllocator* alloc = m_allocator;
    m_hThread = NULL;
    LeaveCriticalSection(&m_cs);

    if (m_hStopEvent) SetEvent(m_hStopEvent);
    if (alloc) alloc->Decommit();
    if (hThread) {
        WaitForSingleObject(hThread, 2000);
        CloseHandle(hThread);
    }
}

DWORD WINAPI PSEyeVcamPin::ThreadEntry(LPVOID param) {
    reinterpret_cast<PSEyeVcamPin*>(param)->PushLoop();
    return 0;
}

void PSEyeVcamPin::PushLoop() {
    LARGE_INTEGER freq, tStart, tNow;
    QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&tStart);

    EnterCriticalSection(&m_cs);
    OutputMode mode = m_mode;
    IMemAllocator* alloc = m_allocator;
    IMemInputPin* input = m_inputPin;
    if (alloc) alloc->AddRef();
    if (input) input->AddRef();
    LeaveCriticalSection(&m_cs);

    if (!alloc || !input) {
        if (alloc) alloc->Release();
        if (input) input->Release();
        return;
    }

    const int64_t frameInterval100ns = 10000000LL / (int64_t)mode.fps;
    const uint64_t frameIntervalMs = (uint64_t)(1000.0 / mode.fps);
    uint8_t* placeholder = (uint8_t*)HeapAlloc(GetProcessHeap(), 0, (size_t)mode.width * (size_t)mode.height * 4u);
    uint8_t* localSrc = (uint8_t*)HeapAlloc(GetProcessHeap(), 0, kMaxSlotBytes);
    int64_t frameIndex = 0;

    timeBeginPeriod(1);
    while (WaitForSingleObject(m_hStopEvent, 0) == WAIT_TIMEOUT) {
        IMediaSample* sample = NULL;
        HRESULT hr = alloc->GetBuffer(&sample, NULL, NULL, 0);
        if (FAILED(hr) || !sample) {
            if (WaitForSingleObject(m_hStopEvent, 10) != WAIT_TIMEOUT) break;
            continue;
        }

        BYTE* pDst = NULL;
        hr = sample->GetPointer(&pDst);
        long dstSize = sample->GetSize();

        if (SUCCEEDED(hr) && pDst && dstSize >= 0) {
            OpenShmIfNeeded();
            bool usedShm = false;
            int sw = mode.width, sh = mode.height;
            bool bottomUp = false;

            if (m_shmView && localSrc) {
                const SharedFrameHeader* hdr = (const SharedFrameHeader*)m_shmView;
                uint64_t nowMs = GetTickCount64();
                if (hdr->magic == kShmMagic && hdr->version == kShmVersion && hdr->active == 1 &&
                    hdr->width >= 16 && hdr->width <= kMaxShmWidth &&
                    hdr->height >= 16 && hdr->height <= kMaxShmHeight &&
                    nowMs >= hdr->timestampMs && (nowMs - hdr->timestampMs) < 1500)
                {
                    uint32_t slot = hdr->writeIndex & 1u;
                    sw = (int)hdr->width;
                    sh = (int)hdr->height;
                    bottomUp = (hdr->bottomUp != 0);
                    size_t copyBytes = (size_t)sw * (size_t)sh * 4u;
                    const uint8_t* slotPtr = m_shmView + kHeaderBytes + (size_t)slot * kMaxSlotBytes;
                    memcpy(localSrc, slotPtr, copyBytes);
                    ConvertRGBAToOutput(localSrc, sw, sh, bottomUp, pDst, mode.width, mode.height, mode.fmt);
                    usedShm = true;
                }
            }

            if (!usedShm && placeholder) {
                QueryPerformanceCounter(&tNow);
                double elapsed = (double)(tNow.QuadPart - tStart.QuadPart) / (double)freq.QuadPart;
                FillPlaceholderRGBA(placeholder, mode.width, mode.height, elapsed);
                ConvertRGBAToOutput(placeholder, mode.width, mode.height, false, pDst, mode.width, mode.height, mode.fmt);
            }

            long actualBytes = 0;
            if (mode.fmt == FMT_YUY2) actualBytes = mode.width * mode.height * 2;
            else if (mode.fmt == FMT_NV12) actualBytes = mode.width * mode.height * 3 / 2;
            else actualBytes = ((mode.width * 3 + 3) & ~3) * mode.height;
            sample->SetActualDataLength(actualBytes);

            REFERENCE_TIME rtStart = frameIndex * frameInterval100ns;
            REFERENCE_TIME rtEnd = rtStart + frameInterval100ns;
            sample->SetTime(&rtStart, &rtEnd);
            sample->SetSyncPoint(TRUE);

            input->Receive(sample);
        }

        sample->Release();
        ++frameIndex;

        // Pace output stream to target FPS
        QueryPerformanceCounter(&tNow);
        int64_t elapsedMs = (tNow.QuadPart - tStart.QuadPart) * 1000LL / freq.QuadPart;
        int64_t targetMs = frameIndex * (int64_t)frameIntervalMs;
        int64_t sleepMs = targetMs - elapsedMs;
        if (sleepMs > 1) {
            if (WaitForSingleObject(m_hStopEvent, (DWORD)sleepMs) != WAIT_TIMEOUT) break;
        }
    }
    timeEndPeriod(1);

    if (placeholder) HeapFree(GetProcessHeap(), 0, placeholder);
    if (localSrc) HeapFree(GetProcessHeap(), 0, localSrc);
    CloseShm();
    alloc->Release();
    input->Release();
}

// ---------------------------------------------------------------------------
// IClassFactory
// ---------------------------------------------------------------------------
class ClassFactoryImpl : public IClassFactory {
public:
    ClassFactoryImpl() : m_ref(1) { ModuleAddRef(); }
    ~ClassFactoryImpl() { ModuleRelease(); }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IClassFactory) {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = NULL;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG r = InterlockedDecrement(&m_ref);
        if (r == 0) delete this;
        return r;
    }

    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = NULL;
        if (pUnkOuter != NULL) return CLASS_E_NOAGGREGATION;
        PSEyeVcamFilter* f = new PSEyeVcamFilter();
        if (!f) return E_OUTOFMEMORY;
        HRESULT hr = f->QueryInterface(riid, ppv);
        f->Release();
        return hr;
    }
    HRESULT STDMETHODCALLTYPE LockServer(BOOL fLock) override {
        if (fLock) ModuleAddRef();
        else ModuleRelease();
        return S_OK;
    }

private:
    LONG m_ref;
};

// ---------------------------------------------------------------------------
// Registry helpers (HKLM for system-wide, HKCU for per-user without admin)
// ---------------------------------------------------------------------------
static bool WriteRegString(HKEY root, const wchar_t* subKey, const wchar_t* valName, const wchar_t* data) {
    HKEY hKey = NULL;
    LONG r = RegCreateKeyExW(root, subKey, 0, NULL, REG_OPTION_NON_VOLATILE, KEY_WRITE, NULL, &hKey, NULL);
    if (r != ERROR_SUCCESS) return false;
    DWORD bytes = (DWORD)((wcslen(data) + 1) * sizeof(wchar_t));
    r = RegSetValueExW(hKey, valName, 0, REG_SZ, (const BYTE*)data, bytes);
    RegCloseKey(hKey);
    return r == ERROR_SUCCESS;
}

static bool WriteRegBinary(HKEY root, const wchar_t* subKey, const wchar_t* valName, const BYTE* data, DWORD bytes) {
    HKEY hKey = NULL;
    LONG r = RegCreateKeyExW(root, subKey, 0, NULL, REG_OPTION_NON_VOLATILE, KEY_WRITE, NULL, &hKey, NULL);
    if (r != ERROR_SUCCESS) return false;
    r = RegSetValueExW(hKey, valName, 0, REG_BINARY, data, bytes);
    RegCloseKey(hKey);
    return r == ERROR_SUCCESS;
}

// Standard DirectShow REGFILTER2-serialized FilterData blob (1 output video pin)
static bool WriteFilterData(HKEY root, const wchar_t* instanceKey) {
    struct __attribute__((packed)) FilterDataBlob {
        DWORD dwVersion;      // 2
        DWORD dwMerit;        // MERIT_DO_NOT_USE (0x00200000)
        DWORD cPins;          // 1
        DWORD dwReserved;     // 0
        // Pin descriptor (24 bytes)
        DWORD sigPin;         // '0pi3' = 0x33697030
        DWORD flags;          // REG_PINFLAG_B_OUTPUT (0x08)
        DWORD cInstances;     // 1
        DWORD cTypes;         // 1
        DWORD mediumOffset;   // 0
        DWORD clsCategoryOff; // offset to PIN_CATEGORY_CAPTURE GUID
        // Media type descriptor (16 bytes)
        DWORD sigType;        // '0ty3' = 0x33797430
        DWORD reservedType;   // 0
        DWORD majorOffset;    // offset to MEDIATYPE_Video GUID
        DWORD minorOffset;    // offset to GUID_NULL
        // GUIDs (3 * 16 = 48 bytes)
        GUID pinCategory;
        GUID majorType;
        GUID minorType;
    };
    FilterDataBlob fd;
    memset(&fd, 0, sizeof(fd));
    fd.dwVersion = 2;
    fd.dwMerit = 0x00200000;
    fd.cPins = 1;
    fd.sigPin = 0x33697030;
    fd.flags = 0x00000008; // output pin
    fd.cInstances = 1;
    fd.cTypes = 1;
    fd.clsCategoryOff = (DWORD)offsetof(FilterDataBlob, pinCategory);
    fd.sigType = 0x33797430;
    fd.majorOffset = (DWORD)offsetof(FilterDataBlob, majorType);
    fd.minorOffset = (DWORD)offsetof(FilterDataBlob, minorType);
    fd.pinCategory = PIN_CATEGORY_CAPTURE;
    fd.majorType = MEDIATYPE_Video;
    fd.minorType = GUID_NULL;
    return WriteRegBinary(root, instanceKey, L"FilterData", (const BYTE*)&fd, sizeof(fd));
}

static HRESULT RegisterInHive(HKEY root, const wchar_t* classesPrefix) {
    wchar_t dllPath[MAX_PATH];
    if (!GetModuleFileNameW(g_hModule, dllPath, MAX_PATH)) return E_FAIL;

    wchar_t clsidKey[256], inprocKey[256], catKey[256];
    wsprintfW(clsidKey,  L"%s\\CLSID\\%s", classesPrefix, kClsidStr);
    wsprintfW(inprocKey, L"%s\\CLSID\\%s\\InprocServer32", classesPrefix, kClsidStr);
    wsprintfW(catKey,    L"%s\\CLSID\\%s\\Instance\\%s", classesPrefix, kVidCatStr, kClsidStr);

    if (!WriteRegString(root, clsidKey, NULL, kFilterName)) return E_ACCESSDENIED;
    if (!WriteRegString(root, inprocKey, NULL, dllPath)) return E_ACCESSDENIED;
    if (!WriteRegString(root, inprocKey, L"ThreadingModel", L"Both")) return E_ACCESSDENIED;
    if (!WriteRegString(root, catKey, L"CLSID", kClsidStr)) return E_ACCESSDENIED;
    if (!WriteRegString(root, catKey, L"FriendlyName", kFilterName)) return E_ACCESSDENIED;
    WriteFilterData(root, catKey);
    return S_OK;
}

static HRESULT UnregisterInHive(HKEY root, const wchar_t* classesPrefix) {
    wchar_t clsidKey[256], inprocKey[256], catKey[256];
    wsprintfW(clsidKey,  L"%s\\CLSID\\%s", classesPrefix, kClsidStr);
    wsprintfW(inprocKey, L"%s\\CLSID\\%s\\InprocServer32", classesPrefix, kClsidStr);
    wsprintfW(catKey,    L"%s\\CLSID\\%s\\Instance\\%s", classesPrefix, kVidCatStr, kClsidStr);

    RegDeleteKeyW(root, catKey);
    RegDeleteKeyW(root, inprocKey);
    RegDeleteKeyW(root, clsidKey);
    return S_OK;
}

// ---------------------------------------------------------------------------
// DLL exports
// ---------------------------------------------------------------------------
extern "C" {

BOOL WINAPI DllMain(HINSTANCE hInst, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        g_hModule = hInst;
        DisableThreadLibraryCalls(hInst);
    }
    return TRUE;
}

HRESULT STDAPICALLTYPE DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (rclsid != CLSID_PSEyeVirtualCam) return CLASS_E_CLASSNOTAVAILABLE;
    ClassFactoryImpl* cf = new ClassFactoryImpl();
    if (!cf) return E_OUTOFMEMORY;
    HRESULT hr = cf->QueryInterface(riid, ppv);
    cf->Release();
    return hr;
}

HRESULT STDAPICALLTYPE DllCanUnloadNow() {
    return g_cDllRefs == 0 ? S_OK : S_FALSE;
}

HRESULT STDAPICALLTYPE DllRegisterUser() {
    return RegisterInHive(HKEY_CURRENT_USER, L"Software\\Classes");
}

HRESULT STDAPICALLTYPE DllUnregisterUser() {
    return UnregisterInHive(HKEY_CURRENT_USER, L"Software\\Classes");
}

HRESULT STDAPICALLTYPE DllRegisterServer() {
    // Prefer HKLM (system-wide for sandboxed browsers/Discord/Zoom); fallback to HKCU
    HRESULT hr = RegisterInHive(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Classes");
    if (SUCCEEDED(hr)) return S_OK;
    return RegisterInHive(HKEY_CURRENT_USER, L"Software\\Classes");
}

HRESULT STDAPICALLTYPE DllUnregisterServer() {
    HRESULT hr1 = UnregisterInHive(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Classes");
    HRESULT hr2 = UnregisterInHive(HKEY_CURRENT_USER, L"Software\\Classes");
    return (SUCCEEDED(hr1) || SUCCEEDED(hr2)) ? S_OK : E_FAIL;
}

} // extern "C"
