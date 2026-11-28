'use strict';

// Важные фото: до 10 картинок, которые живут только в этом телефоне.
// Хранилище — IndexedDB браузера: оригинал и маленькое превью для сетки.

const MAX_PHOTOS = 10;
const THUMB_SIZE = 360;

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const emptyBox = $('empty');
const countEl = $('count');
const addBtn = $('addBtn');
const picker = $('picker');
const viewer = $('viewer');
const stage = $('stage');
const fullImg = $('full');
const posEl = $('pos');

let photos = [];           // [{id, order, full: Blob, thumb: Blob}]
let thumbUrls = new Map(); // id -> objectURL превью

/* ---------- хранилище ---------- */

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('vazhnye-foto', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('photos', mode);
    const result = fn(t.objectStore('photos'));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const loadAll = () => tx('readonly', (s) => s.getAll());
const savePhoto = (p) => tx('readwrite', (s) => s.put(p));
const removePhoto = (id) => tx('readwrite', (s) => s.delete(id));

/* ---------- превью ---------- */

async function decode(file) {
  // createImageBitmap учитывает поворот из EXIF; запасной путь — через <img>.
  try {
    return await createImageBitmap(file);
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

async function makeThumb(file) {
  const src = await decode(file);
  const w = src.width, h = src.height;
  const side = Math.min(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = THUMB_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE);
  if (src.close) src.close();
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

/* ---------- сетка ---------- */

function render() {
  for (const [id, url] of thumbUrls) {
    if (!photos.some((p) => p.id === id)) {
      URL.revokeObjectURL(url);
      thumbUrls.delete(id);
    }
  }
  // textContent + append, а не replaceChildren: того нет в Chrome до 86.
  grid.textContent = '';
  grid.append(...photos.map((p, i) => {
    let url = thumbUrls.get(p.id);
    if (!url) {
      url = URL.createObjectURL(p.thumb);
      thumbUrls.set(p.id, url);
    }
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.setAttribute('aria-label', `Фото ${i + 1}`);
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    btn.append(img);
    btn.addEventListener('click', () => openViewer(i));
    li.append(btn);
    return li;
  }));
  emptyBox.hidden = photos.length > 0;
  countEl.textContent = photos.length ? `${photos.length} / ${MAX_PHOTOS}` : '';
  addBtn.disabled = photos.length >= MAX_PHOTOS;
}

async function refresh() {
  photos = (await loadAll()).sort((a, b) => a.order - b.order);
  render();
}

/* ---------- добавление ---------- */

function pick() {
  if (photos.length >= MAX_PHOTOS) {
    toast(`Уже ${MAX_PHOTOS} фото — сначала уберите лишнее.`);
    return;
  }
  picker.value = '';
  picker.click();
}

picker.addEventListener('change', async () => {
  const free = MAX_PHOTOS - photos.length;
  const files = [...picker.files].filter((f) => f.type.startsWith('image/') || f.type === '');
  if (!files.length) return;
  const taken = files.slice(0, free);
  let failed = 0;
  const base = Date.now();
  for (let i = 0; i < taken.length; i++) {
    try {
      const thumb = await makeThumb(taken[i]);
      await savePhoto({
        id: `${base}-${i}-${Math.random().toString(36).slice(2, 8)}`,
        order: base + i,
        full: taken[i],
        thumb,
      });
    } catch {
      failed++;
    }
  }
  // Просим браузер не вычищать хранилище при нехватке места.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await refresh();
  const msgs = [];
  if (files.length > free) msgs.push(`Добавлено ${free} из ${files.length}: больше ${MAX_PHOTOS} не помещается.`);
  if (failed) msgs.push(`Не удалось открыть файлов: ${failed}.`);
  if (msgs.length) toast(msgs.join(' '));
});

addBtn.addEventListener('click', pick);
$('emptyAdd').addEventListener('click', pick);

/* ---------- просмотр во весь экран ---------- */

let index = 0;
let fullUrl = null;
let scale = 1, tx0 = 0, ty0 = 0;     // увеличение и сдвиг картинки
let swipeX = 0, swipeY = 0;          // перетаскивание без увеличения
let animating = false;

function applyTransform(withTransition) {
  fullImg.style.transition = withTransition ? 'transform .22s ease-out' : 'none';
  fullImg.style.transform =
    `translate(${tx0 + swipeX}px, ${ty0 + swipeY}px) scale(${scale})`;
  const fade = Math.min(Math.max(swipeY, 0) / 400, 0.6);
  viewer.style.background = `rgba(0,0,0,${1 - fade})`;
}

function resetZoom() {
  scale = 1; tx0 = 0; ty0 = 0; swipeX = 0; swipeY = 0;
}

function clampPan() {
  const maxX = Math.max(0, (fullImg.offsetWidth * scale - stage.clientWidth) / 2);
  const maxY = Math.max(0, (fullImg.offsetHeight * scale - stage.clientHeight) / 2);
  tx0 = Math.min(maxX, Math.max(-maxX, tx0));
  ty0 = Math.min(maxY, Math.max(-maxY, ty0));
}

function showPhoto(i) {
  index = i;
  const old = fullUrl;
  fullUrl = URL.createObjectURL(photos[i].full);
  fullImg.src = fullUrl;
  if (old) fullImg.decode().catch(() => {}).finally(() => URL.revokeObjectURL(old));
  posEl.textContent = `${i + 1} / ${photos.length}`;
  resetZoom();
  applyTransform(false);
}

function openViewer(i) {
  viewer.hidden = false;
  viewer.classList.remove('chrome-hidden');
  showPhoto(i);
  history.pushState({ viewer: true }, '');
}

function hideViewer() {
  viewer.hidden = true;
  fullImg.removeAttribute('src');
  if (fullUrl) { URL.revokeObjectURL(fullUrl); fullUrl = null; }
}

// Кнопка «Назад» телефона закрывает просмотр, а не приложение.
function closeViewer() {
  if (history.state && history.state.viewer) history.back();
  else hideViewer();
}
window.addEventListener('popstate', () => { if (!viewer.hidden) hideViewer(); });

$('closeBtn').addEventListener('click', closeViewer);

$('delBtn').addEventListener('click', async () => {
  if (!confirm('Убрать это фото из набора? В галерее телефона оно останется.')) return;
  await removePhoto(photos[index].id);
  await refresh();
  if (!photos.length) closeViewer();
  else showPhoto(Math.min(index, photos.length - 1));
});

// Листание с анимацией: уводим картинку за край, подменяем, въезжаем с другого.
function go(dir) {
  const next = index + dir;
  if (next < 0 || next >= photos.length) {
    swipeX = 0; swipeY = 0;
    applyTransform(true);
    return;
  }
  animating = true;
  const W = stage.clientWidth;
  swipeX = -dir * W;
  applyTransform(true);
  setTimeout(() => {
    showPhoto(next);
    swipeX = dir * W;
    applyTransform(false);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      swipeX = 0;
      applyTransform(true);
      setTimeout(() => { animating = false; }, 230);
    }));
  }, 200);
}

/* ---------- жесты ---------- */

const pointers = new Map();
let pinch = null;       // {d0, s0, px, py}
let drag = null;        // {x, y, startX, startY, axis, t, moved}
let lastTap = 0;
let tapTimer = null;

const center = () => {
  const r = stage.getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
};

function startPinch() {
  const [a, b] = [...pointers.values()];
  const { cx, cy } = center();
  const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
  pinch = {
    d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    s0: scale,
    // точка картинки под пальцами — она должна остаться под ними
    px: (mx - tx0) / scale,
    py: (my - ty0) / scale,
  };
  swipeX = swipeY = 0;
  drag = null;
}

stage.addEventListener('pointerdown', (e) => {
  if (animating) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) startPinch();
  else if (pointers.size === 1) {
    drag = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY,
             axis: null, t: performance.now(), moved: false };
  }
});

