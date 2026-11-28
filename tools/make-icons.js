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

// Цвет точки в координатах 0..1: сердце.
// Обычный значок — само сердце на прозрачном фоне (так его покажут
// рабочие столы, которые не обрезают значки). Maskable — сердце на светло-
// розовом фоне внутри безопасной зоны: Android обрежет фон кругом или
// скруглённым квадратом по своей теме, а сердце останется целым.
function sample(u, v, maskable) {
  const s = maskable ? 3.3 : 2.42;            // во сколько раз уменьшить сердце
  const X = (u - 0.5) * s;
  const Y = -(v - 0.5) * s + 0.12;            // сердце выше середины — поднимаем
  const q = X * X + Y * Y - 1;
  const inHeart = q * q * q - X * X * Y * Y * Y <= 0;

  if (inHeart) {
    // сверху светлее, снизу насыщеннее
    const t = Math.min(1, Math.max(0, (1.25 - Y) / 2.3));
    let col = [
      0xff + (0xd8 - 0xff) * t,
      0x6f + (0x1b - 0x6f) * t,
      0x91 + (0x55 - 0x91) * t,
    ];
    // блик в левой верхней доле
    const hx = (X + 0.55) / 0.26, hy = (Y - 0.62) / 0.16;
    if (hx * hx + hy * hy <= 1) col = col.map((c) => c + (255 - c) * 0.45);
    return col.map(Math.round);
  }
  return maskable ? [0xff, 0xe4, 0xec] : null;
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
