**语言 / Language**: [简体中文](README.md) | [English](README.en.md)

# MuGodMusic

**MuGodMusic** 是一款基于 **Rust + Tauri 2 + React** 构建的跨平台高解析度桌面音乐播放器，兼具原生音频解码性能、极低后台内存驻留与多音源聚合播放能力。

> **独立衍生说明**：本项目基于开源项目 [LingyunStudio/RustMusic](https://github.com/LingyunStudio/RustMusic)（Apache-2.0）独立分叉与持续开发，现使用完全独立的应用标识（`com.mugodmusic.app`）、系统凭据隔离、更新发布源与 Ed25519 签名体系，可与原版软件在同一设备共存。

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-1.87%2B-DEA584?logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8D8?logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6)

---

## 核心特性

### 1. 纯 Rust 音频引擎与系统集成
* **纯 Rust 多格式解码**：基于 `symphonia` 实现 MP3 / FLAC / WAV / OGG (Vorbis) / M4A (AAC) / AAC / ALAC 及 MP4 / M4B 容器解码，无需外挂 FFmpeg。
* **WASAPI 独占模式（Windows）**：绕过系统混音器直连声卡，支持本地与在线全音源（含 B 站 DASH 流）源码率直通输出；遇到不支持独占的蓝牙/虚拟设备时自动安全回退。
* **DSP 与播控**：内置 10 段 RBJ 均衡器（多预设 + 自定义）、0.75x–2x 倍速调节、定时停止、热切换输出设备及独立快捷键配置。
* **后台极低内存（Windows WebView2 `TrySuspend`）**：最小化到托盘后自动冻结 WebView 渲染进程并回收物理内存，同时由纯 Rust 音频引擎保持不间断播放，切歌时毫秒级事件唤醒并延迟重休眠。
* **系统媒体控制与托盘**：Windows 接入 SMTC、Linux 支持 MPRIS (`zbus` / `playerctl`)、macOS 接入系统媒体控制中心，支持全局媒体键与托盘控制。

### 2. 多音源聚合与独立账号体系
* **酷狗音乐（标准版 / 概念版双模式）**：
  * 顶部一键切换 **标准版（`1005`）** 与 **概念版（`3116`）**，两套模式的设备指纹（`mid` / `dfid`）与账号凭据完全隔离保存；
  * 概念版支持**扫码登录**与**每日签到领概念版 VIP**，并在登录区旁提供「自动签到」开关（启动、唤醒、跨天、登录后自动静默签到）；
  * 支持单曲搜索、**歌单搜索**与 `collection_...` ID 直达、官方榜单、随便听听与账号歌单导入，按账号权益获取标准 / 高音质 / 无损音频流。
* **网易云音乐**：支持单曲与歌单搜索、歌单分享链接 / `163cn.tv` 短链 / ID 直达、榜单、每日推荐、私人 FM、扫码登录与红心同步。
* **QQ 音乐**：基于 `SearchCgiService` 与歌单检索，支持单曲/歌单搜索、链接与短链直达、榜单、QQ / 微信扫码登录与全分页歌单导入。
* **Navidrome · Bilibili · 直链音源**：支持连接自建 Navidrome/Subsonic 服务器（密码由系统凭据管理器托管）、B 站视频/UP 主空间/合集/收藏夹音频解析、自定义 HTTP/HTTPS 直链播放。
* **外部音源脚本与智能换源（策略 B）**：
  * **「在线音源 → 音源脚本」独立子模块**：支持通过本地 `.js`、粘贴源码或远程 URL 导入 CeruMusic v3 兼容音源脚本，支持参数配置编辑、多脚本优先级排序、单曲测试与脚本内置/远程自动更新；
  * **Rust 内嵌 `rquickjs` 轻量沙箱**：无需 Node.js，支持 `share.resolve` 与 `activate` 插件解析及自定义 HTTP 请求头透传；
  * **三级路由优先级与失败原因识别**：搜索仍走原生网易云/QQ/酷狗模块，播放严格按 **歌曲原源 > 原有三源（策略 B 同曲匹配） > 音源脚本（需开启开关）** 执行；自动识别未登录、登录过期、无 VIP、无版权/下架再换源（三源全未登录且开脚本时跳过无效试探直连脚本），5 层同曲门禁防止播错 Live/伴奏/翻唱版本，并在前景开播时通过轻提示展示当前生效来源。
* **统一边下边播与本地库**：所有在线曲目统一走预缓冲边下边播与 LRU 本地缓存；本地库支持多目录并行扫描与增量入库，支持本地/在线混排歌单与侧边栏拖拽排序，支持 `.m3u8` 导出与导入（兼容 `# mugodmusic:` 与 `# rustmusic:` 在线曲目注释）。

### 3. 逐字歌词、独立桌面歌词与视觉主题
* **逐字精准时间轴**：支持网易云 `yrc`、QQ `QRC`、酷狗 `KRC`、增强 `LRC` 与 B 站字幕，歌词与翻译本地数据库缓存。
* **多形态歌词显示**：
  * 全屏播放页随封面主色取色自适应并支持点击跳转；
  * **独立悬浮桌面歌词**：支持单行 / 双行 / 三行 GPU 平滑滚动、无描边 / 清晰描边 / 柔和阴影渲染、独立设置面板、鼠标穿透锁定、顶部自动避让及跨会话开启/锁定状态记忆；
  * **Windows 任务栏嵌入式歌词** 与 **Linux GNOME 顶栏歌词扩展**（`mugodmusic-lyrics@bolshevikeric`）。
