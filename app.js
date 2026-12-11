// app.js
import { RetouchEngine, COLOR_PRESETS } from './retouch-engine.js';

const engine = new RetouchEngine();

// Application State
const state = {
  hasImage: false,
  activeTab: 'skin',
  showOriginal: false,
  showMask: false,
  preset: 'original',
  params: {
    smooth: 45,
    brighten: 15,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    filmLift: 0
  },
  brush: {
    size: 40, // 15..100
    strength: 75, // 20..100
    isDrawing: false,
    currentStroke: null
  }
};

// DOM Elements
const els = {
  inputGallery: document.getElementById('input-gallery'),
  inputCamera: document.getElementById('input-camera'),
  btnPickGallery: document.getElementById('btn-pick-gallery'),
  btnTakePhoto: document.getElementById('btn-take-photo'),
  btnChangePhoto: document.getElementById('btn-change-photo'),
  btnReset: document.getElementById('btn-reset'),
  btnSave: document.getElementById('btn-save'),
  editorActions: document.getElementById('editor-actions'),

  emptyState: document.getElementById('empty-state'),
  canvasWorkspace: document.getElementById('canvas-workspace'),
  canvasWrapper: document.getElementById('canvas-wrapper'),
  previewCanvas: document.getElementById('preview-canvas'),
  overlayCanvas: document.getElementById('overlay-canvas'),

  faceStatusBadge: document.getElementById('face-status-badge'),
  faceStatusText: document.getElementById('face-status-text'),
  beforeIndicator: document.getElementById('before-indicator'),
  btnCompare: document.getElementById('btn-compare'),

  loadingOverlay: document.getElementById('loading-overlay'),
  loadingText: document.getElementById('loading-text'),
  loadingSubtext: document.getElementById('loading-subtext'),

  controlsPanel: document.getElementById('controls-panel'),
  tabButtons: document.querySelectorAll('.tab-btn'),
  tabPanels: {
    skin: document.getElementById('panel-skin'),
    brush: document.getElementById('panel-brush'),
    color: document.getElementById('panel-color')
  },

  // Skin sliders
  sliderSmooth: document.getElementById('slider-smooth'),
  valSmooth: document.getElementById('val-smooth'),
  sliderBrighten: document.getElementById('slider-brighten'),
  valBrighten: document.getElementById('val-brighten'),
  btnToggleMask: document.getElementById('btn-toggle-mask'),

  // Brush controls
  sliderBrushSize: document.getElementById('slider-brush-size'),
  valBrushSize: document.getElementById('val-brush-size'),
  sliderBrushStrength: document.getElementById('slider-brush-strength'),
  valBrushStrength: document.getElementById('val-brush-strength'),
  btnBrushUndo: document.getElementById('btn-brush-undo'),
  btnBrushClear: document.getElementById('btn-brush-clear'),
  brushCountBadge: document.getElementById('brush-count-badge'),

  // Color controls
  presetCards: document.querySelectorAll('.preset-card'),
  sliderBrightness: document.getElementById('slider-brightness'),
  valBrightness: document.getElementById('val-brightness'),
  sliderContrast: document.getElementById('slider-contrast'),
  valContrast: document.getElementById('val-contrast'),
  sliderSaturation: document.getElementById('slider-saturation'),
  valSaturation: document.getElementById('val-saturation'),
  sliderWarmth: document.getElementById('slider-warmth'),
  valWarmth: document.getElementById('val-warmth'),

  toast: document.getElementById('toast')
};

// Toast Helper
let toastTimer = null;
function showToast(message, duration = 2600) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, duration);
}

// Loading Overlay Helper
function setLoading(visible, title = 'กำลังประมวลผล...', sub = 'ประมวลผลบนเครื่อง ไม่มีการส่งรูปขึ้นเซิร์ฟเวอร์') {
  els.loadingText.textContent = title;
  els.loadingSubtext.textContent = sub;
  els.loadingOverlay.classList.toggle('hidden', !visible);
}

// Render Scheduling (rAF throttled for butter-smooth slider dragging)
let renderPending = false;
function scheduleRender() {
  if (!state.hasImage || renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    engine.renderPreview(
      els.previewCanvas,
      { ...state.params, showMask: state.showMask },
      state.showOriginal
    );
  });
}

