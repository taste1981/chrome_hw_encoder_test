<div align="center">

# 🎬 D3D12 Video Encode Test Suite

**Driver-level validation for Chromium's D3D12 video encode accelerator** —
deterministic encode → decode-back → pixel compare, attested from Chrome's
GPU-process log so a silent MediaFoundation fallback cannot pass.

[![Chrome](https://img.shields.io/badge/Chrome-%E2%89%A5%20158-blue?logo=googlechrome)](https://www.google.com/chrome/)
[![Node](https://img.shields.io/badge/Node-%E2%89%A5%2022-green?logo=nodedotjs)](https://nodejs.org/)
[![Windows](https://img.shields.io/badge/Windows%20only-0078D6?logo=windows)](#)
[![License](https://img.shields.io/badge/license-BSD%203--Clause-lightgrey)](LICENSE)

</div>

A hardware video encoder test suite that validates **D3D12 video encode
driver functionality** through an installed Chrome (≥ 158) using WebCodecs:
it encodes deterministic test patterns, decodes them back and pixel-compares
in the page, and attests from Chrome's GPU-process log that the D3D12 video
encode accelerator — not the MediaFoundation fallback — did the encoding.
No npm dependencies; Node.js ≥ 22 only.

---

## 📚 Contents

- [Requirements](#-requirements)
- [Quick start](#-quick-start)
- [The default run](#-the-default-run)
- [Options](#-options)
- [Not run by default](#-not-run-by-default)
- [Report](#-report)
- [Exit codes](#-exit-codes)
- [CI wiring](#-ci-wiring)

---

## 🧰 Requirements

- Windows with a desktop session and a GPU with D3D12 video encode support
  (RDP / service sessions report "environment has no hardware encode").
- Chrome ≥ 158 and Node.js ≥ 22 (`run-tests.ps1` installs Node via winget
  when missing).

---

## 🚀 Quick start

```powershell
node run-tests.mjs --chrome "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

> [!NOTE]
> **Always pass the browser binary with `--chrome`.** Without it the suite
> falls back to the `D3D12_CI_CHROME` / `CHROME_PATH` environment variables,
> then the registry and standard install paths.

`run-tests.ps1` is the convenience entry point (bootstraps Node, cleans
`results\`, runs the full matrix at 120 frames):

```powershell
powershell .\run-tests.ps1
powershell .\run-tests.ps1 --chrome "C:\path\to\chrome.exe" --exclude-hevc-rext
```

---

## 🎯 The default run

`node run-tests.mjs --chrome <path>` with no other options runs the
**complete case matrix** below.

| default | value |
| --- | --- |
| Resolutions | **720p + 1080p** (fixed-geometry groups noted below) |
| Frames · fps | **30 · 30** (the `-resize` cases have a fixed 105-frame schedule) |
| Bitrate mode | **constant** (CBR; `-vbr`/`-cqp` probe their own mode exactly) |
| Quality floors | **24 dB PSNR · 9 MAE** — below-floor frames are a per-case **WARN** (reported, non-gating); encoding errors, decode failures and structural gates are **FAIL** |
| Skips | unsupported configurations SKIP (e.g. a GPU without AV1 encoders skips the av1 families); `--require-all` turns SKIPs into FAILs |
| Auto-enabled | the L1T3 feature gate and the experimental Web Platform features the `-l1t3`/`-manual` cases need |
| Always included | one **resolution-detection** case per unique codec string (measures the advertised min/max, feeds the optional stress cases) |

`<codec>` = `h264` / `hevc` / `av1` wherever listed.

| 🗂️ group | families in the default run |
| --- | --- |
| 🎨 Base codecs | `h264`, `hevc`, `av1`, `hevc-10b420`, `hevc-10b422`, `hevc-10b444`, `av1-10b444`, `av1-8b444` |
| 🖥️ Screen content | `<codec>-screen`, `av1-10b444-screen`, `av1-8b444-screen` (1080p only) |
| ✂️ Cropped encoding | `h264`/`hevc`/`hevc-10b420` `-crop-mb/-offset/-both` (fixed geometries) |
| 🔁 Crop from hardware decode | `h264`/`hevc`/`hevc-10b420` `-crop-hwdec` (hardware-decoded 640×480 frame, centered 480×360 crop — mirrors the Chromium webcodecs crop-encode GPU test) |
| 📐 Scaled input | `h264`/`hevc`/`hevc-10b420` `-scale-up/-down` (input frames half/double the configured size; the accelerator must scale them) |
| 🪜 Temporal scalability | `<codec>-l1t2`, `<codec>-l1t3` (plus report-only per-layer rates and quality lines, see [Report](#-report)) |
| ↔️ Dynamic frame size | `<codec>-resize` (mid-stream size changes, fixed 105-frame schedule) |
| 🎚️ Bitrate control modes | `<codec>-vbr`, `<codec>-cqp` (CBR is the base mode; exact-mode probing, no fallback) |
| 🧭 Manual reference control | `<codec>-manual` (3-slot single-ref probe) — the `-manual-stress` stream is opt-in, see [Manual reference stress](#-manual-reference-stress) |
| 🖼️ GPU shared-image input | `<codec>-gpu` (decode-to-encode transcode) |
| ⚙️ Rate reconfiguration | `<codec>-ratechange` (rate-only changes, no reinit; AV1 segments ≥ 2 s — its software RC needs ~1 s to converge, H.264/HEVC keep 20-frame segments) |
| 🔑 Periodic keyframes | `<codec>-keyframes`, `h264`/`hevc` `-l1t3-keyframes` |
| 🌈 HDR signaling | `hevc-hdr10` (BT.2020/PQ) |
| 👥 Concurrent encoders | `<codec>-dual` (two simultaneous encoder instances) |

---

## 🔧 Options

| option | meaning |
| --- | --- |
| `--chrome <path>` | **browser binary path (specify it)** |
| `--codecs <list>` | subset of families to run (default: the whole list above; `all` = every family) |
| `--resolutions <list>` | `720p,1080p` or `WxH` pairs (default: `720p,1080p`) |
| `--frames <n>` · `--fps <n>` | frames per case · framerate (default: `30` · `30`) |
| `--bitrate-mode <m>` | `constant`/`variable` for the base families (default: `constant`) |
| `--min-psnr <dB>` · `--max-mae <v>` | quality floors (default: `24` · `9`) |
| `--exclude-hevc-rext` · `--exclude-crop` | drop those case groups |
| `--require-all` | any SKIP becomes FAIL |
| `--allow-no-hw` | no hardware encode → exit 3 instead of 1 |
| `--disable-gpu-driver-bug-workarounds` | launch Chrome without its driver bug workarounds (off by default) |
| `--format html\|json` | report format (default: `html`) |
| `--output <path>` | report path (default: `results\`) |
| `--manual-stress-phases <list>` | restrict the `-manual-stress` plans to a subset of `l1t1-emu,l1t2-emu,l1t3-emu,maxrefs,deeprobin,random` (bisection aid) |
| `--manual-stress-frames <n>` | override the `-manual-stress` stream length (below the 500 default; the seeded plans are prefix-deterministic, so a shorter stream is the exact prefix of the full one) |
| `--manual-stress-max-slots <n>` | cap the probe ladder at `n` slots instead of the advertised capacity (bisection aid) |
| `--manual-stress-burst` | submit the stress stream as one continuous burst (default is serial: each frame waits for the previous frame's output, so the succeed/fail lines name the true failing frame) |

---

## 🔬 Not run by default

Everything below is opt-in; the default run stays a single fast matrix.

### ✅ `--all`

Every family plus the optional legs: `--stress-resolution`, both
negative-control legs and the MediaFoundation comparison. (The default
`--codecs` list contains every family except the `-manual-stress` stream,
so `--all` adds that plus the legs.)

### 🧭 Manual reference stress

Opt-in, 500-frame stream per case (3 codecs × resolutions): drives the
manual reference buffer API (`scalabilityMode: 'manual'` +
`referenceBuffers`/`updateBuffer`) through six phases —

- **l1t1-emu / l1t2-emu / l1t3-emu** — the SVC L1T1/L1T2/L1T3 temporal
  structures driven through the manual API (per-phase keyframes, T0
  self-reference, T1/T2 hierarchical references).
- **maxrefs** — reference-count ramp: frame *i* references slots 0..i-1
  and updates slot *i*, ending in a frame referencing every other slot.
- **deeprobin** — a warm-up ramp that explicitly updates every slot once,
  then cycles where every frame references all other slots and updates
  the next.
- **random** — seeded PRNG (deterministic across runs): arbitrary update
  slots and random non-empty reference subsets, keyframe every
  4×capacity frames.

**Reference discipline.** Every reference targets a slot the app
explicitly updated, listed in ascending slot order (the SVC-path
convention). An AV1 keyframe refreshes every DPB slot (0xFF), so
referencing any other slot right after it is spec-valid — but both
vendors' drivers mishandle references to slots they did not register
through an explicit update, and the Intel DDI additionally mis-maps
non-ascending reference indices. The stress plans stay within the shapes
every driver handles, so failures flag real defects, not app
edge-cases. The generated plan is self-checked against this discipline
before any frame is submitted — a reference to a slot not updated by an
earlier frame since the most recent keyframe (a frame's own update does
not count: the reference list resolves before the recon write) aborts
the case naming the offending phase/frame/slot. (The driver-defect
shapes remain reachable through the
standalone repro pages in `taste1981/samples`:
`intel-av1-manual-keyframe-repro`, `nv-manual-ltr-repro`,
`hevc-l1t3-nv-rps-repro`.)

**Probe ladder.** The suite settles on the encoder's real buffer count,
then probes: the full advertised capacity first; if it fails, the ladder
restarts from 2 slots and ASCENDS, stopping at the first failure — the
failing rung is always the last, so a wedged GPU process never damages a
later rung. An init/creation-class failure aborts the ladder with a wedge
note. Every attempt is recorded (`manual.attempts[]` with the rejection
error and the last submitted frame when the error event landed; the
console prints one `attempt@N slots rejected: …` line per rung).

**Per-frame trace.** When a `-manual-stress` family is requested
explicitly on the command line, every encoded frame is traced: the
console prints one line per frame (`<case> <frame>/<total> <phase>#<idx>
K|P refs{…} -> <update> [N slots]`), the JSON report carries the full
`manual.trace`, and the HTML report shows a run-compressed per-phase
trace block. (Default and `--all` runs stay quiet.)

**Bisection aids.** A failing stress stream can be shrunk per launch —
the seeded plans are prefix-deterministic:

```powershell
# one phase only
node run-tests.mjs --chrome <path> --codecs av1-manual-stress --manual-stress-phases random
# the first 8 frames of the plan (exact prefix of the full stream)
node run-tests.mjs --chrome <path> --codecs av1-manual-stress --manual-stress-phases random --manual-stress-frames 8
# start the ladder at 4 slots instead of the advertised capacity
node run-tests.mjs --chrome <path> --codecs av1-manual-stress --manual-stress-max-slots 4
```

### 📏 Resolution stress — `--stress-resolution`

Detects each codec's supported-resolution range and encodes 5 geometric
stress points across it (starting at the driver's minimum, portrait-mirrored
when in range) plus explicit odd-dimension points for 4:2:2/4:4:4 (4:4:4
odd on both axes, 4:2:2 odd height/even width) at both ends of the range.
Without `--all` it runs ONLY the detection + stress cases:

```powershell
node run-tests.mjs --chrome <path> --stress-resolution
```

Stress points whose encode succeeded but whose verification decoder rejects
the resolution (e.g. tiny HEVC) PASS with an encode-only note.

### 🗺️ Resolution map — `--resolution-map`

Encode-verified per-codec supported-resolution map — probe grid,
bisection-refined min/max-height curve, interior holes, and the encodable
W×H frontier, reported in a dedicated map section. Opt-in, NOT part of
`--all`; map-only diagnostic mode (detection + map cases only):

```powershell
node run-tests.mjs --chrome <path> --resolution-map
```

### 🚨 Negative-control legs

Verify the harness would catch a silent MediaFoundation fallback / a broken
L1T3 gate by re-running with the D3D12 VEA disabled / the L1T3 feature gate
disabled; both must produce the expected failures:

```powershell
node run-tests.mjs --chrome <path> --negative-control
node run-tests.mjs --chrome <path> --l1t3-negative-control
```

### ⚖️ MediaFoundation A/B comparison — `--compare-mf`

Informational MediaFoundation VEA leg alongside the D3D12 run — per-case
status, quality, bitrate, steady-state average per-frame encode time (mean
output-chunk interval) and average submit→output latency (first 5 frames
skipped from both):

```powershell
node run-tests.mjs --chrome <path> --compare-mf
```

### 🎞️ Real-content source runs (the L1T3 BRC tests) — `--source`

Encode real video-conferencing clips (camera / screen-share / game content)
instead of the synthetic pattern. **Not part of the default run** — named
clips are fetched from media.xiph.org on first use and cached locally:

```powershell
# Named clip: downloaded on first use (HTTP range), cached in .\clips\
node run-tests.mjs --chrome <path> --source camera-720p --codecs h264
node run-tests.mjs --chrome <path> --source screen-1080p --codecs h264-l1t3
# Local clip: used as-is
node run-tests.mjs --chrome <path> --source H:\clips\my_clip.y4m
```

Named clips: `camera-720p`, `camera-1080p`, `screen-720p`, `screen-1080p`,
`game-720p`, `game-1080p` — 300 frames of 8-bit 4:2:0 at 30 fps; sources and
derivations are listed in `lib\clips.mjs`. `--clips-dir <dir>` overrides the
cache directory (default: `.\clips\`, gitignored).

The clip sets the resolution (`--resolutions` is ignored) and caps
`--frames` to its length. The in-page decode comparison is skipped (no
regenerated source) — measure quality offline against the clip, e.g. with
`--dump-bitstream` + ffmpeg. Only the h264/hevc/av1 base, `-l1t2`, `-l1t3`,
`-keyframes`, `-l1t3-keyframes` and `-vbr` families take a per-frame source.

| option | meaning |
| --- | --- |
| `--source-loop` | keep `--frames` instead of clamping and cycle the clip (frame i = clip frame i % clipFrames). Fine for structural stress, but **not for BRC measurement**: a short cycled clip is a periodic content signal that mimics a rate-control limit cycle, and the wrap seams force constant RC re-convergence |
| `--source-capture` | feed the clip through Chrome's fake capture device (`--use-file-for-fake-video-capture`) and getUserMedia instead of the direct I420 feed: real-time capture pacing reaches the encoder; Chrome loops the file itself and frame alignment is lost |

### 💾 Bitstream dumps — `--dump-bitstream <dir>`

Debug aid: writes each case's first keyframe — the **whole stream** for the
`-l1t2`/`-l1t3` and `-manual` cases, whose reference structure lives in the
frames after the keyframe — to `<dir>\<case-id>.<codec>` (the extension
matches the codec family). Runs are slower with it on:

```powershell
node run-tests.mjs --chrome <path> --codecs hevc-manual-stress --dump-bitstream .\dumps
```

---

## 📊 Report

Every run writes a self-contained **HTML report** — overall status first,
then section-by-section case tables — plus the machine-readable **JSON twin**
in `results\`. `--format json` writes only the JSON.

While the suite runs, the console prints one progress line per completed
case — `[n/total] pct% case-id status` (comparison legs are labeled) — so a
run never sits silent.

For the `-l1t2`/`-l1t3` cases the report adds a report-only **per-layer rate**
line: the bitrate of every operating point (layers T0..Tk) against its share
of Chromium's default split (L1T2 60/40, L1T3 50/20/30 — WebCodecs passes
only the total bitrate), a leaky-bucket check of each operating point with a
1 s buffer (the D3D12 software rate controller's HRD size), the mean frame
size per layer and the stream's rate in each of the first seconds. The ratios
skip a 2 s warm-up, so run these cases with `--frames 300` or more to see the
steady state.

The case tables' PSNR/MAE columns show a case's single worst frame; every
frame is decoded and compared against the source pattern. For the
`-l1t2`/`-l1t3` cases a **quality** line backs this up: how many of the
encoded frames were measured (a case fails unless every encoded frame was
decoded and measured), their mean PSNR, each layer's worst frame and the
lowest PSNR of the T0-only subset.

---

## 🚪 Exit codes

| code | meaning |
| --- | --- |
| 0 | PASS — cases passed AND the D3D12 attestation is present |
| 1 | FAIL — case failure, silent MF fallback, SVC gap, or no hardware encode |
| 2 | harness error (Chrome not found, launch/CDP failure, bad arguments) |
| 3 | environment has no hardware encode (only with `--allow-no-hw`) |
| 4 | unsupported Chrome (< 158 without `--force`) |
| 5 | negative-control failure |
| 6 | L1T3 flag-off leg failure |

Cases whose frames fall below the PSNR/MAE quality floors are reported as
**WARN**, not FAIL: they show up in the report and the verdict reason but do
not fail the run (exit 0). Encoding errors, decode failures and structural
gates (crop geometry, resize size, SVC structure, rate-change delivery)
remain FAIL. Resolution-stress points whose encode succeeded but whose
verification decoder rejects the resolution (e.g. tiny HEVC) PASS with an
encode-only note.

---

## 🏭 CI wiring

```yaml
- name: D3D12 encode driver check
  run: powershell -NoProfile -ExecutionPolicy Bypass -File H:\ci\d3d12-encode-ci\run-tests.ps1 --chrome <chrome.exe path>
- if: always()
  uses: actions/upload-artifact@v4
  with: { name: d3d12-encode-reports, path: '*.json' }
```

---

## 📄 License

BSD 3-Clause — see [LICENSE](LICENSE).
