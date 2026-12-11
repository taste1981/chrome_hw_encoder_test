// lib/y4m.mjs — 8-bit 4:2:0 YUV4MPEG2 (.y4m) clips as the encoder source
// (--source). The page server hands the page one raw I420 frame per request
// (/y4m?i=N), so a clip never has to fit in the renderer's memory.

import { promises as fs } from 'node:fs';
import path from 'node:path';

const FRAME_MARKER = 'FRAME\n';

// Families that encode through the plain per-frame path of runCase and can
// take y4m frames (the special-geometry, reconfiguration, transcode and
// multi-encoder families draw their own frames).
const SOURCE_FAMILY = /^(h264|hevc|av1)(-l1t2|-l1t3|-keyframes|-l1t3-keyframes|-vbr)?$/;

export function isSourceCapableFamily(family) {
  return SOURCE_FAMILY.test(family);
}

// Reads the stream header and validates the layout: 8-bit 4:2:0, every
// frame a bare "FRAME\n" marker followed by the three planes.
export async function openY4m(file) {
  const handle = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const text = head.subarray(0, bytesRead).toString('latin1');
    const nl = text.indexOf('\n');
    if (!text.startsWith('YUV4MPEG2 ') || nl < 0) {
      throw new Error(`${file}: not a YUV4MPEG2 file`);
    }
    const fields = {};
    for (const tok of text.slice(10, nl).split(' ').filter(Boolean)) {
      fields[tok[0]] = fields[tok[0]] ?? tok.slice(1);
    }
    const width = Number(fields.W);
    const height = Number(fields.H);
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 2 || height < 2 || width % 2 || height % 2) {
      throw new Error(`${file}: unsupported size ${fields.W}x${fields.H} (4:2:0 needs even dimensions)`);
    }
    const chroma = fields.C ?? '420jpeg';
    if (!/^420(jpeg|paldv|mpeg2)?$/.test(chroma)) {
      throw new Error(`${file}: unsupported chroma C${chroma} (8-bit 4:2:0 only — convert with ffmpeg -pix_fmt yuv420p)`);
    }
    let fps = null;
    if (fields.F) {
      const [num, den] = fields.F.split(':').map(Number);
      if (num > 0 && den > 0) fps = num / den;
    }
    const headerLen = nl + 1;
    const frameBytes = width * height + 2 * (width / 2) * (height / 2);
    const marker = text.slice(headerLen, headerLen + FRAME_MARKER.length);
    if (bytesRead >= headerLen + FRAME_MARKER.length && marker !== FRAME_MARKER) {
      throw new Error(`${file}: frame headers with parameters are not supported`);
    }
    const { size } = await handle.stat();
    const frames = Math.floor((size - headerLen) / (FRAME_MARKER.length + frameBytes));
    if (frames < 1) throw new Error(`${file}: no complete frame`);
    return {
      file,
      name: path.basename(file, path.extname(file)),
      width,
      height,
      fps,
      chroma,
      headerLen,
      frameBytes,
      frames,
    };
  } finally {
    await handle.close();
  }
}

// Returns a reader for the page server: read(i) resolves to the I420
// planes of frame i.
export async function y4mFrameReader(info) {
  const handle = await fs.open(info.file, 'r');
  return {
    frames: info.frames,
    async read(i) {
      const buf = Buffer.alloc(info.frameBytes);
      const offset =
        info.headerLen + i * (FRAME_MARKER.length + info.frameBytes) +
        FRAME_MARKER.length;
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
      if (bytesRead !== buf.length) throw new Error(`short read at frame ${i}`);
      return buf;
    },
    close: () => handle.close(),
  };
}
