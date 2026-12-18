<p align="center">
  <img src="assets/logo.svg" width="112" height="112" alt="FeatherCut logo">
</p>

<h1 align="center">FeatherCut</h1>

<p align="center">A tiny, fast video cropper and trimmer for Windows.</p>

<p align="center">
  <a href="https://github.com/bIanc-1/feathercut/releases/latest"><img src="https://img.shields.io/github/v/release/bIanc-1/feathercut?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/bIanc-1/feathercut" alt="License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?logo=windows&logoColor=white" alt="Platform: Windows 10 | 11">
</p>

<p align="center">
  <a href="https://github.com/bIanc-1/feathercut/releases/latest"><strong>Download for Windows</strong></a>
</p>

![FeatherCut screenshot](assets/screenshot.png)

## Features

- **Open:** Drag and drop a video or browse for MP4, MOV, MKV, WEBM, and AVI files.
- **Trim:** Set start and end points on the timeline. Stream copy is fast and snaps to keyframes; precise cut re-encodes for frame accuracy.
- **Crop:** Drag or resize the crop box with 8 handles, or pick a 16:9, 9:16, 1:1, or 4:5 ratio. Live output size is shown as you edit.
- **Resize:** Set width and height manually with an optional aspect-ratio lock, or use 1080p, 720p, 480p, and Original presets.
- **Audio:** Mute the preview or remove the audio track completely from the exported file.
- **Codec:** Choose H.264, HEVC, or AV1. Auto keeps the source codec for stream copies and uses H.264 when re-encoding. Changing codecs always re-encodes. AV1 exports support MP4 and MKV.
- **Export:** Choose the save location, watch live progress, and cancel anytime. FeatherCut tests hardware support for each codec and falls back to libx264, libx265, or libaom-av1. The source file is never overwritten.

## Installation

1. Download `FeatherCut_0.1.0_x64-setup.exe` from the [latest release](https://github.com/bIanc-1/feathercut/releases/latest).
2. Run the installer. It installs for the current user and needs no administrator rights.
3. If Windows SmartScreen shows a warning, click **More info**, then **Run anyway**. The installer is not code-signed.
4. Launch **FeatherCut** from the Start Menu. WebView2 Runtime is installed automatically if it is missing.

## Usage

1. Drop a video onto the window or click **Drop a video here** to browse.
2. Use the timeline handles to trim, and the **I** / **O** keys to set the trim start and end at the playhead.
3. Adjust **Crop ratio**, **Resize**, **Codec**, and **Audio** as needed. The hint shows whether the export will copy the stream or re-encode.
4. Click **Export**, choose where to save, and wait for the progress panel to finish.

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `I` | Set trim start at playhead |
| `O` | Set trim end at playhead |

Shortcuts are ignored while typing in a form field. `I` and `O` also work on Turkish keyboard layouts.

## Build from source

Requirements: Windows 10/11 x64, Node.js 20+, npm, stable Rust (MSVC toolchain), Visual Studio C++ Build Tools, and WebView2 Runtime.

```powershell
npm install
.\scripts\fetch-ffmpeg.ps1   # downloads FFmpeg 9.0.2 sidecars into src-tauri/binaries
npm test                     # Vitest unit tests
npm run build                # TypeScript check + Vite production build
npm run tauri:build          # release build + NSIS installer
```

If `cargo` is not on your PATH:

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
```

Rust tests can be run from `src-tauri/` with `cargo test --lib`. The installer is written to `src-tauri/target/release/bundle/nsis/FeatherCut_0.1.0_x64-setup.exe`.

## License

FeatherCut is licensed under the [GNU General Public License v3.0](LICENSE).

FFmpeg and ffprobe are bundled as separate executables under GPL-3.0; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for source links and build details.
