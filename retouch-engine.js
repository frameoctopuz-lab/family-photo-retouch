// retouch-engine.js
// 100% Client-side / On-device Photo Retouch Engine
// Uses MediaPipe Face Landmarker + Edge-Preserving Frequency-Separation Skin Smoothing

const MEDIAPIPE_VERSION = '0.10.18';
const MEDIAPIPE_BUNDLE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`;
const MEDIAPIPE_WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const FACE_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

// Official MediaPipe 468 Face Mesh landmark indices
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109
];

const LEFT_EYE = [
  33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7
];

const RIGHT_EYE = [
  362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382
];

const LEFT_EYEBROW = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const RIGHT_EYEBROW = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];

const LIPS_OUTER = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291,
  375, 321, 405, 314, 17, 84, 181, 91, 146
];

// Nostril regions (kept crisp so nose stays natural)
const LEFT_NOSTRIL = [240, 99, 97, 75, 60, 20, 242];
const RIGHT_NOSTRIL = [460, 328, 326, 305, 290, 250, 462];

export const COLOR_PRESETS = {
  original: {
    name: 'ต้นฉบับ',
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    filmLift: 0
  },
  'natural-glow': {
    name: 'ผิวใสธรรมชาติ',
    brightness: 8,
    contrast: 6,
    saturation: 8,
    warmth: 8,
    filmLift: 0
  },
  'bright-clean': {
    name: 'สว่างคลีน',
    brightness: 16,
    contrast: 10,
    saturation: 4,
    warmth: -6,
    filmLift: 0
  },
  'warm-soft': {
    name: 'โทนอุ่นละมุน',
    brightness: 10,
    contrast: -4,
    saturation: 6,
    warmth: 20,
    filmLift: 8
  },
  'warm-film': {
    name: 'ฟิล์มวินเทจ',
    brightness: 4,
    contrast: 12,
    saturation: -8,
    warmth: 24,
    filmLift: 16
  }
};

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Fast separable 1D box blur on a single-channel Uint8Array (for cross-browser mask feathering).
 * Works identically on iOS Safari, Android Chrome, and Desktop without ctx.filter.
 */
function boxBlurAlpha(src, w, h, radius, passes = 2) {
  if (radius < 1) return src;
  let cur = new Uint8Array(src);
  let tmp = new Uint8Array(w * h);
  const windowSize = radius * 2 + 1;

  for (let p = 0; p < passes; p++) {
    // Horizontal pass
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = cur[row] * (radius + 1);
      for (let x = 1; x <= radius; x++) {
        sum += cur[row + (x < w ? x : w - 1)];
      }
      for (let x = 0; x < w; x++) {
        tmp[row + x] = (sum / windowSize) | 0;
        const left = x - radius;
        const right = x + radius + 1;
        sum -= cur[row + (left < 0 ? 0 : left)];
        sum += cur[row + (right >= w ? w - 1 : right)];
      }
    }
    // Vertical pass
    for (let x = 0; x < w; x++) {
      let sum = tmp[x] * (radius + 1);
      for (let y = 1; y <= radius; y++) {
        sum += tmp[(y < h ? y : h - 1) * w + x];
      }
      for (let y = 0; y < h; y++) {
        cur[y * w + x] = (sum / windowSize) | 0;
        const top = y - radius;
        const bottom = y + radius + 1;
        sum -= tmp[(top < 0 ? 0 : top) * w + x];
        sum += tmp[(bottom >= h ? h - 1 : bottom) * w + x];
      }
    }
  }
  return cur;
}

/**
 * Fast separable 3-channel RGB box blur on RGBA Uint8ClampedArray.
 * Pure JS so it works reliably on all browsers including iOS Safari.
 */
function boxBlurRGB(rgba, w, h, radius, passes = 2) {
  const len = w * h * 4;
  let src = new Uint8ClampedArray(rgba);
  let dst = new Uint8ClampedArray(len);
  if (radius < 1) return src;

  const inv = 1 / (radius * 2 + 1);

  for (let p = 0; p < passes; p++) {
    // Horizontal pass
    for (let y = 0; y < h; y++) {
      const rowStart = y * w * 4;
      let rSum = src[rowStart] * (radius + 1);
      let gSum = src[rowStart + 1] * (radius + 1);
      let bSum = src[rowStart + 2] * (radius + 1);

      for (let x = 1; x <= radius; x++) {
        const cx = x < w ? x : w - 1;
        const idx = rowStart + cx * 4;
        rSum += src[idx];
        gSum += src[idx + 1];
        bSum += src[idx + 2];
      }

      for (let x = 0; x < w; x++) {
        const outIdx = rowStart + x * 4;
        dst[outIdx] = (rSum * inv) | 0;
        dst[outIdx + 1] = (gSum * inv) | 0;
        dst[outIdx + 2] = (bSum * inv) | 0;
        dst[outIdx + 3] = 255;

        const leftX = x - radius;
        const rightX = x + radius + 1;
        const lIdx = rowStart + (leftX < 0 ? 0 : leftX) * 4;
        const rIdx = rowStart + (rightX >= w ? w - 1 : rightX) * 4;

        rSum += src[rIdx] - src[lIdx];
        gSum += src[rIdx + 1] - src[lIdx + 1];
        bSum += src[rIdx + 2] - src[lIdx + 2];
      }
    }

    // Vertical pass
    for (let x = 0; x < w; x++) {
      const colOffset = x * 4;
      let rSum = dst[colOffset] * (radius + 1);
      let gSum = dst[colOffset + 1] * (radius + 1);
      let bSum = dst[colOffset + 2] * (radius + 1);

      for (let y = 1; y <= radius; y++) {
        const cy = y < h ? y : h - 1;
        const idx = (cy * w + x) * 4;
        rSum += dst[idx];
        gSum += dst[idx + 1];
        bSum += dst[idx + 2];
      }

      for (let y = 0; y < h; y++) {
        const outIdx = (y * w + x) * 4;
        src[outIdx] = (rSum * inv) | 0;
        src[outIdx + 1] = (gSum * inv) | 0;
        src[outIdx + 2] = (bSum * inv) | 0;
        src[outIdx + 3] = 255;

        const topY = y - radius;
        const botY = y + radius + 1;
        const tIdx = ((topY < 0 ? 0 : topY) * w + x) * 4;
        const bIdx = ((botY >= h ? h - 1 : botY) * w + x) * 4;

        rSum += dst[bIdx] - dst[tIdx];
        gSum += dst[bIdx + 1] - dst[tIdx + 1];
        bSum += dst[bIdx + 2] - dst[tIdx + 2];
      }
    }
  }
  return src;
}

/**
 * Edge-Preserving Frequency-Separation Skin Smoothing:
 * - Softens wrinkles, fine lines, and uneven blotches
 * - Preserves high-contrast edges (hair, glasses, face contour)
 * - Restores ~28% of ultra-fine micro-texture so skin looks natural, never plastic
 */
function buildSmoothedLayer(origData, w, h) {
  const maxDim = Math.max(w, h);
  const medRadius = Math.max(4, Math.round(maxDim * 0.0115));
  const fineRadius = Math.max(1, Math.round(maxDim * 0.0022));

  const blurMed = boxBlurRGB(origData, w, h, medRadius, 3);
  const blurFine = boxBlurRGB(origData, w, h, fineRadius, 2);

  const out = new Uint8ClampedArray(origData.length);
  const edgeThreshold = 28; // Higher = smoother wrinkles; still protects strong edges
  const invThreshSq = 1 / (edgeThreshold * edgeThreshold);
  const textureRetention = 0.28;

  for (let i = 0; i < origData.length; i += 4) {
    const r0 = origData[i];
    const g0 = origData[i + 1];
    const b0 = origData[i + 2];

    const rm = blurMed[i];
    const gm = blurMed[i + 1];
    const bm = blurMed[i + 2];

    // Luminance difference for edge preservation
    const lum0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
    const lumM = 0.299 * rm + 0.587 * gm + 0.114 * bm;
    const diff = lum0 - lumM;

    // Smooth bilateral-style weight in [0..1]
    const edgeWeight = 1 / (1 + diff * diff * invThreshSq);

    // Fine micro-texture detail
    const dr = (r0 - blurFine[i]) * textureRetention;
    const dg = (g0 - blurFine[i + 1]) * textureRetention;
    const db = (b0 - blurFine[i + 2]) * textureRetention;

    out[i] = clamp255(r0 + (rm - r0) * edgeWeight + dr);
    out[i + 1] = clamp255(g0 + (gm - g0) * edgeWeight + dg);
    out[i + 2] = clamp255(b0 + (bm - b0) * edgeWeight + db);
    out[i + 3] = 255;
  }

  return out;
}

/**
 * Draw a polygon from normalized landmarks, optionally scaled around its centroid.
 */
function traceLandmarkPoly(ctx, landmarks, indices, w, h, scale = 1.0) {
  if (!indices.length) return;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < indices.length; i++) {
    const lm = landmarks[indices[i]];
    if (!lm) continue;
    cx += lm.x * w;
    cy += lm.y * h;
  }
  cx /= indices.length;
  cy /= indices.length;

  ctx.beginPath();
  for (let i = 0; i < indices.length; i++) {
    const lm = landmarks[indices[i]];
    if (!lm) continue;
    const x = cx + (lm.x * w - cx) * scale;
    const y = cy + (lm.y * h - cy) * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Build a feathered alpha mask (Uint8Array of w * h) covering all detected faces
 * while excluding eyes, eyebrows, nostrils, and lips.
 */
function buildFaceMaskAlpha(faceLandmarksList, w, h) {
  const alpha = new Uint8Array(w * h);
  if (!faceLandmarksList || faceLandmarksList.length === 0) return alpha;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });

  let avgFaceWidth = 0;

  // 1. Fill Face Ovals
  ctx.fillStyle = '#ffffff';
  for (const landmarks of faceLandmarksList) {
    traceLandmarkPoly(ctx, landmarks, FACE_OVAL, w, h, 0.99);
    ctx.fill();

    // Estimate face width from left/right cheek landmarks (234 and 454)
    const leftCheek = landmarks[234];
    const rightCheek = landmarks[454];
    if (leftCheek && rightCheek) {
      const dx = (rightCheek.x - leftCheek.x) * w;
      const dy = (rightCheek.y - leftCheek.y) * h;
      avgFaceWidth += Math.hypot(dx, dy);
    }
  }
  avgFaceWidth = avgFaceWidth > 0 ? avgFaceWidth / faceLandmarksList.length : Math.min(w, h) * 0.35;

  // 2. Cut out protected features (Eyes, Eyebrows, Nostrils, Lips)
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000000';

  for (const landmarks of faceLandmarksList) {
    // Eyes (slightly expanded to protect lashes & lid creases)
    traceLandmarkPoly(ctx, landmarks, LEFT_EYE, w, h, 1.25);
    ctx.fill();

    traceLandmarkPoly(ctx, landmarks, RIGHT_EYE, w, h, 1.25);
    ctx.fill();

    // Eyebrows
    traceLandmarkPoly(ctx, landmarks, LEFT_EYEBROW, w, h, 1.18);
    ctx.fill();

    traceLandmarkPoly(ctx, landmarks, RIGHT_EYEBROW, w, h, 1.18);
    ctx.fill();

    // Lips
    traceLandmarkPoly(ctx, landmarks, LIPS_OUTER, w, h, 1.08);
    ctx.fill();

    // Nostrils
    traceLandmarkPoly(ctx, landmarks, LEFT_NOSTRIL, w, h, 1.15);
    ctx.fill();

    traceLandmarkPoly(ctx, landmarks, RIGHT_NOSTRIL, w, h, 1.15);
    ctx.fill();
  }

  const rawData = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0, p = 0; i < rawData.length; i += 4, p++) {
    alpha[p] = rawData[i + 3];
  }

  // Feather edges proportionally to face size
  const featherRadius = Math.max(2, Math.round(avgFaceWidth * 0.045));
  return boxBlurAlpha(alpha, w, h, featherRadius, 2);
}

/**
 * Rasterize normalized brush strokes into an alpha mask (Uint8Array of w * h).
 */
function buildBrushMaskAlpha(strokes, w, h) {
  const alpha = new Uint8Array(w * h);
  if (!strokes || strokes.length === 0) return alpha;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const refDim = Math.max(w, h);

  for (const stroke of strokes) {
    const r = Math.max(6, stroke.radiusNorm * refDim);
    const strength = Math.max(0.1, Math.min(1, stroke.strength));
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    // Interpolate along stroke so fast finger drags remain smooth
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i];
      const p0 = i > 0 ? pts[i - 1] : p1;
      const x0 = p0.x * w;
      const y0 = p0.y * h;
      const x1 = p1.x * w;
      const y1 = p1.y * h;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const step = Math.max(2, r * 0.28);
      const steps = Math.max(1, Math.ceil(dist / step));

      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 1 : s / steps;
        const x = x0 + (x1 - x0) * t;
        const y = y0 + (y1 - y0) * t;

        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(255, 255, 255, ${(strength * 0.65).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(255, 255, 255, ${(strength * 0.35).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const rawData = ctx.getImageData(0, 0, w, h).data;
  for (let i = 0, p = 0; i < rawData.length; i += 4, p++) {
    alpha[p] = rawData[i + 3];
  }
  return alpha;
}

/**
 * Composite retouching (skin smoothing + brightening + brush + color grading)
 * into an output ImageData buffer.
 */
function renderComposite(origData, smoothData, faceMask, brushMask, outData, params) {
  const smoothAmt = params.smooth / 100; // 0..1
  const brightenAmt = params.brighten / 100; // 0..1
  const showMask = Boolean(params.showMask);

  // Color & Tone parameters
  const brightnessOffset = params.brightness * 1.45; // -72..+72
  const contrastFactor = Math.pow((params.contrast + 100) / 100, 1.35);
  const satFactor = 1 + params.saturation / 85;
  const warmth = params.warmth; // -50..+50
  const filmLift = params.filmLift || 0;

  const rWarm = warmth * 0.72;
  const gWarm = warmth * 0.14;
  const bWarm = -warmth * 0.78;

  const hasColorAdj =
    brightnessOffset !== 0 ||
    params.contrast !== 0 ||
    params.saturation !== 0 ||
    warmth !== 0 ||
    filmLift !== 0;

  for (let i = 0, p = 0; i < origData.length; i += 4, p++) {
    let r = origData[i];
    let g = origData[i + 1];
    let b = origData[i + 2];

    const fAlpha = faceMask ? faceMask[p] / 255 : 0;
    const bAlpha = brushMask ? brushMask[p] / 255 : 0;

    // 1. Skin Smoothing (Auto Face Mask + Manual Touch-up Brush)
    const autoBlend = fAlpha * smoothAmt;
    // Combine auto mask and manual brush smoothly without double-clipping
    const totalSmooth = Math.min(1, autoBlend + bAlpha * (1 - autoBlend * 0.5));

    if (totalSmooth > 0.002) {
      r += (smoothData[i] - r) * totalSmooth;
      g += (smoothData[i + 1] - g) * totalSmooth;
      b += (smoothData[i + 2] - b) * totalSmooth;

      // Subtle under-eye / blemish brightening on manual brush strokes
      if (bAlpha > 0.02) {
        const lift = bAlpha * 0.06;
        r += (255 - r) * lift;
        g += (255 - g) * lift;
        b += (255 - b) * lift;
      }
    }

    // 2. Skin Brightening (Natural radiant lift inside face mask)
    if (brightenAmt > 0.002 && fAlpha > 0.002) {
      const bWeight = fAlpha * brightenAmt;
      const lift = bWeight * 0.24;
      r += (255 - r) * lift + bWeight * 4.5;
      g += (255 - g) * lift + bWeight * 2.0;
      b += (255 - b) * lift + bWeight * 0.5;
    }

    // 3. Global Color & Tone Grading
    if (hasColorAdj) {
      // Brightness
      r += brightnessOffset;
      g += brightnessOffset;
      b += brightnessOffset;

      // Contrast around mid-gray (128)
      r = (r - 128) * contrastFactor + 128;
      g = (g - 128) * contrastFactor + 128;
      b = (b - 128) * contrastFactor + 128;

      // Warmth (Color temperature)
      r += rWarm;
      g += gWarm;
      b += bWarm;

      // Saturation
      if (params.saturation !== 0) {
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        r = luma + (r - luma) * satFactor;
        g = luma + (g - luma) * satFactor;
        b = luma + (b - luma) * satFactor;
      }

      // Film shadow lift (gentle matte black lift for warm presets)
      if (filmLift > 0) {
        const liftScale = (255 - filmLift) / 255;
        r = r * liftScale + filmLift;
        g = g * liftScale + filmLift * 0.94;
        b = b * liftScale + filmLift * 0.85;
      }
    }

    // Optional mask overlay preview so user can inspect face/eye/lip protection
    if (showMask && fAlpha > 0.05) {
      const m = fAlpha * 0.38;
      r = r * (1 - m) + 243 * m;
      g = g * (1 - m) + 156 * m;
      b = b * (1 - m) + 126 * m;
    }

    outData[i] = clamp255(r);
    outData[i + 1] = clamp255(g);
    outData[i + 2] = clamp255(b);
    outData[i + 3] = 255;
  }
}

export class RetouchEngine {
  constructor() {
    this.faceLandmarker = null;
    this.modelLoadingPromise = null;

    // Source image bitmap / element for high-res export
    this.sourceImage = null;
    this.origWidth = 0;
    this.origHeight = 0;

    // Preview buffers (max 1280px)
    this.previewWidth = 0;
    this.previewHeight = 0;
    this.previewOrigData = null;
    this.previewSmoothData = null;
    this.previewFaceMask = null;
    this.previewBrushMask = null;
    this.previewOutImageData = null;

    // Detected face landmarks (normalized 0..1)
    this.faceLandmarks = [];

    // Manual brush strokes in normalized coordinates
    this.brushStrokes = [];
  }

  async initFaceLandmarker(onStatus) {
    if (this.faceLandmarker) return this.faceLandmarker;
    if (this.modelLoadingPromise) return this.modelLoadingPromise;

    this.modelLoadingPromise = (async () => {
      if (onStatus) onStatus('กำลังโหลดโมเดล AI จับโครงหน้า...');
      const visionModule = await import(MEDIAPIPE_BUNDLE_URL);
      const { FilesetResolver, FaceLandmarker } = visionModule;

      const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

      const createOptions = (delegate) => ({
        baseOptions: {
          modelAssetPath: FACE_LANDMARKER_MODEL_URL,
          delegate
        },
        runningMode: 'IMAGE',
        numFaces: 15,
        minFaceDetectionConfidence: 0.22,
        minFacePresenceConfidence: 0.22,
        minTrackingConfidence: 0.22,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false
      });

      try {
        this.faceLandmarker = await FaceLandmarker.createFromOptions(
          fileset,
          createOptions('GPU')
        );
      } catch (gpuErr) {
        console.warn('GPU delegate unavailable, falling back to CPU:', gpuErr);
        this.faceLandmarker = await FaceLandmarker.createFromOptions(
          fileset,
          createOptions('CPU')
        );
      }

      return this.faceLandmarker;
    })();

    try {
      return await this.modelLoadingPromise;
    } catch (err) {
      this.modelLoadingPromise = null;
      throw err;
    }
  }

  /**
   * Load an image File into memory, create optimized 1280px preview buffers,
   * and run MediaPipe Face Landmarker.
   */
  async loadImageFile(file, onStatus) {
    if (onStatus) onStatus('กำลังเปิดรูปภาพ...');

    const img = await this._decodeImageFile(file);
    this.sourceImage = img;
    this.origWidth = img.width;
    this.origHeight = img.height;
    this.brushStrokes = [];

    // Compute preview dimensions (max 1280px for smooth mobile real-time editing)
    const MAX_PREVIEW = 1280;
    const scale = Math.min(1, MAX_PREVIEW / Math.max(img.width, img.height));
    this.previewWidth = Math.max(1, Math.round(img.width * scale));
    this.previewHeight = Math.max(1, Math.round(img.height * scale));

    const offCanvas = document.createElement('canvas');
    offCanvas.width = this.previewWidth;
    offCanvas.height = this.previewHeight;
    const ctx = offCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, this.previewWidth, this.previewHeight);

    const imgData = ctx.getImageData(0, 0, this.previewWidth, this.previewHeight);
    this.previewOrigData = new Uint8ClampedArray(imgData.data);
    this.previewOutImageData = ctx.createImageData(this.previewWidth, this.previewHeight);

    // Precompute edge-preserving smoothed layer for instant slider updates
    if (onStatus) onStatus('กำลังเตรียมเลเยอร์เกลี่ยผิว...');
    await this._yieldFrame();
    this.previewSmoothData = buildSmoothedLayer(
      this.previewOrigData,
      this.previewWidth,
      this.previewHeight
    );

    // Run MediaPipe Face Landmarker (Multi-scale & Tiled for group / distant photos)
    this.faceLandmarks = [];
    let detectionError = null;
    try {
      const landmarker = await this.initFaceLandmarker(onStatus);
      this.faceLandmarks = await this._detectFacesMultiScale(
        landmarker,
        img,
        offCanvas,
        onStatus
      );
    } catch (err) {
      console.error('FaceLandmarker error:', err);
      detectionError = err;
    }

    this.previewFaceMask = buildFaceMaskAlpha(
      this.faceLandmarks,
      this.previewWidth,
      this.previewHeight
    );
    this.previewBrushMask = new Uint8Array(this.previewWidth * this.previewHeight);

    return {
      width: this.previewWidth,
      height: this.previewHeight,
      origWidth: this.origWidth,
      origHeight: this.origHeight,
      faceCount: this.faceLandmarks.length,
      detectionError
    };
  }

  /**
   * Multi-scale & overlapping tiled face detection:
   * - Pass 1: Full image (catches close/medium faces)
   * - Pass 2: 2x2 overlapping tiles + center tile (1.67x zoom, catches group photos & medium-far faces)
   * - Pass 3: 3x3 overlapping fine tiles when faces are small or 0 found (2.4x zoom, catches distant/full-body photos)
   */
  async _detectFacesMultiScale(landmarker, sourceImg, fullCanvas, onStatus) {
    const candidates = [];
    const srcW = sourceImg.width;
    const srcH = sourceImg.height;

    const addDetections = (faceList, rx, ry, rw, rh) => {
      if (!faceList || faceList.length === 0) return;
      for (const lm of faceList) {
        const localBox = this._getLandmarkBounds(lm);
        // Check if face touches an interior tile edge (partial/clipped face)
        const clipped =
          (rx > 0.001 && localBox.minX < 0.015) ||
          (rx + rw < 0.999 && localBox.maxX > 0.985) ||
          (ry > 0.001 && localBox.minY < 0.015) ||
          (ry + rh < 0.999 && localBox.maxY > 0.985);

        // Map landmarks back to full-image normalized [0..1] space
        const mapped = new Array(lm.length);
        for (let i = 0; i < lm.length; i++) {
          mapped[i] = {
            x: rx + lm[i].x * rw,
            y: ry + lm[i].y * rh,
            z: (lm[i].z || 0) * rw
          };
        }

        const fullBox = this._getLandmarkBounds(mapped);
        // Prefer unclipped faces; among unclipped, prefer zoomed-in tiles where face is comfortably sized
        const localSpan = Math.max(localBox.w, localBox.h);
        const zoomBonus = localSpan <= 0.65 ? (1 / rw) * 10 : 5;
        const score = (clipped ? 0 : 100) + zoomBonus;

        candidates.push({ landmarks: mapped, box: fullBox, score, clipped });
      }
    };

    // Pass 1: Full frame
    if (onStatus) onStatus('กำลังจับตำแหน่งใบหน้า ดวงตา และริมฝีปาก...');
    await this._yieldFrame();
    const fullRes = landmarker.detect(fullCanvas);
    addDetections(fullRes?.faceLandmarks, 0, 0, 1, 1);

    // Reusable tile canvas for zoomed crops
    const tileCanvas = document.createElement('canvas');
    const tileCtx = tileCanvas.getContext('2d');

    const runTiles = async (tiles, maxTileSide) => {
      for (const [rx, ry, rw, rh] of tiles) {
        const cropW = rw * srcW;
        const cropH = rh * srcH;
        const scale = Math.min(1, maxTileSide / Math.max(cropW, cropH));
        tileCanvas.width = Math.max(64, Math.round(cropW * scale));
        tileCanvas.height = Math.max(64, Math.round(cropH * scale));
        tileCtx.drawImage(
          sourceImg,
          rx * srcW,
          ry * srcH,
          cropW,
          cropH,
          0,
          0,
          tileCanvas.width,
          tileCanvas.height
        );
        const res = landmarker.detect(tileCanvas);
        addDetections(res?.faceLandmarks, rx, ry, rw, rh);
      }
    };

    // Pass 2: 2x2 overlapping tiles + center tile (great for group photos & medium-far shots)
    if (onStatus) onStatus('กำลังสแกนใบหน้าเพิ่มเติมทั่วทั้งภาพ...');
    await this._yieldFrame();
    const pass2Tiles = [
      [0.0, 0.0, 0.6, 0.6],
      [0.4, 0.0, 0.6, 0.6],
      [0.0, 0.4, 0.6, 0.6],
      [0.4, 0.4, 0.6, 0.6],
      [0.2, 0.2, 0.6, 0.6]
    ];
    await runTiles(pass2Tiles, 640);

    let merged = this._deduplicateFaces(candidates);

    // Check if faces are still missing or appear small (distant / full-body / large group photo)
    const maxFaceW = merged.reduce((m, item) => Math.max(m, item.box.w), 0);
    const needsDeepScan = merged.length === 0 || maxFaceW < 0.14;

    if (needsDeepScan) {
      if (onStatus) onStatus('กำลังซูมสแกนใบหน้าระยะไกล...');
      await this._yieldFrame();
      const pass3Tiles = [
        [0.0, 0.0, 0.42, 0.46],
        [0.29, 0.0, 0.42, 0.46],
        [0.58, 0.0, 0.42, 0.46],
        [0.0, 0.27, 0.42, 0.46],
        [0.29, 0.27, 0.42, 0.46],
        [0.58, 0.27, 0.42, 0.46],
        [0.0, 0.54, 0.42, 0.46],
        [0.29, 0.54, 0.42, 0.46],
        [0.58, 0.54, 0.42, 0.46]
      ];
      await runTiles(pass3Tiles, 512);
      merged = this._deduplicateFaces(candidates);
    }

    return merged.map((item) => item.landmarks);
  }

  _getLandmarkBounds(landmarks) {
    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (let i = 0; i < landmarks.length; i++) {
      const p = landmarks[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const w = Math.max(0.0001, maxX - minX);
    const h = Math.max(0.0001, maxY - minY);
    return {
      minX,
      minY,
      maxX,
      maxY,
      w,
      h,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      area: w * h
    };
  }

  _deduplicateFaces(candidates) {
    if (candidates.length <= 1) return candidates;
    const sorted = [...candidates].sort((a, b) => b.score - a.score);
    const kept = [];

    for (const cand of sorted) {
      let isDuplicate = false;
      for (const existing of kept) {
        const b1 = cand.box;
        const b2 = existing.box;

        // Compute IoU
        const ix1 = Math.max(b1.minX, b2.minX);
        const iy1 = Math.max(b1.minY, b2.minY);
        const ix2 = Math.min(b1.maxX, b2.maxX);
        const iy2 = Math.min(b1.maxY, b2.maxY);
        const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
        const union = b1.area + b2.area - inter;
        const iou = union > 0 ? inter / union : 0;

        // Center proximity check (handles slightly shifted crops of the same face)
        const centerDist = Math.hypot(b1.cx - b2.cx, b1.cy - b2.cy);
        const minSize = Math.min(Math.max(b1.w, b1.h), Math.max(b2.w, b2.h));

        if (iou > 0.3 || centerDist < minSize * 0.45) {
          isDuplicate = true;
          break;
        }
      }
      if (!isDuplicate) {
        kept.push(cand);
      }
    }
    return kept;
  }

  async _decodeImageFile(file) {
    // createImageBitmap respects EXIF orientation on modern iOS/Android browsers
    if (typeof createImageBitmap === 'function') {
      try {
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        // Fallback below
      }
    }

    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  _yieldFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  /**
   * Rebuild the preview brush mask from normalized brushStrokes.
   */
  rebuildBrushMask() {
    if (!this.previewWidth || !this.previewHeight) return;
    this.previewBrushMask = buildBrushMaskAlpha(
      this.brushStrokes,
      this.previewWidth,
      this.previewHeight
    );
  }

  addBrushStroke(stroke) {
    this.brushStrokes.push(stroke);
    this.rebuildBrushMask();
  }

  undoBrushStroke() {
    if (this.brushStrokes.length === 0) return false;
    this.brushStrokes.pop();
    this.rebuildBrushMask();
    return true;
  }

  clearBrushStrokes() {
    this.brushStrokes = [];
    this.rebuildBrushMask();
  }

  /**
   * Render current preview to the visible preview <canvas>.
   */
  renderPreview(targetCanvas, params, showOriginal = false) {
    if (!this.previewOrigData) return;

    if (targetCanvas.width !== this.previewWidth || targetCanvas.height !== this.previewHeight) {
      targetCanvas.width = this.previewWidth;
      targetCanvas.height = this.previewHeight;
    }

    const ctx = targetCanvas.getContext('2d');

    if (showOriginal) {
      this.previewOutImageData.data.set(this.previewOrigData);
      ctx.putImageData(this.previewOutImageData, 0, 0);
      return;
    }

    renderComposite(
      this.previewOrigData,
      this.previewSmoothData,
      this.previewFaceMask,
      this.previewBrushMask,
      this.previewOutImageData.data,
      params
    );
    ctx.putImageData(this.previewOutImageData, 0, 0);
  }

  /**
   * High-Resolution Export (up to 2560px) as a high-quality JPEG Blob.
   */
  async exportHighResBlob(params, onStatus) {
    if (!this.sourceImage) throw new Error('ยังไม่ได้เลือกรูปภาพ');

    const MAX_EXPORT = 2560;
    const scale = Math.min(1, MAX_EXPORT / Math.max(this.origWidth, this.origHeight));
    const exportW = Math.max(1, Math.round(this.origWidth * scale));
    const exportH = Math.max(1, Math.round(this.origHeight * scale));

    if (onStatus) onStatus(`กำลังประมวลผลภาพความละเอียดสูง (${exportW}×${exportH})...`);
    await this._yieldFrame();

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = exportW;
    exportCanvas.height = exportH;
    const ctx = exportCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.sourceImage, 0, 0, exportW, exportH);

    const imgData = ctx.getImageData(0, 0, exportW, exportH);
    const origData = new Uint8ClampedArray(imgData.data);

    const needsSmoothing = params.smooth > 0 || this.brushStrokes.length > 0;
    let smoothData = origData;
    if (needsSmoothing) {
      if (onStatus) onStatus('กำลังเกลี่ยผิวความละเอียดสูง...');
      await this._yieldFrame();
      smoothData = buildSmoothedLayer(origData, exportW, exportH);
    }

    const faceMask =
      params.smooth > 0 || params.brighten > 0
        ? buildFaceMaskAlpha(this.faceLandmarks, exportW, exportH)
        : null;

    const brushMask =
      this.brushStrokes.length > 0
        ? buildBrushMaskAlpha(this.brushStrokes, exportW, exportH)
        : null;

    if (onStatus) onStatus('กำลังรวมภาพและปรับโทนสี...');
    await this._yieldFrame();

    renderComposite(
      origData,
      smoothData,
      faceMask,
      brushMask,
      imgData.data,
      { ...params, showMask: false }
    );
    ctx.putImageData(imgData, 0, 0);

    return new Promise((resolve, reject) => {
      exportCanvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('ไม่สามารถสร้างไฟล์รูปภาพได้'));
        },
        'image/jpeg',
        0.93
      );
    });
  }
}
