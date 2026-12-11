// lib/clips.mjs — named y4m source clips for --source (the L1T3 BRC test
// content: camera / screen-share / game conferencing scenarios). A named
// clip is fetched from media.xiph.org on first use (HTTP range: header +
// just the frames the recipe needs, never the full source) and converted
// with ffmpeg to 300 frames of 8-bit 4:2:0 at 30 fps — the same recipes as
// harness\y4m-clips\README.md. Clips are cached in the clips directory and
// reused on later runs; --source still accepts a plain local .y4m path and
// then bypasses this module entirely.

import { promises as fs, createReadStream, createWriteStream } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';

import { openY4m } from './y4m.mjs';

// Downloads go through curl.exe: it honors the system HTTPS proxy and the
// --ssl-no-revoke flag that this environment needs (Node's fetch cannot
// reach media.xiph.org from here).

// One entry per named clip. fetchFrames frames are pulled from
// startFrame..startFrame+fetchFrames-1 (byte range); the ffmpeg conversion
// keeps every decimate-th frame, optionally scales, and writes 300 frames.
export const CLIP_MANIFEST = {
  'camera-720p': {
    file: 'camera_conf_720p30.y4m',
    source: 'https://media.xiph.org/video/derf/y4m/FourPeople_1280x720_60.y4m',
    fetchFrames: 599, // source frames 0,2,..,598 -> 300 frames at 30 fps
    convert: { decimate: 2 },
  },
  'camera-1080p': {
    file: 'camera_conf_1080p30.y4m',
    source: 'https://media.xiph.org/video/tdaede/videoconference1.y4m',
    fetchFrames: 600, // first 600 frames (4:2:2), every 2nd, 4:2:2 -> 4:2:0
    convert: { decimate: 2 },
  },
  'screen-1080p': {
    file: 'screen_share_1080p30.y4m',
    source:
      'https://media.xiph.org/video/aomctc/candidates/SCC/Netflix-SCCsequences/Spreadsheet_1920x1080_30fps_8bit_420.y4m',
    fetchFrames: 300, // already 30 fps 8-bit 4:2:0
    convert: { decimate: 1 },
  },
  'screen-720p': {
    file: 'screen_share_720p30.y4m',
    source:
      'https://media.xiph.org/video/aomctc/candidates/SCC/Netflix-SCCsequences/Spreadsheet_1920x1080_30fps_8bit_420.y4m',
    fetchFrames: 300,
    convert: { decimate: 1, scale: '1280x720' },
  },
  'game-1080p': {
    file: 'game_csgo_1080p30.y4m',
    source: 'https://media.xiph.org/video/derf/twitch/y4m/CSGO.y4m',
    startFrame: 1200, // skip the buy-menu segment
    fetchFrames: 600, // source frames 1200..1799, every 2nd
    convert: { decimate: 2 },
  },
  'game-720p': {
    file: 'game_csgo_720p30.y4m',
    source: 'https://media.xiph.org/video/derf/twitch/y4m/CSGO.y4m',
    startFrame: 1200,
    fetchFrames: 600,
    convert: { decimate: 2, scale: '1280x720' },
  },
};

// curl args shared by every download: silent, tolerate the local schannel
// revocation issue, and skip the HTTP proxy for loopback hosts (the proxy
// cannot reach 127.0.0.1).
function curlArgs(url) {
  const args = ['-sS', '--ssl-no-revoke'];
  const host = new URL(url).hostname;
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    args.push('--noproxy', '*');
  }
  return args;
}

// Reads the first line of a y4m file over HTTP (mirrors fetch.sh: a 0-299
// byte range, first line only).
function fetchY4mHeader(url) {
  const res = spawnSync('curl.exe', [...curlArgs(url), '-r', '0-299', url], {
    encoding: 'latin1',
    maxBuffer: 4096,
  });
  if (res.error) {
    throw new Error(`curl.exe failed to start: ${res.error.message} (is curl on PATH?)`);
  }
  if (res.status !== 0) {
    throw new Error(`${url}: curl exited ${res.status}`);
  }
  const nl = res.stdout.indexOf('\n');
  if (nl < 0) throw new Error(`${url}: no y4m header line in the first 299 bytes`);
  return res.stdout.slice(0, nl).replace(/\r$/, '');
}

// Frame size in bytes from the y4m header's W/H/C fields (8-bit).
function frameBytesFromHeader(header) {
  const fields = {};
  for (const tok of header.slice(10).split(' ').filter(Boolean)) {
    fields[tok[0]] = fields[tok[0]] ?? tok.slice(1);
  }
  const w = Number(fields.W);
  const h = Number(fields.H);
  const chroma = fields.C ?? '420jpeg';
  if (chroma.startsWith('420')) return (w * h * 3) / 2;
  if (chroma.startsWith('422')) return w * h * 2;
  if (chroma.startsWith('444')) return w * h * 3;
  throw new Error(`unsupported chroma C${chroma} in ${header}`);
}

