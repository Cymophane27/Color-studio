/**
 * Offline MediaPipe Selfie Segmentation wrapper for PS3 Eye Color Studio.
 * Lazy-loads local vendor files (/vendor/mediapipe/*) only when AI cutout
 * or Sandevistan clones are active.
 */

(function () {
  const MODEL_URL = "/vendor/mediapipe/selfie_segmenter.tflite";
  const WASM_DIR = "/vendor/mediapipe/wasm";
  const BUNDLE_URL = "/vendor/mediapipe/vision_bundle.mjs";

  // Compact input canvas for real-time 30-60 FPS inference with zero GPU readPixels stall
  const IN_W = 256;
  const IN_H = 192;

  class PSEyeSegmenter {
    constructor(onStatus) {
      this.onStatus = typeof onStatus === "function" ? onStatus : () => {};
      this.status = "idle"; // idle | loading | ready_gpu | ready_cpu | error
      this.errorText = "";
      this.segmenter = null;
      this._initPromise = null;
      this.personMaskIndex = 0;
      this.invertMask = false;
      this._lastTs = 0;

      this._canvas = document.createElement("canvas");
      this._canvas.width = IN_W;
      this._canvas.height = IN_H;
      this._ctx = this._canvas.getContext("2d", { willReadFrequently: false });
      this._imgData = this._ctx.createImageData(IN_W, IN_H);

      this._prevMask = null;
      this._outMask = null;
      this.maskW = 0;
      this.maskH = 0;
      this.maskFrames = 0;
    }

    _setStatus(st, err = "") {
      this.status = st;
      this.errorText = err;
      try {
        this.onStatus(st, err);
      } catch {}
    }

    get isReady() {
      return this.status === "ready_gpu" || this.status === "ready_cpu";
    }

    ensureReady() {
      if (this.isReady) return Promise.resolve(true);
      if (this._initPromise) return this._initPromise;
      this._initPromise = this._init();
      return this._initPromise;
    }

    async _init() {
      this._setStatus("loading");
      try {
        const vision = await import(BUNDLE_URL);
        const { FilesetResolver, ImageSegmenter } = vision;
        const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);

        let delegate = "GPU";
        try {
          this.segmenter = await ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
            runningMode: "VIDEO",
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
        } catch (gpuErr) {
          delegate = "CPU";
          this.segmenter = await ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
            runningMode: "VIDEO",
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
        }

        // Determine foreground (person/selfie) mask index & polarity
        this.personMaskIndex = 0;
        this.invertMask = false;
        try {
          const labels = this.segmenter.getLabels ? this.segmenter.getLabels() : [];
          if (Array.isArray(labels) && labels.length > 0) {
            const lower = labels.map((s) => String(s || "").toLowerCase());
            const pIdx = lower.findIndex((s) => s.includes("selfie") || s.includes("person") || s.includes("foreground"));
            if (pIdx >= 0) {
              this.personMaskIndex = pIdx;
              this.invertMask = false;
            } else if (lower.length >= 2 && lower[0].includes("background")) {
              this.personMaskIndex = 1;
              this.invertMask = false;
            } else if (lower[0].includes("background")) {
              this.personMaskIndex = 0;
              this.invertMask = true;
            }
          }
        } catch {}

        this._setStatus(delegate === "GPU" ? "ready_gpu" : "ready_cpu");
        return true;
      } catch (err) {
        this._initPromise = null;
        this._setStatus("error", err && err.message ? err.message : String(err));
        return false;
      }
    }

    /**
     * Runs real-time segmentation on a raw BGRA camera frame.
     * Returns { data: Uint8Array, width: number, height: number } upright (row 0 = top), or null.
     */
    segmentBGRA(bgraBytes, srcW, srcH, bottomUp) {
      if (!this.isReady || !this.segmenter || !bgraBytes || srcW < 16 || srcH < 16) {
        return null;
      }

      const dst = this._imgData.data;
      const sxStep = srcW / IN_W;
      const syStep = srcH / IN_H;

      for (let y = 0; y < IN_H; y++) {
        const sy = bottomUp
          ? srcH - 1 - Math.min(srcH - 1, (y * syStep) | 0)
          : Math.min(srcH - 1, (y * syStep) | 0);
        const srcRow = sy * srcW * 4;
        const dstRow = y * IN_W * 4;
        for (let x = 0; x < IN_W; x++) {
          const sx = Math.min(srcW - 1, (x * sxStep) | 0);
          const si = srcRow + sx * 4;
          const di = dstRow + x * 4;
          // BGRA -> RGBA
          dst[di] = bgraBytes[si + 2];
          dst[di + 1] = bgraBytes[si + 1];
          dst[di + 2] = bgraBytes[si];
          dst[di + 3] = 255;
        }
      }
      this._ctx.putImageData(this._imgData, 0, 0);

      let ts = Math.round(performance.now());
      if (ts <= this._lastTs) ts = this._lastTs + 1;
      this._lastTs = ts;

      let res = null;
      try {
        res = this.segmenter.segmentForVideo(this._canvas, ts);
        const masks = res && res.confidenceMasks;
        if (!masks || masks.length === 0) return null;

        const idx = masks.length >= 2 ? Math.min(this.personMaskIndex, masks.length - 1) : 0;
        const maskObj = masks[idx];
        const mw = maskObj.width;
        const mh = maskObj.height;
        const floats = maskObj.getAsFloat32Array();
        const len = mw * mh;

        if (!this._prevMask || this._prevMask.length !== len) {
          this._prevMask = new Float32Array(len);
          this._outMask = new Uint8Array(len);
          this.maskW = mw;
          this.maskH = mh;
          for (let i = 0; i < len; i++) {
            const v = this.invertMask ? 1.0 - floats[i] : floats[i];
            const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
            this._prevMask[i] = clamped;
            this._outMask[i] = (clamped * 255) | 0;
          }
        } else {
          // Gentle temporal smoothing reduces edge shimmer
          const prev = this._prevMask;
          const out = this._outMask;
          const inv = this.invertMask;
          for (let i = 0; i < len; i++) {
            const raw = inv ? 1.0 - floats[i] : floats[i];
            const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
            const s = prev[i] * 0.25 + clamped * 0.75;
            prev[i] = s;
            out[i] = (s * 255) | 0;
          }
        }

        this.maskFrames++;
        return { data: this._outMask, width: mw, height: mh };
      } catch (err) {
        return null;
      } finally {
        if (res && typeof res.close === "function") {
          try {
            res.close();
          } catch {}
        }
      }
    }

    getDebugInfo() {
      let minV = 255;
      let maxV = 0;
      if (this._outMask && this._outMask.length > 0) {
        const step = Math.max(1, (this._outMask.length / 512) | 0);
        for (let i = 0; i < this._outMask.length; i += step) {
          const v = this._outMask[i];
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      } else {
        minV = 0;
      }
      return {
        status: this.status,
        errorText: this.errorText,
        maskFrames: this.maskFrames,
        maskW: this.maskW,
        maskH: this.maskH,
        personMaskIndex: this.personMaskIndex,
        invertMask: this.invertMask,
        minV,
        maxV,
      };
    }
  }

  window.PSEyeSegmenter = PSEyeSegmenter;
})();
