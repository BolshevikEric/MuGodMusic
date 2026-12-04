/**
 * 桌面歌词窗口入口（独立 HTML：desktop-lyrics.html）
 *
 * 性能与渲染架构：
 * 1. 脱离主界面三套主题全量 CSS，仅加载轻量 style.css。
 * 2. 逐字卡拉 OK 进度通过 rAF 直接操作 DOM ref 的 clipPath，消除 20fps React 全组件重渲染；
 *    仅在切换当前歌词行或播放状态/配置变化时触发一次 React render。
 * 3. 同时接收主窗口 "dlyrics://push" 与主窗口挂起时 Rust monitor 直推的 "dlyrics://tick"。
 * 4. 轮廓采用 paint-order: stroke fill + -webkit-text-stroke，零多向阴影与平行 DOM 开销。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DEFAULT_DLYRICS_CONFIG,
  loadDesktopLyricsConfig,
  normalizeDlyricsConfig,
  type DesktopLyricsConfig,
} from "../dlyricsConfig";
import { useI18n, initI18n } from "../i18n";
import { PLATFORM } from "../platform";
import type { LyricLine } from "../types";
import { estimateLyricWidth, lyricLineProgress } from "../utils";
import "./style.css";

initI18n();

interface PushPayload {
  lines?: LyricLine[] | null;
  synced: boolean;
  pos: number;
  dur: number;
  playing: boolean;
  speed?: number;
  lyricOffsetMs?: number;
  title: string;
  artist: string;
  colors?: {
    sung: string;
    unsung: string;
    next: string;
  };
  config?: DesktopLyricsConfig;
}

interface TickPayload {
  pos: number;
  dur: number;
  playing: boolean;
}

const IS_LINUX = PLATFORM === "linux";
const TRANSPARENT =
  !IS_LINUX || new URLSearchParams(location.search).get("transparent") === "1";

const ALWAYS_TOP_KEY = "mugodmusic.dlyrics.alwaysTop";
const DEBUG_HOVER = (() => {
  try {
    return localStorage.getItem("mugodmusic.dlyrics.debugHover") === "1";
  } catch {
    return false;
  }
})();

async function mediaControl(action: string) {
  const { emit } = await import("@tauri-apps/api/event");
  await emit("media://control", { action });
}

function findActiveIdx(lines: LyricLine[], lyricPos: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid].timeMs ?? 0) <= lyricPos) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function buildClipPath(ratio: number, vertical: boolean): string {
  const pct = (1 - Math.max(0, Math.min(1, ratio))) * 100;
  return vertical ? `inset(0 0 ${pct}% 0)` : `inset(0 ${pct}% 0 0)`;
}

function buildUnsungClipPath(ratio: number, vertical: boolean): string {
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return vertical ? `inset(${pct}% 0 0 0)` : `inset(0 0 0 ${pct}%)`;
}

/** 根据演唱进度计算长句平滑跟随偏移（保持高亮区域处于视口中央） */
function calcFollowOffset(ratio: number, contentSize: number, viewportSize: number): number {
  const overflow = contentSize - viewportSize;
  if (overflow <= 1 || viewportSize <= 0) return 0;
  const highlight = Math.max(0, Math.min(1, ratio)) * contentSize;
  return Math.max(-overflow, Math.min(0, -(highlight - viewportSize / 2)));
}

/** 根据当前滚动位置生成柔和的边缘羽化遮罩（仅在发生遮挡的一侧启用） */
function edgeFadeMask(
  offset: number,
  overflow: number,
  vertical: boolean
): string {
  if (overflow <= 1) return "";
  const lead = offset < -2 ? "16px" : "0px";
  const trail = offset > -(overflow - 2) ? "18px" : "0px";
  if (lead === "0px" && trail === "0px") return "";
  const dir = vertical ? "to bottom" : "to right";
  return `linear-gradient(${dir}, transparent 0, #000 ${lead}, #000 calc(100% - ${trail}), transparent 100%)`;
}

function applyTrackFollow(
  trackEl: HTMLElement | null,
  viewportEl: HTMLElement | null,
  ratio: number,
  contentSize: number,
  viewportSize: number,
  vertical: boolean
): void {
  if (!trackEl) return;
  const overflow = Math.max(0, contentSize - viewportSize);
  const offset = calcFollowOffset(ratio, contentSize, viewportSize);
  const nextTransform =
    overflow <= 1
      ? "translate3d(0px, 0px, 0px)"
      : vertical
        ? `translate3d(0px, ${offset.toFixed(1)}px, 0px)`
        : `translate3d(${offset.toFixed(1)}px, 0px, 0px)`;
  if (trackEl.style.transform !== nextTransform) {
    trackEl.style.transform = nextTransform;
  }
  if (viewportEl) {
    const mask = edgeFadeMask(offset, overflow, vertical);
    if (viewportEl.dataset.edgeMask !== mask) {
      viewportEl.dataset.edgeMask = mask;
      viewportEl.style.maskImage = mask;
      (viewportEl.style as CSSStyleDeclaration & { webkitMaskImage: string }).webkitMaskImage = mask;
    }
  }
}