// Sync UI controls with state
function syncUIFromState() {
  els.sliderSmooth.value = state.params.smooth;
  els.valSmooth.textContent = `${state.params.smooth}%`;

  els.sliderBrighten.value = state.params.brighten;
  els.valBrighten.textContent = `${state.params.brighten}%`;

  els.sliderBrightness.value = state.params.brightness;
  els.valBrightness.textContent = state.params.brightness > 0 ? `+${state.params.brightness}` : `${state.params.brightness}`;

  els.sliderContrast.value = state.params.contrast;
  els.valContrast.textContent = state.params.contrast > 0 ? `+${state.params.contrast}` : `${state.params.contrast}`;

  els.sliderSaturation.value = state.params.saturation;
  els.valSaturation.textContent = state.params.saturation > 0 ? `+${state.params.saturation}` : `${state.params.saturation}`;

  els.sliderWarmth.value = state.params.warmth;
  els.valWarmth.textContent = state.params.warmth > 0 ? `+${state.params.warmth}` : `${state.params.warmth}`;

  els.sliderBrushSize.value = state.brush.size;
  els.valBrushSize.textContent = `${state.brush.size}`;

  els.sliderBrushStrength.value = state.brush.strength;
  els.valBrushStrength.textContent = `${state.brush.strength}%`;

  els.btnToggleMask.classList.toggle('active', state.showMask);

  els.presetCards.forEach((card) => {
    card.classList.toggle('active', card.dataset.preset === state.preset);
  });

  updateBrushButtons();
}

function updateBrushButtons() {
  const count = engine.brushStrokes.length;
  els.btnBrushUndo.disabled = count === 0;
  els.btnBrushClear.disabled = count === 0;
  els.brushCountBadge.textContent = `${count}`;
  els.brushCountBadge.classList.toggle('hidden', count === 0);
}

// Resize overlay canvas to match displayed preview canvas CSS box
function syncOverlaySize() {
  const rect = els.previewCanvas.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const dpr = window.devicePixelRatio || 1;
    els.overlayCanvas.width = Math.round(rect.width * dpr);
    els.overlayCanvas.height = Math.round(rect.height * dpr);
  }
}

// Handle Image Upload
async function handleFileSelected(file) {
  if (!file) return;

  setLoading(true, 'กำลังเปิดรูปภาพ...');
  try {
    const info = await engine.loadImageFile(file, (msg) => {
      els.loadingText.textContent = msg;
    });

    state.hasImage = true;
    state.showOriginal = false;
    state.showMask = false;
    state.preset = 'original';

    // Friendly default: if face detected, apply gentle natural smoothing immediately so user sees magic right away!
    state.params = {
      smooth: info.faceCount > 0 ? 40 : 0,
      brighten: info.faceCount > 0 ? 12 : 0,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      warmth: 0,
      filmLift: 0
    };

    els.emptyState.classList.add('hidden');
    els.canvasWorkspace.classList.remove('hidden');
    els.controlsPanel.classList.remove('hidden');
    els.editorActions.classList.remove('hidden');

    // Update face detection status badge
    els.faceStatusBadge.classList.remove('hidden', 'warning');
    if (info.faceCount > 0) {
      els.faceStatusText.textContent = `ตรวจพบ ${info.faceCount} ใบหน้า • เว้นตาและปากอัตโนมัติ`;
    } else if (info.detectionError) {
      els.faceStatusBadge.classList.add('warning');
      els.faceStatusText.textContent = 'โหลด AI ไม่สำเร็จ • ใช้แปรงแตะลบและโทนสีได้';
    } else {
      els.faceStatusBadge.classList.add('warning');
      els.faceStatusText.textContent = 'ไม่พบใบหน้าชัดเจน • ใช้แปรงแตะลบเฉพาะจุดได้';
    }

    syncUIFromState();
    engine.renderPreview(els.previewCanvas, { ...state.params, showMask: false }, false);
    requestAnimationFrame(syncOverlaySize);
  } catch (err) {
    console.error(err);
    showToast('ไม่สามารถเปิดรูปภาพนี้ได้ กรุณาลองรูปอื่น');
  } finally {
    setLoading(false);
  }
}

// File input listeners
els.btnPickGallery.addEventListener('click', () => els.inputGallery.click());
els.btnTakePhoto.addEventListener('click', () => els.inputCamera.click());
els.btnChangePhoto.addEventListener('click', () => els.inputGallery.click());

els.inputGallery.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) handleFileSelected(file);
});

els.inputCamera.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) handleFileSelected(file);
});

// Drag & Drop support for Desktop testing
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file && file.type.startsWith('image/')) {
    handleFileSelected(file);
  }
});