* **三套 UI 主题**：内置**标准**、**液态玻璃（Liquid Glass）**、**拟物机箱（Skeuo）**三种风格，支持浅色/深色切换、自定义强调色与 FFT 实时音频律动皮肤。

---

## 下载与安装

前往本仓库 [Releases 页面](https://github.com/BolshevikEric/MuGodMusic/releases/latest) 下载对应系统的安装包，详细选包与首次启动说明见 [DOWNLOAD.md](DOWNLOAD.md)：

* **Windows（x64）**：`MuGodMusic_<版本>_x64-setup.exe`
* **macOS（实验性支持）**：`MuGodMusic_<版本>_aarch64.dmg`（Apple Silicon）/ `MuGodMusic_<版本>_x64.dmg`（Intel）
* **Linux（x64 / arm64）**：`MuGodMusic_<版本>_amd64.deb` / `arm64.deb` 或免安装 `.AppImage`

### 自动更新与安全校验
MuGodMusic 内置更新器默认查询 `BolshevikEric/MuGodMusic` 的 GitHub Releases（可通过环境变量 `MUGODMUSIC_UPDATE_REPO` 覆盖），在静默安装前强制校验文件大小、SHA-256 摘要以及本仓库专属的 **Ed25519 数字签名（`.sig`）**。

---

## 开发与构建

### 环境要求
* **Rust** `1.87+`
* **Node.js** `20+`
* **Windows**：WebView2 Runtime（Win10/11 通常已预装）；若使用 `installer/build.ps1` 打 Inno Setup 安装包需安装 Inno Setup 6
* **macOS**：Xcode Command Line Tools
* **Linux（Debian / Ubuntu）**：
  ```bash
  sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
                   librsvg2-dev libxdo-dev libdbus-1-dev libasound2-dev \
                   pkg-config build-essential gstreamer1.0-plugins-base gstreamer1.0-plugins-good
  ```

### 常用命令
```bash
# 安装前端依赖
npm install

# 开发模式运行
npm run tauri dev

# 前端类型检查与生产构建
npm run build

# 运行 Rust 单元测试（与 CI 一致）
cd src-tauri && cargo test --bin mugodmusic --locked

# 打包当前平台安装包（如 Windows NSIS）
npm run tauri build -- --bundles nsis
```

### 应用内更新签名发版（维护者）
```powershell
# 1. 生成签名密钥（仅首次执行；signing.key 已加入 .gitignore，请离线备份）
cargo run --manifest-path src-tauri/Cargo.toml --example asset_signer -- genkey installer/signing.key

# 2. 为安装包生成 .sig 签名并随 Release 一同上传
cargo run --manifest-path src-tauri/Cargo.toml --example asset_signer -- sign <安装包路径> installer/signing.key
```

---

## 仓库结构

```text
├── .github/workflows/           # CI 测试与 Release 多平台构建流水线
├── installer/                   # Inno Setup 安装脚本 (MuGodMusic.iss) 与签名打包脚本
├── scripts/icon-tool/           # 应用图标生成工具
├── src/                         # React + TypeScript + Zustand 前端
│   ├── components/              # 播放器控件、桌面歌词设置、主题/皮肤/更新弹窗
│   ├── desktop-lyrics/          # 独立桌面歌词渲染窗口
│   ├── store/                   # Zustand 状态切片、跨平台换源调度与会话恢复
│   └── views/                   # 歌单、曲库、在线曲库、音源脚本管理、设置等视图
└── src-tauri/                   # Rust + Tauri 2 后端
    ├── examples/                # 签名工具 (asset_signer) 与诊断示例
    ├── extensions/              # GNOME Shell 顶栏歌词扩展
    └── src/
        ├── commands/            # Tauri 命令路由（含音源脚本管理与策略 B 匹配）
        ├── engine/              # pure-Rust 解码、EQ、FFT、WASAPI 独占与流缓存
        ├── ext_source/          # rquickjs 轻量沙箱与 CeruMusic v3 宿主兼容层
        ├── kugou/               # 酷狗双模式协议（搜索 / 歌单 / 概念版签到 / KRC）
        ├── netease.rs / qq/     # 网易云与 QQ 音乐接口客户端
        ├── bilibili.rs / navidrome.rs
        └── updater.rs           # GitHub Releases 更新与 Ed25519 验签
```

---

## 版权说明与开源致谢

* **开源协议**：本项目依据 [Apache License 2.0](LICENSE) 发布，完整历史衍生声明与变更记录见 [NOTICE](NOTICE)。
* **上游衍生来源**：本项目基于 [LingyunStudio/RustMusic](https://github.com/LingyunStudio/RustMusic)（Copyright 2026 LingyunStudio, Apache-2.0）进行独立分支与二次开发，保留其原始版权与许可文件。
* **第三方参考与组件**：
  * [src-tauri/src/qrc.rs](src-tauri/src/qrc.rs) 源自 [navidrome-lyrics-plugin](https://github.com/J0R6IT0/navidrome-lyrics-plugin)（MIT License），按 Apache-2.0 适配修改并保留原始版权声明。
  * 酷狗音乐网关协议参考了开源研究 [MakcRe/KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi)（MIT License）。
* **合规声明**：所有在线曲库集成均以用户个人合法账号按平台既有权益请求播放流，**不提供任何绕过会员权限或版权限制的功能**。请支持正版音乐。