/** 单行辅助文字按可用宽度估算适配字号（尽量整句展示避免截断） */
function fitTextFont(text: string, baseFont: number, minFont: number, availW: number): number {
  if (!text || availW <= 0) return baseFont;
  const units = estimateLyricWidth(text);
  const estWidth = units * baseFont * 0.58;
  if (estWidth <= availW) return baseFont;
  return Math.max(minFont, Math.floor(baseFont * (availW / estWidth)));
}

function DesktopLyrics() {
  const { lang, tr } = useI18n();
  const [data, setData] = useState<PushPayload>(() => ({
    lines: null,
    synced: false,
    pos: 0,
    dur: 0,
    playing: false,
    title: "",
    artist: "",
    config: loadDesktopLyricsConfig(),
  }));

  useEffect(() => {
    document.title = tr("桌面歌词", "Desktop Lyrics");
  }, [lang, tr]);

  const [locked, setLocked] = useState(false);
  const [hover, setHover] = useState(false);
  const [alwaysTop, setAlwaysTop] = useState(true);
  const [winW, setWinW] = useState(800);
  const [winH, setWinH] = useState(210);
  const [nearTop, setNearTop] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

  const posAnchorRef = useRef(0);
  const posAtRef = useRef(performance.now());
  const dataRef = useRef(data);
  dataRef.current = data;
  const activeIdxRef = useRef(-1);
  const sungLayerRef = useRef<HTMLDivElement>(null);
  const unsungLayerRef = useRef<HTMLDivElement>(null);
  const mainViewportRef = useRef<HTMLDivElement>(null);
  const mainTrackRef = useRef<HTMLDivElement>(null);
  const transViewportRef = useRef<HTMLDivElement>(null);
  const transTrackRef = useRef<HTMLDivElement>(null);
  const mainOverflowRef = useRef({ contentSize: 0, viewportSize: 0 });
  const transOverflowRef = useRef({ contentSize: 0, viewportSize: 0 });
  const [isMainOverflow, setIsMainOverflow] = useState(false);
  const [isTransOverflow, setIsTransOverflow] = useState(false);
  const [fittedMain, setFittedMain] = useState<{ key: string; font: number }>({
    key: "",
    font: 0,
  });
  const cardRef = useRef<HTMLDivElement>(null);
  const prevIdxRef = useRef(-1);
  const prevLinesRef = useRef<LyricLine[]>([]);
  const scrollEpochRef = useRef(0);

  const cfg = useMemo(
    () =>
      normalizeDlyricsConfig({
        ...(data.config ?? DEFAULT_DLYRICS_CONFIG),
        colors: {
          ...DEFAULT_DLYRICS_CONFIG.colors,
          ...(data.config?.colors ?? {}),
          ...(data.colors ?? {}),
        },
      }),
    [data.config, data.colors]
  );
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const syncedLines = useMemo(
    () =>
      (data.lines ?? [])
        .filter((l) => l.timeMs != null && l.text.trim())
        .sort((a, b) => (a.timeMs ?? 0) - (b.timeMs ?? 0)),
    [data.lines]
  );
  const syncedLinesRef = useRef(syncedLines);
  syncedLinesRef.current = syncedLines;

  // 同步当前行索引与已唱层裁剪（可在切帧、rAF、歌词刷新时直接调用，避免全组件重渲染）
  const syncLyricFrame = useCallback(() => {
    const d = dataRef.current;
    const lines = syncedLinesRef.current;
    const speed = d.speed ?? 1;
    const rawPos =
      posAnchorRef.current + (d.playing ? (performance.now() - posAtRef.current) * speed : 0);
    const posNow = d.dur > 0 ? Math.min(rawPos, d.dur) : rawPos;
    const lyricPos = Math.max(0, posNow + (d.lyricOffsetMs ?? 0));

    const nextIdx = d.synced && lines.length ? findActiveIdx(lines, lyricPos) : -1;
    if (nextIdx !== activeIdxRef.current) {
      activeIdxRef.current = nextIdx;
      setActiveIdx(nextIdx);
    }

    const activeLine = nextIdx >= 0 ? lines[nextIdx] : null;
    const nextLine = nextIdx >= 0 && nextIdx + 1 < lines.length ? lines[nextIdx + 1] : null;
    const ratio = activeLine
      ? lyricLineProgress(
          activeLine,
          lyricPos,
          nextLine ? nextLine.timeMs! : Math.max(activeLine.timeMs! + 8000, d.dur)
        )
      : 0;
    const isVertical = cfgRef.current.mode === "vertical";
    if (sungLayerRef.current) {
      sungLayerRef.current.style.clipPath = buildClipPath(ratio, isVertical);
    }
    if (unsungLayerRef.current) {
      unsungLayerRef.current.style.clipPath = buildUnsungClipPath(ratio, isVertical);
    }
    applyTrackFollow(
      mainTrackRef.current,
      mainViewportRef.current,
      ratio,
      mainOverflowRef.current.contentSize,
      mainOverflowRef.current.viewportSize,
      isVertical
    );
    if (!isVertical) {
      applyTrackFollow(
        transTrackRef.current,
        transViewportRef.current,
        ratio,
        transOverflowRef.current.contentSize,
        transOverflowRef.current.viewportSize,
        false
      );
    }
  }, []);

  // 监听主窗口全量/增量推送 + Rust 后端挂起期直推 tick
  useEffect(() => {
    let disposed = false;
    const unbinds: (() => void)[] = [];
    import("@tauri-apps/api/event").then(async ({ listen, emit }) => {
      if (disposed) return;
      const u1 = await listen<PushPayload>("dlyrics://push", (e) => {
        posAtRef.current = performance.now();
        posAnchorRef.current = e.payload.pos;
        setData((prev) => ({ ...prev, ...e.payload }));
      });
      if (disposed) {
        u1();
        return;
      }
      unbinds.push(u1);

      const u2 = await listen<TickPayload>("dlyrics://tick", (e) => {
        posAtRef.current = performance.now();
        posAnchorRef.current = e.payload.pos;
        const cur = dataRef.current;
        if (cur.playing !== e.payload.playing || cur.dur !== e.payload.dur) {
          setData((prev) => ({
            ...prev,
            pos: e.payload.pos,
            dur: e.payload.dur,
            playing: e.payload.playing,
          }));
        } else {
          syncLyricFrame();
        }
      });
      if (disposed) {
        u2();
        return;
      }
      unbinds.push(u2);

      const u3 = await listen<{ locked: boolean }>("dlyrics://lock", (e) => {
        if (e.payload.locked) setHover(false);
        setLocked(e.payload.locked);
      });
      if (disposed) {
        u3();
        return;
      }
      unbinds.push(u3);

      void emit("dlyrics://ready");
    });
    return () => {
      disposed = true;
      for (const u of unbinds) u();
    };
  }, [syncLyricFrame]);

  // 窗口尺寸与屏幕顶部贴边检测（靠近屏幕上沿时工具栏自动翻到歌词下方，避免顶部裁剪）
  useEffect(() => {
    let disposed = false;
    const unbinds: (() => void)[] = [];
    import("@tauri-apps/api/window")
      .then(async ({ currentMonitor, getCurrentWindow }) => {
        if (disposed) return;
        const w = getCurrentWindow();
        const checkDock = async () => {
          try {
            const [pos, mon, factor] = await Promise.all([
              w.outerPosition(),
              currentMonitor().catch(() => null),
              w.scaleFactor().catch(() => 1),
            ]);
            if (disposed) return;
            const monTop = mon?.workArea?.position?.y ?? mon?.position?.y ?? 0;
            const distFromTop = (pos.y - monTop) / (factor || 1);
            setNearTop(distFromTop <= 64);
          } catch {}
        };
        try {
          const factor = (await w.scaleFactor()) || 1;
          const size = await w.innerSize();
          if (!disposed) {
            setWinW(size.width / factor);
            setWinH(size.height / factor);
          }
        } catch {}
        await checkDock();
        const uResize = await w.onResized(({ payload }) => {
          const dpr = window.devicePixelRatio || 1;
          setWinW(payload.width / dpr);
          setWinH(payload.height / dpr);
        });
        if (disposed) {
          uResize();
          return;
        }
        unbinds.push(uResize);
        const uMove = await w.onMoved(() => {
          void checkDock();
        });
        if (disposed) {
          uMove();
          return;
        }
        unbinds.push(uMove);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      for (const u of unbinds) u();
    };
  }, []);

  // hover 空闲超时收起：仅在 hover=true 时挂载定时器，静止时零周期唤醒
  const lastMouseAt = useRef(0);
  const insideRef = useRef(false);
  useEffect(() => {
    if (!hover) return;
    lastMouseAt.current = Date.now();
    const timer = window.setInterval(() => {
      const timeout = insideRef.current ? 3000 : 800;
      if (Date.now() - lastMouseAt.current > timeout) setHover(false);
    }, 300);
    return () => window.clearInterval(timer);
  }, [hover]);

  // 启动校准置顶与锁定真实状态（防止窗口创建时错过 dlyrics://lock 事件）
  useEffect(() => {
    let disposed = false;
    Promise.all([import("@tauri-apps/api/window"), import("@tauri-apps/api/core")])
      .then(async ([{ getCurrentWindow }, { invoke }]) => {
        const w = getCurrentWindow();
        const [realTop, realLocked] = await Promise.all([
          w.isAlwaysOnTop().catch(() => true),
          invoke<boolean>("desktop_lyrics_is_locked").catch(() => false),
        ]);
        if (disposed) return;
        setAlwaysTop(realTop);
        try {
          localStorage.setItem(ALWAYS_TOP_KEY, realTop ? "1" : "0");
        } catch {}
        if (realTop) await w.setAlwaysOnTop(true).catch(() => {});
        if (realLocked) {
          setHover(false);
          setLocked(true);
          await w.setIgnoreCursorEvents(true).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, []);

  // 数据/切句变更后在绘制前同步 clipPath（防止切行瞬间闪烁）
  useLayoutEffect(() => {
    syncLyricFrame();
  }, [activeIdx, data, syncedLines, cfg.mode, cfg.fontScale, syncLyricFrame]);

  // 播放中按 ~25fps 更新 clipPath，不触发 React 重渲染（仅跨句时才 setActiveIdx）
  useEffect(() => {
    if (!data.playing) return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      if (t - last >= 40) {
        last = t;
        syncLyricFrame();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [data.playing, syncLyricFrame]);

  const { scrollEpoch, scrollDir } = useMemo(() => {
    const prev = prevIdxRef.current;
    const sameLines = prevLinesRef.current === syncedLines;
    const jumped =
      !sameLines || activeIdx < 0 || prev < 0 || Math.abs(activeIdx - prev) > 1;
    if (jumped) scrollEpochRef.current += 1;
    const dir = !jumped ? activeIdx - prev : 0;
    prevLinesRef.current = syncedLines;
    prevIdxRef.current = activeIdx;
    return { scrollEpoch: scrollEpochRef.current, scrollDir: dir };
  }, [activeIdx, syncedLines]);

  const active = activeIdx >= 0 ? syncedLines[activeIdx] : null;
  const next =
    activeIdx >= 0 && activeIdx + 1 < syncedLines.length
      ? syncedLines[activeIdx + 1]
      : null;

  // 字号随窗口宽度等比缩放 * 用户自定义倍率；长句先实测真实像素微缩至清晰下限，仍超长则随演唱进度平移展示
  const isVerticalMode = cfg.mode === "vertical";
  const baseScale = Math.max(0.6, Math.min(2, winW / 800)) * cfg.fontScale;
  const baseMainFont = Math.round(32 * baseScale);
  const minMainFont = Math.min(baseMainFont, Math.max(15, Math.round(baseMainFont * 0.62)));
  const availW = Math.max(180, Math.floor(winW - 68));
  const vertViewportH = Math.max(140, Math.min(480, Math.max(Math.floor(winH - 76), 384)));
  const activeText = active?.text ?? "";
  const measureKey = `${cfg.mode}|${activeText}|${availW}|${vertViewportH}|${baseMainFont}|${cfg.fontWeight}|${cfg.fontFamily}|${cfg.outline}|${cfg.strokeWidth}`;
  const mainFont = fittedMain.key === measureKey ? fittedMain.font : baseMainFont;

  const nextFont = Math.max(12, Math.round(15 * baseScale));
  // 三行滚动模式：槽位高与 1/3 行字号保持整首稳定一致，不随句长抖动
  const sideFont = Math.max(13, Math.round(18 * baseScale));
  const sideWeight = Math.max(400, cfg.fontWeight - 100);
  const sideLineH = Math.ceil(sideFont * 1.32);
  const fixedMainLineH = Math.ceil(32 * baseScale * 1.25);
  const transFont = Math.max(11, Math.round(14 * baseScale));
  const transLineH = Math.ceil(transFont * 1.3);
  const hasScrollTrans = Boolean(cfg.mode === "scroll" && cfg.showSecondary && active?.trans);
  const mainSlotH = fixedMainLineH + (hasScrollTrans ? 2 + transLineH : 0);
  const scrollViewportH = sideLineH + cfg.lineGap + mainSlotH + cfg.lineGap + sideLineH;

  // 实测主行（与三行模式翻译行）真实渲染宽高：优先在清晰字号范围内微缩铺满，超限时记录溢出量供随播滚动
  useLayoutEffect(() => {
    const track = mainTrackRef.current;
    if (!data.synced || !activeText || !track) {
      mainOverflowRef.current = { contentSize: 0, viewportSize: 0 };
      transOverflowRef.current = { contentSize: 0, viewportSize: 0 };
      setIsMainOverflow((prev) => (prev ? false : prev));
      return;
    }

    const contentSize = isVerticalMode ? track.scrollHeight : track.scrollWidth;
    const viewportSize = isVerticalMode ? vertViewportH : availW;

    if (contentSize > viewportSize + 1 && mainFont > minMainFont) {
      const nextFont = Math.max(
        minMainFont,
        Math.min(mainFont - 1, Math.floor(mainFont * (viewportSize / contentSize) * 0.98))
      );
      if (nextFont < mainFont) {
        setFittedMain({ key: measureKey, font: nextFont });
        return;
      }
    }

    mainOverflowRef.current = { contentSize, viewportSize };
    const overflowNow = contentSize - viewportSize > 1;
    setIsMainOverflow((prev) => (prev !== overflowNow ? overflowNow : prev));

    if (!isVerticalMode && transTrackRef.current) {
      const transW = transTrackRef.current.scrollWidth;
      transOverflowRef.current = {
        contentSize: transW,
        viewportSize: availW,
      };
      const transOver = transW - availW > 1;
      setIsTransOverflow((prev) => (prev !== transOver ? transOver : prev));
    } else {
      transOverflowRef.current = { contentSize: 0, viewportSize: 0 };
      setIsTransOverflow((prev) => (prev ? false : prev));
    }

    syncLyricFrame();
  }, [
    data.synced,
    activeIdx,
    activeText,
    active?.trans,
    isVerticalMode,
    availW,
    vertViewportH,
    mainFont,
    minMainFont,
    measureKey,
    hasScrollTrans,
    syncLyricFrame,
  ]);

  // 若当前卡片内容 + 悬浮工具栏超过窗口高度，自动撑高透明窗口防止裁剪
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const neededH = Math.ceil(el.offsetHeight + 62);
    if (neededH > winH + 4) {
      import("@tauri-apps/api/window")
        .then(({ getCurrentWindow, LogicalSize }) =>
          getCurrentWindow().setSize(new LogicalSize(Math.max(360, Math.round(winW)), neededH))
        )
        .catch(() => {});
    }
  }, [
    winH,
    winW,
    cfg.mode,
    cfg.fontScale,
    cfg.lineGap,
    cfg.showSecondary,
    activeIdx,
    mainFont,
    active?.text,
    active?.trans,
    next?.text,
    data.title,
    data.artist,
    scrollViewportH,
  ]);

  const headerText =
    data.title && data.artist
      ? `${data.title} · ${data.artist}`
      : data.title || data.artist;
  const idleText = data.playing
    ? tr("纯音乐，请欣赏", "Instrumental — enjoy")
    : tr("等待播放…", "Waiting for playback…");

  const close = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const { emit } = await import("@tauri-apps/api/event");
    await emit("dlyrics://closed", {});
    await invoke("desktop_lyrics_close");
  };

  const toggleLock = async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const { emit } = await import("@tauri-apps/api/event");
    const { invoke } = await import("@tauri-apps/api/core");
    const next = !locked;
    await getCurrentWindow().setIgnoreCursorEvents(next);
    await invoke("desktop_lyrics_set_locked", { locked: next }).catch(() => {});
    await emit("dlyrics://lock", { locked: next });
    if (next) setHover(false);
    setLocked(next);
  };

  const toggleTop = async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const w = getCurrentWindow();
    const next = !alwaysTop;
    try {
      await w.setAlwaysOnTop(next);
    } catch {
      return;
    }
    try {
      localStorage.setItem(ALWAYS_TOP_KEY, next ? "1" : "0");
    } catch {}
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("desktop_lyrics_set_always_top", { on: next }))
      .catch(() => {});
    setAlwaysTop(next);
  };

  const openSettings = () => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("app_open_dlyrics_settings"))
      .catch(() => {});
  };

  const startResize = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    void (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().startResizeDragging("SouthEast");
    })().catch(() => {});
  };

  const pausedHide = !data.playing && cfg.pauseBehavior === "hide" && !hover;
  const pausedDim = !data.playing && cfg.pauseBehavior === "dim" && !hover;
  const contentOpacity = pausedHide ? 0 : pausedDim ? 0.25 : cfg.textOpacity;

  const textShadowStyle =
    cfg.outline === "stroke"
      ? "0 2px 6px rgba(0,0,0,0.35)"
      : cfg.outline === "shadow"
        ? "0 2px 14px rgba(0,0,0,0.58)"
        : "none";
  const strokeCss: React.CSSProperties =
    cfg.outline === "stroke"
      ? {
          WebkitTextStroke: `${cfg.strokeWidth}px ${cfg.colors.stroke}`,
          paintOrder: "stroke fill",
        }
      : {};

  const alignCls =
    cfg.mode === "vertical"
      ? "items-center justify-center"
      : cfg.align === "left"
        ? "items-start text-left"
        : cfg.align === "right"
          ? "items-end text-right"
          : "items-center text-center";

  const showToolbar = !locked && (hover || DEBUG_HOVER);
  const isMinimal = cfg.controlStyle === "minimal";

  const boxBgStyle: React.CSSProperties = TRANSPARENT
    ? hover
      ? isMinimal
        ? {
            background: "rgba(16, 16, 20, 0.42)",
            border: "1px solid rgba(255,255,255,0.12)",
          }
        : {
            background: "rgba(20, 16, 14, 0.48)",
            backdropFilter: "blur(20px) saturate(180%)",
            border: "1px solid rgba(255,255,255,0.14)",
            boxShadow: "0 8px 32px rgba(0,0,0,0.28)",
          }
      : { background: "transparent", border: "1px solid transparent" }
    : { background: "transparent", border: "1px solid transparent" };

  const scrollOrigin =
    cfg.align === "left" ? "left center" : cfg.align === "right" ? "right center" : "center center";

  const strokePad = cfg.outline === "stroke" ? Math.ceil(cfg.strokeWidth / 2) + 2 : 2;
  const fullCardWidth =
    !isVerticalMode && Boolean(data.synced && active) && (cfg.mode === "scroll" || isMainOverflow);

  const sideTextStyle: React.CSSProperties = {
    fontSize: sideFont,
    fontWeight: sideWeight,
    lineHeight: 1.32,
    color: cfg.colors.next,
    textShadow: textShadowStyle,
    ...strokeCss,
  };

  const renderMainLyricViewport = (lineText: string) => {
    const lineCss: React.CSSProperties = {
      fontSize: mainFont,
      fontWeight: cfg.fontWeight,
      letterSpacing: "0.02em",
      lineHeight: 1.25,
      paddingInline: isVerticalMode ? undefined : strokePad,
      paddingBlock: isVerticalMode ? strokePad : undefined,
      ...strokeCss,
    };
    return (
      <div
        ref={mainViewportRef}
        className={`relative max-w-full overflow-hidden ${
          isMainOverflow && !isVerticalMode ? "w-full" : ""
        }`}
        style={{
          writingMode: isVerticalMode ? "vertical-rl" : undefined,
          maxHeight: isVerticalMode ? `${vertViewportH}px` : undefined,
          textAlign: isMainOverflow ? "left" : undefined,
          textShadow: textShadowStyle,
        }}
      >
        <div
          ref={mainTrackRef}
          className="relative inline-block align-top"
          style={{
            width: isVerticalMode ? undefined : "max-content",
            height: isVerticalMode ? "max-content" : undefined,
            willChange: "transform",
          }}
        >
          <div
            ref={unsungLayerRef}
            className="whitespace-nowrap"
            style={{
              ...lineCss,
              color: cfg.colors.unsung,
              clipPath: buildUnsungClipPath(0, isVerticalMode),
            }}
          >
            {lineText}
          </div>
          <div
            ref={sungLayerRef}
            className="absolute inset-0 pointer-events-none"
            style={{ clipPath: buildClipPath(0, isVerticalMode) }}
            aria-hidden
          >
            <div
              className="whitespace-nowrap"
              style={{
                ...lineCss,
                color: cfg.colors.sung,
              }}
            >
              {lineText}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const compactSubText =
    cfg.mode !== "vertical" && cfg.showSecondary ? active?.trans || next?.text || "" : "";
  const compactSubFont = fitTextFont(
    compactSubText,
    nextFont,
    Math.max(11, Math.round(nextFont * 0.8)),
    availW
  );
  const headerBaseFont = Math.round(24 * baseScale);
  const headerFont = fitTextFont(
    headerText,
    headerBaseFont,
    Math.max(14, Math.round(headerBaseFont * 0.72)),
    availW
  );

  const toolbarEl = showToolbar ? (
    <div
      data-tauri-drag-region
      className={`${nearTop ? "mt-2" : "mb-2"} flex items-center gap-0.5 px-2 py-1 pointer-events-auto z-10 shadow-xl ${
        isMinimal ? "rounded-lg" : "rounded-2xl"
      }`}
      style={{
        background: isMinimal ? "rgba(18, 18, 22, 0.82)" : "rgba(28, 24, 22, 0.78)",
        backdropFilter: isMinimal ? undefined : "blur(16px)",
        border: "1px solid rgba(255,255,255,0.14)",
      }}
    >
      <button
        className="text-[14px] w-7 h-7 rounded-lg hover:brightness-125 flex items-center justify-center"
        style={{ color: "rgba(255,255,255,0.88)" }}
        onClick={() => mediaControl("prev")}
        title={tr("上一首", "Previous")}
      >
        ⏮
      </button>
      <button
        className="text-[14px] w-7 h-7 rounded-lg hover:brightness-125 flex items-center justify-center"
        style={{ color: cfg.colors.sung }}
        onClick={() => mediaControl("toggle")}
        title={data.playing ? tr("暂停", "Pause") : tr("播放", "Play")}
      >
        {data.playing ? "⏸" : "▶"}
      </button>
      <button
        className="text-[14px] w-7 h-7 rounded-lg hover:brightness-125 flex items-center justify-center"
        style={{ color: "rgba(255,255,255,0.88)" }}
        onClick={() => mediaControl("next")}
        title={tr("下一首", "Next")}
      >
        ⏭
      </button>
      <span className="w-px h-4 mx-1" style={{ background: "rgba(255,255,255,0.2)" }} />
      <button
        className="text-[13px] w-7 h-7 rounded-lg hover:brightness-125 flex items-center justify-center"
        style={{ color: "rgba(255,255,255,0.85)" }}
        onClick={openSettings}
        title={tr("桌面歌词设置", "Desktop Lyrics Settings")}
      >
        ⚙
      </button>
      <button
        className="text-[13px] w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
        style={{ color: "rgba(255,255,255,0.85)" }}
        onClick={toggleLock}
        title={tr(
          "锁定：鼠标穿透歌词窗口，在主窗口按快捷键或托盘菜单解锁",
          "Lock: click-through lyrics window; unlock via shortcut or tray menu"
        )}
      >
        🔓
      </button>
      <button
        className="text-[13px] w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
        style={
          alwaysTop
            ? { background: cfg.colors.sung, color: "#1a1206" }
            : { color: "rgba(255,255,255,0.85)" }
        }
        onClick={toggleTop}
        title={
          alwaysTop
            ? tr("已置顶（点击取消）", "Pinned on top (click to unpin)")
            : tr("置顶（点击后窗口总在最前）", "Pin always on top")
        }
      >
        📌
      </button>
      <button
        className="text-[13px] w-7 h-7 rounded-lg hover:brightness-125 flex items-center justify-center"
        style={{ color: "rgba(255,255,255,0.85)" }}
        onClick={close}
        title={tr("关闭", "Close")}
      >
        ✕
      </button>
    </div>
  ) : null;

  return (
    <div
      data-tauri-drag-region
      onMouseEnter={() => {
        insideRef.current = true;
        lastMouseAt.current = Date.now();
        setHover(true);
      }}
      onMouseLeave={() => {
        insideRef.current = false;
        lastMouseAt.current = Date.now();
        setHover(false);
      }}
      onMouseMove={() => {
        lastMouseAt.current = Date.now();
        if (!hover) setHover(true);
      }}
      className="h-full w-full flex flex-col select-none relative"
      style={{
        fontFamily: cfg.fontFamily || undefined,
        background: TRANSPARENT
          ? "transparent"
          : hover
            ? "#241d15"
            : "#1a1510",
        border: TRANSPARENT ? undefined : "1px solid rgba(255, 244, 220, 0.06)",
      }}
    >
      <div
        className={`flex-1 min-h-0 flex flex-col pointer-events-none ${
          nearTop ? "justify-start pt-1.5" : "justify-end pb-1.5"
        }`}
      >
        <div
          className={`relative flex flex-col items-center self-center max-w-full px-3 ${
            fullCardWidth ? "w-full" : "w-fit"
          }`}
        >
          {!nearTop && toolbarEl}

          <div
            ref={cardRef}
            className={`flex flex-col px-5 py-2 pointer-events-none transition-[background-color,border-color,box-shadow,opacity] duration-300 max-w-full ${
              fullCardWidth ? "w-full" : ""
            } ${isMinimal ? "rounded-xl" : "rounded-2xl"} ${alignCls}`}
            style={{
              ...boxBgStyle,
              opacity: contentOpacity,
              gap: `${cfg.lineGap}px`,
            }}
          >
            {data.synced && active ? (
              cfg.mode === "scroll" ? (
                <div
                  className="relative w-full overflow-hidden"
                  style={{
                    height: scrollViewportH,
                    WebkitMaskImage:
                      "linear-gradient(to bottom, transparent 0%, #000 10%, #000 90%, transparent 100%)",
                    maskImage:
                      "linear-gradient(to bottom, transparent 0%, #000 10%, #000 90%, transparent 100%)",
                  }}
                >
                  {([-2, -1, 0, 1, 2] as const).map((offset) => {
                    const idx = activeIdx + offset;
                    if (idx < 0 || idx >= syncedLines.length) return null;
                    const line = syncedLines[idx];
                    const isCurrent = offset === 0;
                    const slotY =
                      offset <= -2
                        ? -(sideLineH + cfg.lineGap)
                        : offset === -1
                          ? 0
                          : offset === 0
                            ? sideLineH + cfg.lineGap
                            : offset === 1
                              ? sideLineH + cfg.lineGap + mainSlotH + cfg.lineGap
                              : sideLineH + cfg.lineGap + mainSlotH + cfg.lineGap + sideLineH + cfg.lineGap;
                    const slotOpacity = offset === 0 ? 1 : Math.abs(offset) === 1 ? 0.78 : 0;

                    return (
                      <div
                        key={`${scrollEpoch}-${idx}`}
                        className={`absolute left-0 right-0 top-0 flex flex-col justify-center ${alignCls}`}
                        style={{
                          height: isCurrent ? mainSlotH : sideLineH,
                          transform: `translate3d(0, ${slotY}px, 0)`,
                          opacity: slotOpacity,
                          willChange: "transform, opacity",
                          transition:
                            "transform 420ms cubic-bezier(0.16, 1, 0.3, 1), opacity 340ms ease",
                        }}
                      >
                        {isCurrent ? (
                          <div
                            key={scrollDir === 1 ? "focus" : "static"}
                            className={`w-full max-w-full flex flex-col ${alignCls} ${
                              scrollDir === 1 ? "dlyrics-focus-in" : ""
                            }`}
                            style={{ transformOrigin: scrollOrigin }}
                          >
                            {renderMainLyricViewport(line.text)}
                            {hasScrollTrans && line.trans && (
                              <div
                                ref={transViewportRef}
                                className="relative w-full max-w-full overflow-hidden"
                                style={{
                                  textAlign: isTransOverflow
                                    ? "left"
                                    : cfg.align === "left"
                                      ? "left"
                                      : cfg.align === "right"
                                        ? "right"
                                        : "center",
                                }}
                              >
                                <div
                                  ref={transTrackRef}
                                  className="inline-block whitespace-nowrap align-top"
                                  style={{
                                    fontSize: fitTextFont(
                                      line.trans,
                                      transFont,
                                      Math.max(11, Math.round(transFont * 0.8)),
                                      availW
                                    ),
                                    fontWeight: sideWeight,
                                    lineHeight: 1.3,
                                    paddingInline: strokePad,
                                    color: cfg.colors.next,
                                    textShadow: textShadowStyle,
                                    willChange: "transform",
                                    ...strokeCss,
                                  }}
                                >
                                  {line.trans}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div
                            key={scrollDir === 1 && offset === -1 ? "settle" : "side"}
                            className={`whitespace-nowrap max-w-full overflow-hidden text-ellipsis ${
                              scrollDir === 1 && offset === -1 ? "dlyrics-settle-out" : ""
                            }`}
                            style={{
                              ...sideTextStyle,
                              fontSize: fitTextFont(line.text, sideFont, 11, availW),
                              paddingInline: strokePad,
                              transformOrigin: scrollOrigin,
                            }}
                          >
                            {line.text}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <>
                  {renderMainLyricViewport(active.text)}

                  {compactSubText && (
                    <div
                      className="whitespace-normal break-words max-w-full"
                      style={{
                        fontSize: compactSubFont,
                        fontWeight: sideWeight,
                        lineHeight: 1.3,
                        paddingInline: strokePad,
                        color: cfg.colors.next,
                        textShadow: textShadowStyle,
                        ...strokeCss,
                      }}
                    >
                      {compactSubText}
                    </div>
                  )}
                </>
              )
            ) : headerText ? (
              <div
                className="whitespace-normal break-words max-w-full"
                style={{
                  fontSize: headerFont,
                  fontWeight: cfg.fontWeight,
                  lineHeight: 1.3,
                  paddingInline: strokePad,
                  color: cfg.colors.unsung,
                  textShadow: textShadowStyle,
                  ...strokeCss,
                }}
              >
                {headerText}
              </div>
            ) : (
              <div
                className="whitespace-nowrap"
                style={{
                  fontSize: headerBaseFont,
                  fontWeight: cfg.fontWeight,
                  color: cfg.colors.unsung,
                  textShadow: textShadowStyle,
                  ...strokeCss,
                }}
              >
                {idleText}
              </div>
            )}
          </div>

          {nearTop && toolbarEl}

          {!locked && PLATFORM !== "macos" && (
            <div
              onMouseDown={startResize}
              className="absolute right-1 bottom-0 w-[20px] h-[20px] cursor-nwse-resize z-10 flex items-center justify-center pointer-events-auto"
              title={tr("拖动缩放", "Drag to resize")}
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                style={{ opacity: hover || DEBUG_HOVER ? 0.9 : 0 }}
              >
                <path
                  d="M9 1.5 L9 9 L1.5 9"
                  stroke="rgba(255,255,255,0.65)"
                  strokeWidth="1.5"
                  fill="none"
                />
              </svg>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<DesktopLyrics />);