// Tab Switching
function switchTab(tabName) {
  state.activeTab = tabName;
  els.tabButtons.forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  Object.entries(els.tabPanels).forEach(([key, panel]) => {
    panel.classList.toggle('active', key === tabName);
  });

  const isBrush = tabName === 'brush';
  els.canvasWrapper.classList.toggle('brush-active', isBrush);

  if (tabName !== 'skin' && state.showMask) {
    state.showMask = false;
    els.btnToggleMask.classList.remove('active');
    scheduleRender();
  }

  if (isBrush) {
    syncOverlaySize();
  }
}

els.tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// Skin Sliders
els.sliderSmooth.addEventListener('input', (e) => {
  state.params.smooth = Number(e.target.value);
  els.valSmooth.textContent = `${state.params.smooth}%`;
  scheduleRender();
});

els.sliderBrighten.addEventListener('input', (e) => {
  state.params.brighten = Number(e.target.value);
  els.valBrighten.textContent = `${state.params.brighten}%`;
  scheduleRender();
});

els.btnToggleMask.addEventListener('click', () => {
  if (engine.faceLandmarks.length === 0) {
    showToast('ยังไม่มีตำแหน่งใบหน้าในรูปนี้');
    return;
  }
  state.showMask = !state.showMask;
  els.btnToggleMask.classList.toggle('active', state.showMask);
  scheduleRender();
});

// Color Presets
els.presetCards.forEach((card) => {
  card.addEventListener('click', () => {
    const key = card.dataset.preset;
    const preset = COLOR_PRESETS[key];
    if (!preset) return;
    state.preset = key;
    state.params.brightness = preset.brightness;
    state.params.contrast = preset.contrast;
    state.params.saturation = preset.saturation;
    state.params.warmth = preset.warmth;
    state.params.filmLift = preset.filmLift;
    syncUIFromState();
    scheduleRender();
  });
});

// Color Fine-tune Sliders
function bindToneSlider(inputEl, valEl, paramKey) {
  inputEl.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    state.params[paramKey] = val;
    valEl.textContent = val > 0 ? `+${val}` : `${val}`;
    scheduleRender();
  });
}

bindToneSlider(els.sliderBrightness, els.valBrightness, 'brightness');
bindToneSlider(els.sliderContrast, els.valContrast, 'contrast');
bindToneSlider(els.sliderSaturation, els.valSaturation, 'saturation');
bindToneSlider(els.sliderWarmth, els.valWarmth, 'warmth');

// Before / After Press & Hold
function startCompare(e) {
  e.preventDefault();
  if (!state.hasImage) return;
  state.showOriginal = true;
  els.btnCompare.classList.add('pressing');
  els.beforeIndicator.classList.remove('hidden');
  scheduleRender();
}

function endCompare() {
  if (!state.showOriginal) return;
  state.showOriginal = false;
  els.btnCompare.classList.remove('pressing');
  els.beforeIndicator.classList.add('hidden');
  scheduleRender();
}

els.btnCompare.addEventListener('pointerdown', startCompare);
els.btnCompare.addEventListener('pointerup', endCompare);
els.btnCompare.addEventListener('pointerleave', endCompare);
els.btnCompare.addEventListener('pointercancel', endCompare);

// Reset All
els.btnReset.addEventListener('click', () => {
  if (!state.hasImage) return;
  state.preset = 'original';
  state.showMask = false;
  state.params = {
    smooth: 0,
    brighten: 0,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    filmLift: 0
  };
  engine.clearBrushStrokes();
  syncUIFromState();
  scheduleRender();
  showToast('รีเซ็ตการปรับแต่งทั้งหมดแล้ว');
});

// Manual Touch-up Brush Controls
els.sliderBrushSize.addEventListener('input', (e) => {
  state.brush.size = Number(e.target.value);
  els.valBrushSize.textContent = `${state.brush.size}`;
});

els.sliderBrushStrength.addEventListener('input', (e) => {
  state.brush.strength = Number(e.target.value);
  els.valBrushStrength.textContent = `${state.brush.strength}%`;
});

els.btnBrushUndo.addEventListener('click', () => {
  if (engine.undoBrushStroke()) {
    updateBrushButtons();
    scheduleRender();
    showToast('ย้อนกลับรอยแปรงล่าสุดแล้ว', 1600);
  }
});

els.btnBrushClear.addEventListener('click', () => {
  engine.clearBrushStrokes();
  updateBrushButtons();
  scheduleRender();
  showToast('ล้างรอยแปรงทั้งหมดแล้ว', 1600);
});