stage.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  p.x = e.clientX; p.y = e.clientY;

  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const { cx, cy } = center();
    const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    scale = Math.min(5, Math.max(1, pinch.s0 * d / pinch.d0));
    tx0 = mx - pinch.px * scale;
    ty0 = my - pinch.py * scale;
    clampPan();
    applyTransform(false);
    return;
  }

  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  const totalX = e.clientX - drag.startX, totalY = e.clientY - drag.startY;
  if (Math.hypot(totalX, totalY) > 8) drag.moved = true;
  if (!drag.moved) return;

  if (scale > 1) {
    tx0 += dx; ty0 += dy;
    clampPan();
  } else {
    if (!drag.axis) drag.axis = Math.abs(totalX) > Math.abs(totalY) ? 'x' : 'y';
    if (drag.axis === 'x') swipeX = totalX;
    else swipeY = Math.max(0, totalY);
  }
  applyTransform(false);
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);

  if (pinch) {
    if (pointers.size < 2) {
      pinch = null;
      if (scale < 1.05) { resetZoom(); applyTransform(true); }
      // оставшийся палец продолжает двигать картинку
      if (pointers.size === 1) {
        const [q] = [...pointers.values()];
        drag = { x: q.x, y: q.y, startX: q.x, startY: q.y, axis: null, t: performance.now(), moved: true };
      }
    }
    return;
  }
  if (!drag || pointers.size) return;
  const d = drag;
  drag = null;

  if (!d.moved) { handleTap(e.clientX, e.clientY); return; }
  if (scale > 1) return;

  const dt = Math.max(1, performance.now() - d.t);
  const W = stage.clientWidth;
  if (d.axis === 'x') {
    const fast = Math.abs(swipeX) / dt > 0.5;
    if (Math.abs(swipeX) > W * 0.2 || (fast && Math.abs(swipeX) > 30)) go(swipeX < 0 ? 1 : -1);
    else { swipeX = 0; applyTransform(true); }
  } else if (d.axis === 'y') {
    if (swipeY > 120) closeViewer();
    else { swipeY = 0; applyTransform(true); }
  }
}
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);

// Одно касание — спрятать или показать кнопки; двойное — увеличить в этой точке.
function handleTap(x, y) {
  const now = performance.now();
  if (now - lastTap < 300) {
    clearTimeout(tapTimer);
    lastTap = 0;
    if (scale > 1) resetZoom();
    else {
      const { cx, cy } = center();
      const s = 2.5;
      tx0 = -(x - cx) * (s - 1);
      ty0 = -(y - cy) * (s - 1);
      scale = s;
      clampPan();
    }
    applyTransform(true);
    return;
  }
  lastTap = now;
  tapTimer = setTimeout(() => viewer.classList.toggle('chrome-hidden'), 300);
}

// Колёсико и стрелки — для проверки на компьютере.
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  scale = Math.min(5, Math.max(1, scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
  if (scale === 1) resetZoom();
  clampPan();
  applyTransform(false);
}, { passive: false });

document.addEventListener('keydown', (e) => {
  if (viewer.hidden || animating) return;
  if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'Escape') closeViewer();
});

window.addEventListener('resize', () => {
  if (!viewer.hidden) { resetZoom(); applyTransform(false); }
});

/* ---------- прочее ---------- */

let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

refresh().catch(() => toast('Не удалось открыть хранилище браузера.'));
