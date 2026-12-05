**Language / 语言**: [简体中文](README.md) | [English](README.en.md)

# MuGodMusic

**MuGodMusic** is a cross-platform, high-resolution desktop music player built with **Rust + Tauri 2 + React**, combining a pure-Rust audio engine, ultra-low background memory usage, and multi-source online streaming.

> **Independent Fork Notice**: MuGodMusic is an independently maintained derivative project based on [LingyunStudio/RustMusic](https://github.com/LingyunStudio/RustMusic) (Apache-2.0). It uses its own application identifier (`com.mugodmusic.app`), isolated credential storage, dedicated release repository, and Ed25519 update-signing keys so it can coexist cleanly with the original app.

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-1.87%2B-DEA584?logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8D8?logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6)

---

## Features

### 1. Pure-Rust Audio Engine & Desktop Integration
* **Pure-Rust Decoding**: Powered by `symphonia` for MP3, FLAC, WAV, OGG (Vorbis), M4A (AAC), AAC, ALAC, and MP4/M4B containers without FFmpeg.
* **WASAPI Exclusive Mode (Windows)**: Bit-exact output bypassing the Windows mixer for both local and online streams (including Bilibili DASH), with automatic safe fallback for unsupported devices.
* **DSP & Playback Controls**: 10-band RBJ equalizer with presets, 0.75x–2x playback speed, sleep timer, hot-swappable output devices, and customizable keyboard shortcuts.
* **Low Background Memory (Windows WebView2 `TrySuspend`)**: Suspends the renderer and trims memory to single-digit megabytes when minimized to the system tray, while Rust audio playback continues uninterrupted and wakes seamlessly on track transitions.
* **System Media Controls**: Windows SMTC, Linux MPRIS (`zbus` / `playerctl`), and macOS Now Playing integration.

### 2. Multi-Source Library & Isolated Credentials
* **KuGou Music (Standard / Lite Dual Mode)**:
  * Switch seamlessly between **Standard (`1005`)** and **Concept/Lite (`3116`)** editions with isolated device fingerprints (`mid` / `dfid`) and credential slots.
  * Lite mode supports **QR sign-in** and **daily VIP check-in**, with an **Auto Check-in** toggle right next to the QR sign-in button.
  * Supports track search, **playlist search** & direct `collection_...` ID opening, top charts, Discover Mix, user playlist import, and lossless/Hi-Res stream resolution per account entitlement.
* **NetEase Cloud Music**: Track & playlist search, share link / `163cn.tv` short-link / ID direct open, charts, Daily Mix, Personal FM, QR login, and liked-track sync.
* **QQ Music**: `SearchCgiService`-backed track & playlist search, share link / short-link resolution, charts, QQ/WeChat QR sign-in, and full playlist import.
* **Navidrome · Bilibili · Direct URLs**: Self-hosted Subsonic/Navidrome integration with OS keyring password storage, Bilibili video/creator/collection audio streaming with subtitle lyrics, and direct HTTP/HTTPS audio URLs.
* **External Audio Scripts & Smart Fallback (Strategy B)**:
  * **Dedicated "Scripts" Submodule**: Import CeruMusic v3 compatible `.js` audio scripts via local file, pasted code, or remote URL; supports config overrides (`apiUrl`, `apiKey`), priority ordering, resolve testing, and built-in/URL auto-updates.
  * **Embedded `rquickjs` Sandbox**: Lightweight in-process QuickJS runtime (zero Node.js dependency) with custom stream headers and `ext-` cache isolation.
  * **3-Tier Priority Routing & Error Diagnosis**: Search remains purely on native NetEase/QQ/KuGou modules while playback follows **Original Source > Native Trio (Strategy B strict matching) > External Scripts (opt-in toggle)**; classifies missing login, expired session, VIP requirement, and copyright removal before switching, enforces 5-layer track verification (blocking mismatched Live/Instrumental/Cover variants), skips redundant native checks when all three sources are signed out with scripts enabled, and displays non-intrusive foreground source toasts.
* **Local Library & Playlists**: Parallel multi-folder scanning with incremental SQLite WAL persistence, hybrid local/online playlists with drag-and-drop sidebar reordering, and `.m3u8` export/import (supports `# mugodmusic:` and legacy `# rustmusic:` entries).

### 3. Word-Level Lyrics, Floating Desktop Lyrics & Themes
* Word-by-word synced lyrics (`yrc`, `QRC`, `KRC`, enhanced `LRC`, and Bilibili subtitles) cached locally.
* Independent floating desktop lyrics window with 1/2/3-line GPU smooth scrolling, click-through lock, screen-edge toolbar flipping, and persisted visibility/lock state.
* Windows taskbar embedded lyrics and Linux GNOME top-bar lyrics extension (`mugodmusic-lyrics@bolshevikeric`).
* Standard, Liquid Glass, and Skeuomorphic UI themes with light/dark modes, custom accent colors, and real-time FFT audio-reactive skins.

---

## Download & Install

Get installers from the [Releases page](https://github.com/BolshevikEric/MuGodMusic/releases/latest) (see [DOWNLOAD.en.md](DOWNLOAD.en.md) for platform instructions):

* **Windows (x64)**: `MuGodMusic_<version>_x64-setup.exe`
* **macOS (Experimental)**: `MuGodMusic_<version>_aarch64.dmg` (Apple Silicon) / `MuGodMusic_<version>_x64.dmg` (Intel)
* **Linux (x64 / arm64)**: `MuGodMusic_<version>_amd64.deb` / `arm64.deb` or portable `.AppImage`

The built-in updater checks `BolshevikEric/MuGodMusic` (overridable via `MUGODMUSIC_UPDATE_REPO`) and verifies size, SHA-256 digest, and Ed25519 `.sig` signatures before installing.

---

## Development & Build

### Prerequisites
* **Rust** `1.87+`, **Node.js** `20+`
* **Windows**: WebView2 Runtime (Inno Setup 6 optional for `installer/build.ps1`)
* **Linux (Debian / Ubuntu)**:
  ```bash
  sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
                   librsvg2-dev libxdo-dev libdbus-1-dev libasound2-dev \
                   pkg-config build-essential gstreamer1.0-plugins-base gstreamer1.0-plugins-good
  ```

### Commands
```bash
npm install
npm run tauri dev
npm run build
cd src-tauri && cargo test --bin mugodmusic --locked
npm run tauri build -- --bundles nsis
```

---

## License & Attributions

* **License**: Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for full attribution and derivative modification details.
* **Upstream Origin**: Derived from [LingyunStudio/RustMusic](https://github.com/LingyunStudio/RustMusic) (Copyright 2026 LingyunStudio, Apache-2.0).
* **Third-Party Credits**:
  * [src-tauri/src/qrc.rs](src-tauri/src/qrc.rs) adapted from [navidrome-lyrics-plugin](https://github.com/J0R6IT0/navidrome-lyrics-plugin) (MIT License).
  * KuGou gateway protocol references open-source research from [MakcRe/KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi) (MIT License).
* **Compliance**: Online integrations authenticate solely with the user's own account and do not bypass subscription or copyright restrictions.