// Brush Drawing on Overlay Canvas
function getNormalizedPoint(e) {
  const rect = els.previewCanvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    cssX: e.clientX - rect.left,
    cssY: e.clientY - rect.top,
    rect
  };
}

function drawBrushOverlay(cssX, cssY, rect, isPainting) {
  const ctx = els.overlayCanvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  ctx.clearRect(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);

  const radiusNorm = state.brush.size / 1000; // 0.015 .. 0.10 of max dimension
  const cssRadius = radiusNorm * Math.max(rect.width, rect.height);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.beginPath();
  ctx.arc(cssX, cssY, cssRadius, 0, Math.PI * 2);
  ctx.fillStyle = isPainting ? 'rgba(243, 156, 126, 0.28)' : 'rgba(255, 255, 255, 0.12)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = isPainting ? '#f39c7e' : 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
  ctx.restore();
}

function clearBrushOverlay() {
  const ctx = els.overlayCanvas.getContext('2d');
  ctx.clearRect(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
}

els.overlayCanvas.addEventListener('pointerdown', (e) => {
  if (state.activeTab !== 'brush' || !state.hasImage) return;
  e.preventDefault();
  els.overlayCanvas.setPointerCapture(e.pointerId);
  syncOverlaySize();

  const pt = getNormalizedPoint(e);
  state.brush.isDrawing = true;
  state.brush.currentStroke = {
    points: [{ x: pt.x, y: pt.y }],
    radiusNorm: state.brush.size / 1000,
    strength: state.brush.strength / 100
  };
  drawBrushOverlay(pt.cssX, pt.cssY, pt.rect, true);
});

els.overlayCanvas.addEventListener('pointermove', (e) => {
  if (state.activeTab !== 'brush' || !state.hasImage) return;
  const pt = getNormalizedPoint(e);

  if (!state.brush.isDrawing || !state.brush.currentStroke) {
    // Show hover cursor on desktop
    if (e.pointerType === 'mouse') {
      syncOverlaySize();
      drawBrushOverlay(pt.cssX, pt.cssY, pt.rect, false);
    }
    return;
  }

  e.preventDefault();
  const pts = state.brush.currentStroke.points;
  const last = pts[pts.length - 1];
  if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.004) {
    pts.push({ x: pt.x, y: pt.y });
  }
  drawBrushOverlay(pt.cssX, pt.cssY, pt.rect, true);
});

function finishBrushStroke() {
  if (!state.brush.isDrawing || !state.brush.currentStroke) return;
  state.brush.isDrawing = false;
  engine.addBrushStroke(state.brush.currentStroke);
  state.brush.currentStroke = null;
  clearBrushOverlay();
  updateBrushButtons();
  scheduleRender();
}

els.overlayCanvas.addEventListener('pointerup', finishBrushStroke);
els.overlayCanvas.addEventListener('pointercancel', finishBrushStroke);
els.overlayCanvas.addEventListener('pointerleave', () => {
  if (!state.brush.isDrawing) clearBrushOverlay();
});

window.addEventListener('resize', () => {
  if (state.hasImage) syncOverlaySize();
});

// High-Res Export & Web Share API
els.btnSave.addEventListener('click', async () => {
  if (!state.hasImage) return;

  setLoading(true, 'กำลังเตรียมบันทึกรูปภาพความละเอียดสูง...');
  try {
    const blob = await engine.exportHighResBlob(state.params, (msg) => {
      els.loadingText.textContent = msg;
    });

    const timestamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
    const fileName = `family-retouch-${timestamp}.jpg`;
    const file = new File([blob], fileName, { type: 'image/jpeg' });

    // Try Web Share API on iPhone / Android first if supported
    if (
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      setLoading(false);
      try {
        await navigator.share({
          files: [file],
          title: 'แต่งรูปครอบครัว',
          text: 'รูปภาพที่แต่งเสร็จแล้ว'
        });
        showToast('แชร์ / บันทึกรูปภาพเรียบร้อยแล้ว');
        return;
      } catch (shareErr) {
        // If user cancelled share sheet, don't force download
        if (shareErr && shareErr.name === 'AbortError') {
          return;
        }
        // Otherwise fall back to direct download below
      }
    }

    // Standard direct download fallback
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('ดาวน์โหลดรูปภาพคุณภาพสูงเรียบร้อยแล้ว');
  } catch (err) {
    console.error('Export failed:', err);
    showToast('เกิดข้อผิดพลาดในการบันทึกรูปภาพ');
  } finally {
    setLoading(false);
  }
});

// Register Service Worker for PWA support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration skipped:', err);
    });
  });
}