const Y4M_MARKER_BYTES = 'FRAME\n'.length;

// Downloads an HTTP byte range to a file with curl, with a progress line
// every 25 MB (polled on the file size).
async function fetchRangeToFile(url, start, end, destPath) {
  const expected = end - start + 1;
  const name = path.basename(destPath);
  const curl = spawn(
    'curl.exe',
    [...curlArgs(url), '-f', '-r', `${start}-${end}`, '-o', destPath, url],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  let nextLog = 25 * 1024 * 1024;
  const progress = setInterval(async () => {
    try {
      const { size } = await fs.stat(destPath);
      if (size >= nextLog) {
        console.warn(`downloading ${name}: ${(size / 1e6).toFixed(0)} / ${(expected / 1e6).toFixed(0)} MB`);
        nextLog += 25 * 1024 * 1024;
      }
    } catch (e) {
      // The file does not exist yet.
    }
  }, 1000);
  const exitCode = await new Promise((resolve, reject) => {
    curl.on('error', (e) => {
      clearInterval(progress);
      reject(new Error(`curl.exe failed to start: ${e.message} (is curl on PATH?)`));
    });
    curl.on('close', (code) => {
      clearInterval(progress);
      resolve(code);
    });
  });
  if (exitCode !== 0) {
    throw new Error(`${url}: curl exited ${exitCode} (HTTP error or partial transfer)`);
  }
  const { size } = await fs.stat(destPath);
  if (size !== expected) {
    throw new Error(`${url}: short download ${size} of ${expected} bytes`);
  }
}

// The ffmpeg conversion shared by every recipe (mirrors convert.sh).
function convertClip(inFile, outFile, { decimate, scale }) {
  const vf =
    `select='not(mod(n\\,${decimate}))',setpts=N/(30*TB)` +
    (scale ? `,scale=${scale}:flags=lanczos` : '');
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(
      'ffmpeg',
      [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', inFile,
        '-vf', vf,
        '-r', '30',
        '-frames:v', '300',
        '-pix_fmt', 'yuv420p',
        '-f', 'yuv4mpegpipe',
        outFile,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed with exit code ${code}`));
    });
  });
}

// Resolves a named clip to a local file: returns the cached clip when it is
// present and valid, otherwise downloads the source range and converts it.
export async function ensureClip(name, clipsDir) {
  const entry = CLIP_MANIFEST[name];
  if (!entry) {
    throw new Error(
      `unknown clip '${name}' — known clips: ${Object.keys(CLIP_MANIFEST).join(', ')}`,
    );
  }
  const clipPath = path.join(clipsDir, entry.file);
  try {
    await openY4m(clipPath);
    return clipPath;
  } catch (e) {
    // Missing or invalid cache entry — rebuild below.
  }

  console.warn(`--source ${name}: fetching ${entry.source} (caching in ${clipsDir})`);
  const header = await fetchY4mHeader(entry.source);
  const frameBytes = frameBytesFromHeader(header);
  const headerLen = Buffer.byteLength(header) + 1;
  const startFrame = entry.startFrame ?? 0;
  const start = headerLen + startFrame * (frameBytes + Y4M_MARKER_BYTES);
  const end = headerLen + (startFrame + entry.fetchFrames) * (frameBytes + Y4M_MARKER_BYTES) - 1;

  const rawDir = path.join(clipsDir, '.raw');
  await fs.mkdir(rawDir, { recursive: true });
  const rawPath = path.join(rawDir, path.basename(entry.source));
  const bodyPath = rawPath + '.body';
  try {
    await fetchRangeToFile(entry.source, start, end, bodyPath);
    // The raw y4m = the original header line + the fetched frame range
    // (the CSGO recipe takes a mid-file range, so the header is replayed).
    await fs.writeFile(rawPath, header + '\n');
    await pipeline(
      createReadStream(bodyPath),
      createWriteStream(rawPath, { flags: 'a' }),
    );
    await fs.rm(bodyPath, { force: true });
    console.warn(`converting to ${entry.file} (${entry.convert.decimate}x decimation${entry.convert.scale ? ', ' + entry.convert.scale : ''})`);
    await convertClip(rawPath, clipPath, entry.convert);
  } finally {
    await fs.rm(rawDir, { recursive: true, force: true });
  }
  await openY4m(clipPath); // throws on a broken conversion
  console.warn(`--source ${name}: ready (${(await fs.stat(clipPath)).size / 1e6 | 0} MB)`);
  return clipPath;
}
