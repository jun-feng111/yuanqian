// 纯 Node（内置 zlib）生成 PWA 图标 icon-192.png / icon-512.png
// 暖奶油珊瑚圆角底 + 一大一小相依的双爱心（代表两个人）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/assets');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function writePng(file, width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(file, png);
}

// 隐式心形方程：(x^2 + y^2 - 1)^3 - x^2 * y^3 <= 0（y 向上为正），返回像素级距离估计
function heartDistPx(px, py, cx, cy, size) {
  const x = (px - cx) / size;
  const y = -(py - cy) / size;
  const a = x * x + y * y - 1;
  const f = a * a * a - x * x * y * y * y;
  const dfx = 6 * a * a * x - 2 * x * y * y * y;
  const dfy = 6 * a * a * y - 3 * x * x * y * y;
  const g = Math.hypot(dfx, dfy) || 1e-6;
  return (f / g) * size;
}
function roundRectSdf(px, py, halfW, halfH, r) {
  const qx = Math.abs(px) - (halfW - r);
  const qy = Math.abs(py) - (halfH - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 3; // 3x 超采样抗锯齿
  const half = size / 2;
  const bgR = size * 0.455;
  const cornerR = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, aSum = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          const dBg = roundRectSdf(px - half, py - half, bgR, bgR, cornerR);
          // 满铺不透明暖色底（兼容 any 与 maskable 裁切，不露透明角）
          let alpha = 1;
          // 背景色：柔和暖白到奶油桃渐变
          const t = Math.max(0, Math.min(1, py / size));
          let cr = 255 * (1 - t) + 250 * t;
          let cg = 247 * (1 - t) + 226 * t;
          let cb = 239 * (1 - t) + 214 * t;

          // 柔光圆晕
          const glowD = Math.hypot(px - size * 0.3, py - size * 0.28) / (size * 0.42);
          if (glowD < 1) {
            const gk = (1 - glowD) * 0.65;
            cr = cr * (1 - gk) + 255 * gk;
            cg = cg * (1 - gk) + 255 * gk;
            cb = cb * (1 - gk) + 255 * gk;
          }

          // 主心下方柔和投影（椭圆羽化）
          const shX = (px - size * 0.5) / (size * 0.29);
          const shY = (py - size * 0.815) / (size * 0.048);
          const shD = shX * shX + shY * shY;
          if (shD < 1.8) {
            const sk = Math.exp(-shD * 2.2) * 0.22;
            cr *= (1 - sk); cg *= (1 - sk * 1.05); cb *= (1 - sk * 1.1);
          }

          // 一颗饱满大爱心居中，右上一点小奶油星芒点缀（干净清晰，一眼记住）
          const hDist = heartDistPx(px, py, size * 0.5, size * 0.53, size * 0.29);
          const hAlpha = Math.max(0, Math.min(1, 0.5 - hDist));
          if (hAlpha > 0) {
            const ht = Math.max(0, Math.min(1, (py - size * 0.27) / (size * 0.52)));
            const hr = 233 * (1 - ht) + 198 * ht;
            const hg = 118 * (1 - ht) + 76 * ht;
            const hb = 104 * (1 - ht) + 65 * ht;
            cr = cr * (1 - hAlpha) + hr * hAlpha;
            cg = cg * (1 - hAlpha) + hg * hAlpha;
            cb = cb * (1 - hAlpha) + hb * hAlpha;
          }
          // 爱心左上柔润高光（裁剪在心形内）
          if (hDist < 0) {
            const specD = Math.hypot((px - size * 0.375) / (size * 0.042), (py - size * 0.405) / (size * 0.03));
            if (specD < 1.2) {
              const sa = Math.max(0, 1 - specD / 1.2) * 0.5 * Math.min(1, -hDist / 3);
              cr += (255 - cr) * sa; cg += (248 - cg) * sa; cb += (245 - cb) * sa;
            }
          }
          // 右上小圆点与四角星芒（玫瑰金）
          const sparkX = size * 0.785, sparkY = size * 0.245;
          const sdx = Math.abs(px - sparkX), sdy = Math.abs(py - sparkY);
          const starR = size * 0.042;
          const crossD = Math.min(Math.hypot(sdx, sdy * 0.22), Math.hypot(sdx * 0.22, sdy)) - starR * 0.14;
          const sAlpha = Math.max(0, Math.min(1, 0.8 - crossD));
          if (sAlpha > 0) {
            cr = cr * (1 - sAlpha) + 226 * sAlpha;
            cg = cg * (1 - sAlpha) + 176 * sAlpha;
            cb = cb * (1 - sAlpha) + 104 * sAlpha;
          }
          const dotD = Math.hypot(px - size * 0.69, py - size * 0.305) - size * 0.016;
          const dotA = Math.max(0, Math.min(1, 0.6 - dotD));
          if (dotA > 0) {
            cr = cr * (1 - dotA) + 226 * dotA;
            cg = cg * (1 - dotA) + 176 * dotA;
            cb = cb * (1 - dotA) + 104 * dotA;
          }
          r += cr * alpha;
          g += cg * alpha;
          b += cb * alpha;
          aSum += alpha;
        }
      }
      const samples = ss * ss;
      const avgA = aSum / samples;
      const idx = (y * size + x) * 4;
      // 非预乘色还原
      rgba[idx] = avgA > 0 ? Math.round(Math.min(255, (r / samples) / avgA)) : 255;
      rgba[idx + 1] = avgA > 0 ? Math.round(Math.min(255, (g / samples) / avgA)) : 247;
      rgba[idx + 2] = avgA > 0 ? Math.round(Math.min(255, (b / samples) / avgA)) : 239;
      rgba[idx + 3] = Math.round(avgA * 255);
    }
  }
  writePng(path.join(outDir, 'icon-' + size + '.png'), size, size, rgba);
  console.log('生成 icon-' + size + '.png');
}

renderIcon(192);
renderIcon(512);
