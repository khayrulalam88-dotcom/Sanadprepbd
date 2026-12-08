/**
 * Generates deterministic, anti-aliased RGBA PNG icons for Sanad Prep BD PWA:
 * - public/pwa-192x192.png (any)
 * - public/pwa-512x512.png (any)
 * - public/pwa-maskable-512x512.png (maskable with >=18% safe zone padding)
 * - public/apple-touch-icon.png (180x180)
 *
 * Uses pure Node.js built-in zlib so no native image dependencies are needed.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function sdfRoundedRect(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

function blendColor(dst, r, g, b, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  dst[0] = Math.round(dst[0] * inv + r * a);
  dst[1] = Math.round(dst[1] * inv + g * a);
  dst[2] = Math.round(dst[2] * inv + b * a);
  dst[3] = 255;
}

function renderIcon(size, { maskable = false, roundedContainer = true } = {}) {
  const rgba = Buffer.alloc(size * size * 4);

  // Palette matching Sanad Prep BD Brand Navy, Gold & Logo.tsx mark
  const bgNavy = [16, 42, 67]; // #102A43
  const gold = [212, 175, 55]; // #D4AF37
  const amber = [245, 158, 11]; // #F59E0B
  const royalBlue = [37, 99, 235]; // #2563EB
  const warmOrange = [234, 88, 12]; // #EA580C

  // Scale inner logo mark: maskable keeps >= 18% margin on all sides (0.62 inner span)
  const markScale = maskable ? 0.56 : 0.64;
  const markSize = size * markScale;
  const markOffset = (size - markSize) / 2;

  // Normalized 44x44 viewBox coordinates from Logo.tsx scaled to markSize
  const unit = markSize / 44;
  const sqHalf = (17 * unit) / 2;
  const sqRadius = 5.5 * unit;
  const capHalfW = (17 * unit) / 2;
  const capHalfH = (38 * unit) / 2;
  const capRadius = 6.5 * unit;

  const topLeftCx = markOffset + (3 + 8.5) * unit;
  const topLeftCy = markOffset + (3 + 8.5) * unit;
  const botLeftCx = markOffset + (3 + 8.5) * unit;
  const botLeftCy = markOffset + (24 + 8.5) * unit;
  const rightCx = markOffset + (24 + 8.5) * unit;
  const rightCy = markOffset + (3 + 19) * unit;

  const aaWidth = Math.max(1.0, size / 192);
  const outerCorner = roundedContainer && !maskable ? size * 0.21 : 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      // Background alpha (full bleed for maskable / iOS touch icon, smooth rounded icon for 'any')
      let bgAlpha = 1;
      if (outerCorner > 0) {
        const outerDist = sdfRoundedRect(px, py, size / 2, size / 2, size / 2, size / 2, outerCorner);
        bgAlpha = Math.max(0, Math.min(1, 0.5 - outerDist / aaWidth));
      }

      if (bgAlpha <= 0) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      const pixel = [bgNavy[0], bgNavy[1], bgNavy[2], Math.round(bgAlpha * 255)];

      // Subtle inner gold hairline border on non-maskable 'any' icons
      if (!maskable && roundedContainer) {
        const inset = size * 0.04;
        const borderDist = Math.abs(
          sdfRoundedRect(
            px,
            py,
            size / 2,
            size / 2,
            size / 2 - inset,
            size / 2 - inset,
            Math.max(4, outerCorner - inset)
          )
        );
        const borderStroke = Math.max(1, size * 0.008);
        if (borderDist < borderStroke) {
          const borderAlpha = (1 - borderDist / borderStroke) * 0.35;
          blendColor(pixel, gold[0], gold[1], gold[2], borderAlpha);
        }
      }

      // Draw 3 iconic Logo.tsx shapes with AA
      const shapes = [
        { dist: sdfRoundedRect(px, py, topLeftCx, topLeftCy, sqHalf, sqHalf, sqRadius), color: amber },
        { dist: sdfRoundedRect(px, py, botLeftCx, botLeftCy, sqHalf, sqHalf, sqRadius), color: royalBlue },
        { dist: sdfRoundedRect(px, py, rightCx, rightCy, capHalfW, capHalfH, capRadius), color: warmOrange }
      ];

      for (const shape of shapes) {
        const cov = Math.max(0, Math.min(1, 0.5 - shape.dist / aaWidth));
        if (cov > 0) {
          blendColor(pixel, shape.color[0], shape.color[1], shape.color[2], cov);
        }
      }

      rgba[idx] = pixel[0];
      rgba[idx + 1] = pixel[1];
      rgba[idx + 2] = pixel[2];
      rgba[idx + 3] = Math.round(bgAlpha * 255);
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });

const outputs = [
  { name: 'pwa-192x192.png', size: 192, maskable: false, roundedContainer: true },
  { name: 'pwa-512x512.png', size: 512, maskable: false, roundedContainer: true },
  { name: 'pwa-maskable-512x512.png', size: 512, maskable: true, roundedContainer: false },
  { name: 'apple-touch-icon.png', size: 180, maskable: false, roundedContainer: false }
];

for (const out of outputs) {
  const pngBuffer = renderIcon(out.size, {
    maskable: out.maskable,
    roundedContainer: out.roundedContainer
  });
  const target = path.join(publicDir, out.name);
  fs.writeFileSync(target, pngBuffer);
  console.log(`Generated ${out.name} (${out.size}x${out.size}, ${pngBuffer.length} bytes)`);
}
