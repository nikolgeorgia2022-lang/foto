// Рисует значки приложения в PNG без сторонних пакетов: node make-icons.js
// Картинка — рамка фото с горами и солнцем на синем фоне.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'docs', 'icons');
fs.mkdirSync(OUT, { recursive: true });

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Расстояние до скруглённого прямоугольника (центр, полуразмеры, радиус).
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function inTriangle(x, y, a, b, c) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = s([x, y], a, b), d2 = s([x, y], b, c), d3 = s([x, y], c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

// Цвет точки в координатах 0..1. glyph — масштаб рисунка относительно значка.
function sample(u, v, maskable) {
  const bgInside = maskable ? true : sdRoundRect(u, v, 0.5, 0.5, 0.5, 0.5, 0.22) <= 0;
  if (!bgInside) return null;
  // фон — диагональный градиент
  const t = (u + v) / 2;
  let col = [Math.round(0x3a + (0x1f - 0x3a) * t), Math.round(0x7b + (0x4f - 0x7b) * t), Math.round(0xff + (0xd6 - 0xff) * t)];

  const k = maskable ? 0.62 : 0.74;           // у maskable рисунок в безопасной зоне
  const x = (u - 0.5) / k + 0.5, y = (v - 0.5) / k + 0.5;

  const frameOuter = sdRoundRect(x, y, 0.5, 0.5, 0.36, 0.29, 0.07);
  const frameInner = sdRoundRect(x, y, 0.5, 0.5, 0.36 - 0.055, 0.29 - 0.055, 0.03);
  const white = [255, 255, 255];
  if (frameOuter <= 0 && frameInner > 0) return white;          // рамка
  if (frameInner <= 0) {
    if (Math.hypot(x - 0.64, y - 0.39) <= 0.06) return [255, 214, 90]; // солнце
    if (inTriangle(x, y, [0.2, 0.74], [0.42, 0.44], [0.62, 0.74])) return white; // гора
    if (inTriangle(x, y, [0.46, 0.74], [0.63, 0.54], [0.8, 0.74])) return [220, 232, 255];
  }
  return col;
}

function render(size, maskable) {
  const ss = 4;
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, maskable);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      const i = (py * size + px) * 4;
      if (a) { buf[i] = r / a; buf[i + 1] = g / a; buf[i + 2] = b / a; }
      buf[i + 3] = Math.round(255 * a / (ss * ss));
    }
  }
  return png(size, buf);
}

fs.writeFileSync(path.join(OUT, 'icon-192.png'), render(192, false));
fs.writeFileSync(path.join(OUT, 'icon-512.png'), render(512, false));
fs.writeFileSync(path.join(OUT, 'icon-maskable-512.png'), render(512, true));
console.log('Готово:', fs.readdirSync(OUT).join(', '));
