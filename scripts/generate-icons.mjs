import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const outDir = path.resolve("build-assets");
fs.mkdirSync(outDir, { recursive: true });

// Minimal pure-Node PNG encoder so Windows .ico and macOS .icns build without native canvas deps.
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function roundedRectSDF(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function blend(dst, src, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(dst[0] * (1 - a) + src[0] * a),
    Math.round(dst[1] * (1 - a) + src[1] * a),
    Math.round(dst[2] * (1 - a) + src[2] * a),
    Math.round(Math.min(255, dst[3] + a * 255 * (1 - dst[3] / 255)))
  ];
}

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const inset = size * 0.08;
  const half = (size - inset * 2) * 0.5;
  const radius = size * 0.22;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const bars = [
    { y: 0.31, fill: 1.0, color: [82, 193, 160] },
    { y: 0.50, fill: 0.72, color: [159, 174, 245] },
    { y: 0.69, fill: 0.52, color: [177, 165, 235] }
  ];
  const barW = size * 0.52;
  const barH = size * 0.095;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      let col = [0, 0, 0, 0];
      const bgDist = roundedRectSDF(x + 0.5, y + 0.5, cx, cy, half, half, radius);
      if (bgDist < 1) {
        const t = (x + y) / (size * 2);
        const bgColor = [
          Math.round(35 * (1 - t) + 17 * t),
          Math.round(38 * (1 - t) + 18 * t),
          Math.round(44 * (1 - t) + 20 * t)
        ];
        const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist));
        col = [bgColor[0], bgColor[1], bgColor[2], Math.round(bgAlpha * 255)];

        // Hairline inner highlight ring.
        const strokeDist = Math.abs(bgDist + Math.max(1, size * 0.01));
        if (strokeDist < Math.max(0.8, size * 0.009)) {
          col = blend(col, [255, 255, 255], 0.14);
        }

        for (const bar of bars) {
          const bcy = size * bar.y;
          const trackD = roundedRectSDF(x + 0.5, y + 0.5, cx, bcy, barW * 0.5, barH * 0.5, barH * 0.5);
          if (trackD < 1) {
            col = blend(col, [46, 50, 56], Math.max(0, Math.min(1, 0.5 - trackD)));
          }
          const fillW = barW * bar.fill;
          const fillCx = cx - barW * 0.5 + fillW * 0.5;
          const fillD = roundedRectSDF(x + 0.5, y + 0.5, fillCx, bcy, fillW * 0.5, barH * 0.5, barH * 0.5);
          if (fillD < 1) {
            col = blend(col, bar.color, Math.max(0, Math.min(1, 0.5 - fillD)));
          }
        }
      }

      const off = rowStart + 1 + x * 4;
      raw[off] = col[0];
      raw[off + 1] = col[1];
      raw[off + 2] = col[2];
      raw[off + 3] = col[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function buildIco(pngBuffers) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngBuffers.length, 4);

  let offset = 6 + pngBuffers.length * 16;
  const entries = [];
  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(item.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += item.data.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers.map((p) => p.data)]);
}

const png512 = renderIconPng(512);
fs.writeFileSync(path.join(outDir, "icon.png"), png512);
fs.mkdirSync(path.resolve("public"), { recursive: true });
fs.writeFileSync(path.resolve("public/icon.png"), png512);

const icoSizes = [16, 32, 48, 64, 128, 256].map((size) => ({ size, data: renderIconPng(size) }));
fs.writeFileSync(path.join(outDir, "icon.ico"), buildIco(icoSizes));

if (process.platform === "darwin") {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-iconset-"));
  const iconset = path.join(tmp, "icon.iconset");
  fs.mkdirSync(iconset);
  const specs = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512]
  ];
  for (const [name, size] of specs) {
    fs.writeFileSync(path.join(iconset, name), renderIconPng(size));
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(outDir, "icon.icns")]);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`Generated icons in ${outDir}`);
