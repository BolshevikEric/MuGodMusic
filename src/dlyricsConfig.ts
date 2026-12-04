//! 桌面歌词配置模型、预设配色与持久化读写（主窗口设置面板与副窗口共享）。
import { DLYRICS_DEFAULT_COLORS, loadDesktopLyricsColors, saveDesktopLyricsColors } from "./theme";

export type DesktopLyricsMode = "compact" | "scroll" | "vertical";
export type DesktopLyricsAlign = "left" | "center" | "right";
export type DesktopLyricsOutline = "none" | "shadow" | "stroke";
export type DesktopLyricsPauseBehavior = "keep" | "dim" | "hide";
export type DesktopLyricsControlStyle = "glass" | "minimal";

export interface DesktopLyricsConfig {
  mode: DesktopLyricsMode;
  showSecondary: boolean;
  align: DesktopLyricsAlign;
  fontFamily: string;
  fontScale: number;
  fontWeight: 500 | 700 | 800;
  lineGap: number;
  outline: DesktopLyricsOutline;
  strokeWidth: number;
  textOpacity: number;
  pauseBehavior: DesktopLyricsPauseBehavior;
  controlStyle: DesktopLyricsControlStyle;
  colors: {
    sung: string;
    unsung: string;
    next: string;
    stroke: string;
  };
}

const STORAGE_KEY = "mugodmusic.dlyrics.config";

export const DEFAULT_DLYRICS_CONFIG: DesktopLyricsConfig = {
  mode: "compact",
  showSecondary: true,
  align: "center",
  fontFamily: "",
  fontScale: 1,
  fontWeight: 800,
  lineGap: 6,
  outline: "stroke",
  strokeWidth: 2,
  textOpacity: 1,
  pauseBehavior: "keep",
  controlStyle: "glass",
  colors: {
    sung: DLYRICS_DEFAULT_COLORS.sung,
    unsung: DLYRICS_DEFAULT_COLORS.unsung,
    next: DLYRICS_DEFAULT_COLORS.next,
    stroke: "rgba(0,0,0,0.85)",
  },
};

export interface DesktopLyricsPreset {
  key: string;
  zh: string;
  en: string;
  colors: DesktopLyricsConfig["colors"];
}

export const DLYRICS_COLOR_PRESETS: DesktopLyricsPreset[] = [
  {
    key: "amber",
    zh: "琥珀暖金",
    en: "Amber Gold",
    colors: {
      sung: "#ffc45e",
      unsung: "rgba(255,255,255,0.92)",
      next: "rgba(230,168,82,0.85)",
      stroke: "rgba(0,0,0,0.85)",
    },
  },
  {
    key: "lx",
    zh: "翠绿清新",
    en: "Emerald",
    colors: {
      sung: "#07c556",
      unsung: "#ffffff",
      next: "rgba(220,255,234,0.85)",
      stroke: "rgba(0,0,0,0.78)",
    },
  },
  {
    key: "ice",
    zh: "海盐冰蓝",
    en: "Ice Blue",
    colors: {
      sung: "#56ccf2",
      unsung: "#f4f9ff",
      next: "rgba(180,225,255,0.85)",
      stroke: "rgba(10,20,38,0.85)",
    },
  },
  {
    key: "sakura",
    zh: "樱粉柔光",
    en: "Sakura",
    colors: {
      sung: "#ff7eb3",
      unsung: "#fff7fb",
      next: "rgba(255,195,222,0.86)",
      stroke: "rgba(42,10,26,0.82)",
    },
  },
];

export const DLYRICS_FONT_PRESETS: { value: string; zh: string; en: string }[] = [
  { value: "", zh: "跟随系统默认", en: "System Default" },
  {
    value: '"Segoe UI Variable Text", "Microsoft YaHei UI", "PingFang SC", sans-serif',
    zh: "现代无衬线（微软雅黑 / 苹方）",
    en: "Modern Sans",
  },
  {
    value: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Microsoft YaHei UI", sans-serif',
    zh: "圆润黑体（HarmonyOS / MiSans）",
    en: "Rounded Sans",
  },
  {
    value: '"Noto Serif SC", "Songti SC", "SimSun", Georgia, serif',
    zh: "人文衬线（宋体 / 思源宋体）",
    en: "Serif",
  },
  {
    value: '"KaiTi", "STKaiti", "BiauKai", cursive',
    zh: "手写楷体",
    en: "KaiTi / Script",
  },
];

export function normalizeDlyricsConfig(raw?: Partial<DesktopLyricsConfig> | null): DesktopLyricsConfig {
  const base = DEFAULT_DLYRICS_CONFIG;
  if (!raw) return base;
  const clamp = (n: number, min: number, max: number, fb: number) =>
    Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  const mode: DesktopLyricsMode =
    raw.mode === "scroll" || raw.mode === "vertical" ? raw.mode : "compact";
  const align: DesktopLyricsAlign =
    raw.align === "left" || raw.align === "right" ? raw.align : "center";
  const outline: DesktopLyricsOutline =
    raw.outline === "none" || raw.outline === "shadow" || raw.outline === "stroke"
      ? raw.outline
      : base.outline;
  const pauseBehavior: DesktopLyricsPauseBehavior =
    raw.pauseBehavior === "dim" || raw.pauseBehavior === "hide" ? raw.pauseBehavior : "keep";
  const controlStyle: DesktopLyricsControlStyle =
    raw.controlStyle === "minimal" ? "minimal" : "glass";
  const fw = raw.fontWeight === 500 || raw.fontWeight === 700 || raw.fontWeight === 800
    ? raw.fontWeight
    : base.fontWeight;
  return {
    mode,
    showSecondary: typeof raw.showSecondary === "boolean" ? raw.showSecondary : base.showSecondary,
    align,
    fontFamily: typeof raw.fontFamily === "string" ? raw.fontFamily : base.fontFamily,
    fontScale: clamp(Number(raw.fontScale), 0.7, 1.6, base.fontScale),
    fontWeight: fw,
    lineGap: Math.round(clamp(Number(raw.lineGap), 2, 20, base.lineGap)),
    outline,
    strokeWidth: clamp(Number(raw.strokeWidth), 1, 3, base.strokeWidth),
    textOpacity: clamp(Number(raw.textOpacity), 0.4, 1, base.textOpacity),
    pauseBehavior,
    controlStyle,
    colors: {
      sung: raw.colors?.sung || base.colors.sung,
      unsung: raw.colors?.unsung || base.colors.unsung,
      next: raw.colors?.next || base.colors.next,
      stroke: raw.colors?.stroke || base.colors.stroke,
    },
  };
}

export function loadDesktopLyricsConfig(): DesktopLyricsConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // 首次升级：兼容继承旧版三色配置
      const legacy = loadDesktopLyricsColors();
      return normalizeDlyricsConfig({
        colors: {
          ...DEFAULT_DLYRICS_CONFIG.colors,
          sung: legacy.sung,
          unsung: legacy.unsung,
          next: legacy.next,
        },
      });
    }
    return normalizeDlyricsConfig(JSON.parse(raw) as Partial<DesktopLyricsConfig>);
  } catch {
    return DEFAULT_DLYRICS_CONFIG;
  }
}

export function saveDesktopLyricsConfig(cfg: DesktopLyricsConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    saveDesktopLyricsColors({
      sung: cfg.colors.sung,
      unsung: cfg.colors.unsung,
      next: cfg.colors.next,
    });
  } catch {}
}
