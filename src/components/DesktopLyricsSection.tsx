import { useEffect, useRef, useState } from "react";
import { RotateCcw, Subtitles } from "lucide-react";
import { api } from "../api";
import {
  DLYRICS_COLOR_PRESETS,
  DLYRICS_FONT_PRESETS,
  type DesktopLyricsAlign,
  type DesktopLyricsControlStyle,
  type DesktopLyricsMode,
  type DesktopLyricsOutline,
  type DesktopLyricsPauseBehavior,
} from "../dlyricsConfig";
import { useI18n } from "../i18n";
import { formatComboParts, getShortcuts, subscribeShortcuts } from "../shortcuts";
import { useStore } from "../store";
import { getMenubarLyricsColor, setMenubarLyricsColor } from "../store/menubar";
import {
  getTaskbarLyricsColor,
  getTaskbarLyricsDisplay,
  setTaskbarLyricsColor,
  setTaskbarLyricsDisplay,
} from "../store/taskbar";
import { Select } from "./Select";

interface DesktopLyricsSectionProps {
  sectionClass: string;
  isSkeuo: boolean;
  isLiquid: boolean;
  rowIdx: number;
  platform: string;
}

const COLOR_ITEMS = [
  { key: "sung", zh: "已唱", en: "Sung" },
  { key: "unsung", zh: "未唱", en: "Unsung" },
  { key: "next", zh: "副行", en: "Secondary" },
  { key: "stroke", zh: "描边", en: "Stroke" },
] as const;

function colorToHex(raw: string, fallback = "#ffffff"): string {
  const m = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) {
    return `#${[m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("")}`;
  }
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

export default function DesktopLyricsSection({
  sectionClass,
  isSkeuo,
  isLiquid,
  rowIdx,
  platform,
}: DesktopLyricsSectionProps) {
  const { tr } = useI18n();
  const secRef = useRef<HTMLElement>(null);
  const [focusedFlash, setFocusedFlash] = useState(false);
  const [previewLight, setPreviewLight] = useState(false);

  const desktopLyricsOn = useStore((s) => s.desktopLyricsOn);
  const desktopLyricsLock = useStore((s) => s.desktopLyricsLock);
  const openDesktopLyrics = useStore((s) => s.openDesktopLyrics);
  const closeDesktopLyrics = useStore((s) => s.closeDesktopLyrics);
  const unlockDesktopLyrics = useStore((s) => s.unlockDesktopLyrics);
  const dlyricsConfig = useStore((s) => s.dlyricsConfig);
  const setDlyricsConfig = useStore((s) => s.setDlyricsConfig);
  const resetDlyricsConfig = useStore((s) => s.resetDlyricsConfig);
  const resetDlyricsGeom = useStore((s) => s.resetDlyricsGeom);
  const lyricOffsetMs = useStore((s) => s.lyricOffsetMs);
  const setLyricOffsetMs = useStore((s) => s.setLyricOffsetMs);

  const menubarLyricsOn = useStore((s) => s.menubarLyricsOn);
  const setMenubarLyrics = useStore((s) => s.setMenubarLyrics);
  const taskbarLyricsOn = useStore((s) => s.taskbarLyricsOn);
  const setTaskbarLyrics = useStore((s) => s.setTaskbarLyrics);
  const [menubarColor, setMenubarColorState] = useState(() => getMenubarLyricsColor());
  const [installingExt, setInstallingExt] = useState(false);
  const [taskbarColor, setTaskbarColorState] = useState(() => getTaskbarLyricsColor());
  const [taskbarDisplay, setTaskbarDisplayState] = useState(() => getTaskbarLyricsDisplay());
  const [taskbarDisplays, setTaskbarDisplays] = useState<
    { id: string; name: string; primary: boolean; has_taskbar: boolean }[]
  >([]);
  const [shortcutCombo, setShortcutCombo] = useState(() => getShortcuts().toggleDesktopLyrics);

  useEffect(() => {
    if (platform === "windows") {
      api.taskbarLyricsListDisplays().then(setTaskbarDisplays).catch(() => {});
    }
  }, [platform]);

  useEffect(() => subscribeShortcuts(() => setShortcutCombo(getShortcuts().toggleDesktopLyrics)), []);

  useEffect(() => {
    let t = 0;
    const onFocus = () => {
      secRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      setFocusedFlash(true);
      window.clearTimeout(t);
      t = window.setTimeout(() => setFocusedFlash(false), 1600);
    };
    window.addEventListener("rm:focus-dlyrics-settings", onFocus);
    return () => {
      window.removeEventListener("rm:focus-dlyrics-settings", onFocus);
      window.clearTimeout(t);
    };
  }, []);

  const pillCls = (active: boolean) =>
    isSkeuo
      ? `skeuo-pill ${active ? "active" : ""}`
      : `px-3 py-1 rounded-full text-[12px] transition-colors ${
          active
            ? "text-[var(--accent-strong)] font-medium"
            : "text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--shade-hover)]"
        }`;
  const pillStyle = (active: boolean) =>
    !isSkeuo && active ? { background: "var(--accent-weak)" } : undefined;

  const isPresetFont = DLYRICS_FONT_PRESETS.some((f) => f.value === dlyricsConfig.fontFamily);
  const shortcutLabel = shortcutCombo ? formatComboParts(shortcutCombo).join(" + ") : tr("未设置", "Unbound");

  const previewMainSize = Math.round(22 * dlyricsConfig.fontScale);
  const previewSubSize = Math.max(11, Math.round(13 * dlyricsConfig.fontScale));
  const previewSideSize = Math.max(11, Math.round(13 * dlyricsConfig.fontScale));
  const previewSideWeight = Math.max(500, dlyricsConfig.fontWeight - 100);
  const previewTextShadow =
    dlyricsConfig.outline === "stroke"
      ? "0 2px 6px rgba(0,0,0,0.35)"
      : dlyricsConfig.outline === "shadow"
        ? "0 2px 12px rgba(0,0,0,0.6)"
        : "none";
  const previewStrokeStyle: React.CSSProperties =
    dlyricsConfig.outline === "stroke"
      ? {
          WebkitTextStroke: `${dlyricsConfig.strokeWidth}px ${dlyricsConfig.colors.stroke}`,
          paintOrder: "stroke fill",
        }
      : {};
  const alignClass =
    dlyricsConfig.align === "left"
      ? "items-start text-left"
      : dlyricsConfig.align === "right"
        ? "items-end text-right"
        : "items-center text-center";

  const previewMainLine = tr("山川湖海，昼夜星辰与共", "Stars & rivers across the quiet night");
  const previewPrevLine = tr("风吹过窗台，落在这一句", "A gentle breeze drifts past the sill");
  const previewNextLine = tr("下一句歌词预览效果", "Next lyric line preview");

  return (
    <section
      id="sec-dlyrics"
      ref={secRef}
      style={{ ["--row-idx" as string]: rowIdx }}
      className={`${sectionClass} transition-shadow duration-500 ${
        focusedFlash ? "ring-2 ring-[var(--accent)]" : ""
      }`}
    >
      {/* 标题与快捷复位 */}
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <Subtitles size={16} className="text-[var(--accent)]" />
          <h2 className="text-[14.5px] font-semibold">
            {tr("桌面歌词与系统栏歌词", "Desktop & System Bar Lyrics")}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="btn-secondary !py-1 !px-2.5 !text-[11.5px]"
            onClick={resetDlyricsGeom}
            title={tr("恢复窗口到默认居中位置和大小", "Reset window position and size to default")}
          >
            {tr("重置位置", "Reset Position")}
          </button>
          <button
            className="btn-secondary !py-1 !px-2.5 !text-[11.5px]"
            onClick={resetDlyricsConfig}
            title={tr("恢复桌面歌词所有样式参数为默认值", "Restore all style settings to default")}
          >
            <RotateCcw size={12} />
            {tr("恢复默认样式", "Reset Style")}
          </button>
        </div>
      </div>

      {/* 实时效果预览框 */}
      <div
        className="relative rounded-xl overflow-hidden border border-[var(--line)] mb-5 px-5 py-4 transition-colors"
        style={{
          background: previewLight
            ? "linear-gradient(135deg, #dce6f2 0%, #f1ede4 55%, #dbe9e2 100%)"
            : "linear-gradient(135deg, #171922 0%, #231e28 55%, #162229 100%)",
        }}
      >
        <div className="flex items-center justify-between mb-2">
          <span
            className="text-[10.5px] font-medium px-2 py-0.5 rounded-full"
            style={{
              background: previewLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.1)",
              color: previewLight ? "rgba(0,0,0,0.65)" : "rgba(255,255,255,0.7)",
            }}
          >
            {tr("实时效果预览", "Live Preview")}
          </span>
          <button
            className="text-[11px] px-2.5 py-0.5 rounded-full transition-colors"
            style={{
              background: previewLight ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.12)",
              color: previewLight ? "#1a1a1a" : "#f0f0f0",
            }}
            onClick={() => setPreviewLight((v) => !v)}
          >
            {previewLight ? tr("切换深色壁纸", "Dark Wallpaper") : tr("切换浅色壁纸", "Light Wallpaper")}
          </button>
        </div>

        <div
          className={`flex flex-col justify-center min-h-[76px] ${
            dlyricsConfig.mode === "vertical" ? "items-center" : alignClass
          }`}
          style={{
            opacity: dlyricsConfig.textOpacity,
            fontFamily: dlyricsConfig.fontFamily || undefined,
            gap: `${dlyricsConfig.lineGap}px`,
          }}
        >
          {dlyricsConfig.mode === "scroll" && (
            <div
              className="truncate max-w-full opacity-78"
              style={{
                fontSize: `${previewSideSize}px`,
                fontWeight: previewSideWeight,
                color: dlyricsConfig.colors.next,
                textShadow: previewTextShadow,
                ...previewStrokeStyle,
              }}
            >
              {previewPrevLine}
            </div>
          )}

          <div
            className="relative max-w-full overflow-hidden"
            style={{
              writingMode: dlyricsConfig.mode === "vertical" ? "vertical-rl" : undefined,
              maxHeight: dlyricsConfig.mode === "vertical" ? "130px" : undefined,
              textShadow: previewTextShadow,
            }}
          >
            <div
              className="whitespace-nowrap"
              style={{
                fontSize: `${previewMainSize}px`,
                fontWeight: dlyricsConfig.fontWeight,
                color: dlyricsConfig.colors.unsung,
                lineHeight: 1.25,
                clipPath:
                  dlyricsConfig.mode === "vertical"
                    ? "inset(62% 0 0 0)"
                    : "inset(0 0 0 62%)",
                ...previewStrokeStyle,
              }}
            >
              {previewMainLine}
            </div>
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                clipPath:
                  dlyricsConfig.mode === "vertical"
                    ? "inset(0 0 38% 0)"
                    : "inset(0 38% 0 0)",
              }}
              aria-hidden
            >
              <div
                className="whitespace-nowrap"
                style={{
                  fontSize: `${previewMainSize}px`,
                  fontWeight: dlyricsConfig.fontWeight,
                  color: dlyricsConfig.colors.sung,
                  lineHeight: 1.25,
                  ...previewStrokeStyle,
                }}
              >
                {previewMainLine}
              </div>
            </div>
          </div>

          {dlyricsConfig.mode === "scroll" ? (
            <div
              className="truncate max-w-full opacity-78"
              style={{
                fontSize: `${previewSideSize}px`,
                fontWeight: previewSideWeight,
                color: dlyricsConfig.colors.next,
                textShadow: previewTextShadow,
                ...previewStrokeStyle,
              }}
            >
              {previewNextLine}
            </div>
          ) : (
            dlyricsConfig.showSecondary &&
            dlyricsConfig.mode !== "vertical" && (
              <div
                className="truncate max-w-full"
                style={{
                  fontSize: `${previewSubSize}px`,
                  fontWeight: previewSideWeight,
                  color: dlyricsConfig.colors.next,
                  textShadow: previewTextShadow,
                  ...previewStrokeStyle,
                }}
              >
                {previewNextLine}
              </div>
            )
          )}
        </div>
      </div>

      {/* 1. 开关控制 */}
      <div className="flex items-center gap-4 flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("悬浮桌面歌词", "Desktop Lyrics")}
        </span>
        <button
          className={pillCls(desktopLyricsOn)}
          style={pillStyle(desktopLyricsOn)}
          onClick={() =>
            desktopLyricsOn
              ? desktopLyricsLock
                ? unlockDesktopLyrics()
                : closeDesktopLyrics()
              : openDesktopLyrics()
          }
        >
          {desktopLyricsOn
            ? desktopLyricsLock
              ? tr("已锁定（点按解锁）", "Locked (Click to Unlock)")
              : tr("已开启", "On")
            : tr("已关闭", "Off")}
        </button>
        <span className="text-[11.5px] text-[var(--ink-3)]">
          {tr(`快捷键 ${shortcutLabel}：开启 / 关闭 / 解锁`, `Shortcut ${shortcutLabel}: Toggle / Unlock`)}
        </span>
      </div>

      {/* 2. 排版模式 & 对齐 & 副行 */}
      <div className="flex items-center gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("排版模式", "Layout Mode")}
        </span>
        <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5 flex-wrap"}>
          {(
            [
              { key: "compact", label: tr("紧凑双行", "Compact") },
              { key: "scroll", label: tr("三行滚动", "3-Line Scroll") },
              { key: "vertical", label: tr("竖排", "Vertical") },
            ] as { key: DesktopLyricsMode; label: string }[]
          ).map((m) => (
            <button
              key={m.key}
              className={pillCls(dlyricsConfig.mode === m.key)}
              style={pillStyle(dlyricsConfig.mode === m.key)}
              onClick={() => setDlyricsConfig({ mode: m.key })}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {dlyricsConfig.mode !== "vertical" && (
        <div className="flex items-center gap-4 mt-3 flex-wrap">
          <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
            {tr("对齐与副行", "Align & Secondary")}
          </span>
          <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5"}>
            {(
              [
                { key: "left", label: tr("居左", "Left") },
                { key: "center", label: tr("居中", "Center") },
                { key: "right", label: tr("居右", "Right") },
              ] as { key: DesktopLyricsAlign; label: string }[]
            ).map((a) => (
              <button
                key={a.key}
                className={pillCls(dlyricsConfig.align === a.key)}
                style={pillStyle(dlyricsConfig.align === a.key)}
                onClick={() => setDlyricsConfig({ align: a.key })}
              >
                {a.label}
              </button>
            ))}
          </div>
          <button
            className={pillCls(dlyricsConfig.showSecondary)}
            style={pillStyle(dlyricsConfig.showSecondary)}
            onClick={() => setDlyricsConfig({ showSecondary: !dlyricsConfig.showSecondary })}
          >
            {dlyricsConfig.showSecondary
              ? tr("显示翻译 / 下一句", "Show Trans / Next")
              : tr("仅显示当前行", "Current Line Only")}
          </button>
        </div>
      )}

      {/* 3. 字体、字号、字重与轮廓描边 */}
      <div className="flex items-center gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("歌词字体", "Font Family")}
        </span>
        <Select
          value={isPresetFont ? dlyricsConfig.fontFamily : "__custom__"}
          className="!h-8 !text-[12px] min-w-[220px]"
          options={[
            ...DLYRICS_FONT_PRESETS.map((f) => ({
              value: f.value,
              label: tr(f.zh, f.en),
            })),
            ...(!isPresetFont
              ? [{ value: "__custom__", label: tr("自定义字体", "Custom Font") }]
              : []),
          ]}
          onChange={(v) => {
            if (v !== "__custom__") setDlyricsConfig({ fontFamily: v });
          }}
        />
        <input
          type="text"
          value={dlyricsConfig.fontFamily}
          placeholder={tr("可输入系统字体名，如 Microsoft YaHei", "Custom CSS font-family")}
          onChange={(e) => setDlyricsConfig({ fontFamily: e.target.value })}
          className="h-8 px-3 rounded-lg text-[12px] bg-[var(--surface-1)] border border-[var(--line)] text-[var(--ink)] min-w-[200px] flex-1 max-w-[280px] outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="flex items-center gap-4 mt-3 flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("字号与字重", "Size & Weight")}
        </span>
        <div className="flex items-center gap-2.5">
          <input
            type="range"
            min={0.7}
            max={1.6}
            step={0.05}
            value={dlyricsConfig.fontScale}
            onChange={(e) => setDlyricsConfig({ fontScale: Number(e.target.value) })}
            className="w-28 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-[12px] text-[var(--ink)] tabular-nums w-11">
            {Math.round(dlyricsConfig.fontScale * 100)}%
          </span>
        </div>
        <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5"}>
          {(
            [
              { w: 500, label: tr("常规", "Regular") },
              { w: 700, label: tr("加粗", "Bold") },
              { w: 800, label: tr("特粗", "Heavy") },
            ] as const
          ).map((fw) => (
            <button
              key={fw.w}
              className={pillCls(dlyricsConfig.fontWeight === fw.w)}
              style={pillStyle(dlyricsConfig.fontWeight === fw.w)}
              onClick={() => setDlyricsConfig({ fontWeight: fw.w })}
            >
              {fw.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-4 mt-3 flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("文字轮廓", "Text Outline")}
        </span>
        <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5"}>
          {(
            [
              { key: "none", label: tr("无描边", "None") },
              { key: "stroke", label: tr("清晰描边", "Crisp Stroke") },
              { key: "shadow", label: tr("柔和阴影", "Soft Shadow") },
            ] as { key: DesktopLyricsOutline; label: string }[]
          ).map((o) => (
            <button
              key={o.key}
              className={pillCls(dlyricsConfig.outline === o.key)}
              style={pillStyle(dlyricsConfig.outline === o.key)}
              onClick={() => setDlyricsConfig({ outline: o.key })}
            >
              {o.label}
            </button>
          ))}
        </div>
        {dlyricsConfig.outline === "stroke" && (
          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] text-[var(--ink-3)]">{tr("粗细", "Width")}</span>
            {[1, 2, 3].map((w) => (
              <button
                key={w}
                className={pillCls(dlyricsConfig.strokeWidth === w)}
                style={pillStyle(dlyricsConfig.strokeWidth === w)}
                onClick={() => setDlyricsConfig({ strokeWidth: w })}
              >
                {w}px
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center gap-6 mt-3 flex-wrap">
        <div className="flex items-center gap-4">
          <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
            {tr("文字透明度", "Text Opacity")}
          </span>
          <input
            type="range"
            min={0.4}
            max={1}
            step={0.05}
            value={dlyricsConfig.textOpacity}
            onChange={(e) => setDlyricsConfig({ textOpacity: Number(e.target.value) })}
            className="w-28 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-[12px] text-[var(--ink)] tabular-nums w-10">
            {Math.round(dlyricsConfig.textOpacity * 100)}%
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[12px] text-[var(--ink-2)]">{tr("行间距", "Line Gap")}</span>
          <input
            type="range"
            min={2}
            max={20}
            step={1}
            value={dlyricsConfig.lineGap}
            onChange={(e) => setDlyricsConfig({ lineGap: Number(e.target.value) })}
            className="w-24 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-[12px] text-[var(--ink)] tabular-nums w-9">
            {dlyricsConfig.lineGap}px
          </span>
        </div>
      </div>

      {/* 4. 配色方案与取色器 */}
      <div className="flex items-start gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0 pt-1">
          {tr("歌词配色", "Colors")}
        </span>
        <div className="flex flex-col gap-3 flex-1 min-w-[260px]">
          <div className="flex items-center gap-2 flex-wrap">
            {DLYRICS_COLOR_PRESETS.map((p) => {
              const active =
                p.colors.sung === dlyricsConfig.colors.sung &&
                p.colors.unsung === dlyricsConfig.colors.unsung;
              return (
                <button
                  key={p.key}
                  onClick={() => setDlyricsConfig({ colors: { ...p.colors } })}
                  className={
                    isSkeuo
                      ? `skeuo-pill !py-1 !px-2.5 flex items-center gap-1.5 ${active ? "active" : ""}`
                      : `px-2.5 py-1 rounded-full text-[11.5px] flex items-center gap-1.5 border transition-colors ${
                          active
                            ? "border-[var(--accent)] text-[var(--accent-strong)] font-medium"
                            : "border-[var(--line)] text-[var(--ink-2)] hover:text-[var(--ink)]"
                        }`
                  }
                  style={!isSkeuo && active ? { background: "var(--accent-weak)" } : undefined}
                >
                  <span
                    className="w-3 h-3 rounded-full inline-block"
                    style={{ background: p.colors.sung }}
                  />
                  {tr(p.zh, p.en)}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-5 flex-wrap">
            {COLOR_ITEMS.filter((c) => c.key !== "stroke" || dlyricsConfig.outline === "stroke").map((c) => {
              const hex = colorToHex(dlyricsConfig.colors[c.key]);
              return (
                <label
                  key={c.key}
                  className="flex items-center gap-1.5 cursor-pointer"
                  title={tr(`${c.zh}颜色（点击选择）`, `${c.en} color (click to pick)`)}
                >
                  <span
                    className="w-5 h-5 rounded-full inline-block"
                    style={{
                      background: hex,
                      boxShadow: "0 0 0 1px var(--line), inset 0 0 0 1px rgba(0,0,0,0.06)",
                    }}
                  />
                  <span className="text-[11.5px] text-[var(--ink-2)]">{tr(c.zh, c.en)}</span>
                  <input
                    type="color"
                    value={hex}
                    onChange={(e) =>
                      setDlyricsConfig({
                        colors: { ...dlyricsConfig.colors, [c.key]: e.target.value },
                      })
                    }
                    className="w-0 h-0 opacity-0"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. 暂停行为与控制条风格 */}
      <div className="flex items-center gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("暂停时显示", "When Paused")}
        </span>
        <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5"}>
          {(
            [
              { key: "keep", label: tr("保持显示", "Keep Visible") },
              { key: "dim", label: tr("变淡隐身", "Dim") },
              { key: "hide", label: tr("隐藏文字", "Hide Text") },
            ] as { key: DesktopLyricsPauseBehavior; label: string }[]
          ).map((pb) => (
            <button
              key={pb.key}
              className={pillCls(dlyricsConfig.pauseBehavior === pb.key)}
              style={pillStyle(dlyricsConfig.pauseBehavior === pb.key)}
              onClick={() => setDlyricsConfig({ pauseBehavior: pb.key })}
            >
              {pb.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-4 mt-3 flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("悬停控制条", "Hover Toolbar")}
        </span>
        <div className={isSkeuo ? "skeuo-segmented" : "flex items-center gap-1.5"}>
          {(
            [
              { key: "glass", label: tr("毛玻璃胶囊", "Frosted Glass") },
              { key: "minimal", label: tr("简约半透明底", "Minimal Flat") },
            ] as { key: DesktopLyricsControlStyle; label: string }[]
          ).map((cs) => (
            <button
              key={cs.key}
              className={pillCls(dlyricsConfig.controlStyle === cs.key)}
              style={pillStyle(dlyricsConfig.controlStyle === cs.key)}
              onClick={() => setDlyricsConfig({ controlStyle: cs.key })}
            >
              {cs.label}
            </button>
          ))}
        </div>
      </div>

      {/* 6. 歌词时间偏移微调 */}
      <div className="flex items-center gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
        <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
          {tr("歌词时间偏移", "Lyrics Offset")}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            className="btn-secondary !py-1 !px-2.5 !text-[11.5px] whitespace-nowrap shrink-0"
            onClick={() => setLyricOffsetMs(lyricOffsetMs - 50)}
            title={tr("延后 50ms（歌词偏快时点此）", "Delay 50ms (if lyrics are early)")}
          >
            -50ms
          </button>
          <span className="text-[12px] text-[var(--ink)] tabular-nums min-w-[84px] text-center whitespace-nowrap shrink-0">
            {lyricOffsetMs === 0
              ? "0 ms"
              : lyricOffsetMs < 0
                ? tr(`延后 ${-lyricOffsetMs}ms`, `Delay ${-lyricOffsetMs}ms`)
                : tr(`提前 ${lyricOffsetMs}ms`, `Ahead ${lyricOffsetMs}ms`)}
          </span>
          <button
            className="btn-secondary !py-1 !px-2.5 !text-[11.5px] whitespace-nowrap shrink-0"
            onClick={() => setLyricOffsetMs(lyricOffsetMs + 50)}
            title={tr("提前 50ms（歌词偏慢时点此）", "Advance 50ms (if lyrics are late)")}
          >
            +50ms
          </button>
          {lyricOffsetMs !== 0 && (
            <button
              className="btn-secondary !py-1 !px-2.5 !text-[11px] ml-1 whitespace-nowrap shrink-0"
              onClick={() => setLyricOffsetMs(0)}
            >
              {tr("归零", "Reset")}
            </button>
          )}
        </div>
        <span className="text-[11.5px] text-[var(--ink-3)] min-w-0 leading-snug">
          {tr(
            "已自动补偿声卡缓冲；使用蓝牙耳机等高延迟设备时可继续调负延后",
            "Audio buffer delay is auto-compensated; lower further for high-latency Bluetooth headphones"
          )}
        </span>
      </div>

      {/* 7. 菜单栏歌词（Linux/GNOME） */}
      {platform === "linux" && (
        <div className="mt-4 pt-4 border-t border-[var(--line)]">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
              {tr("菜单栏歌词", "Top Bar Lyrics")}
            </span>
            <button
              className={pillCls(menubarLyricsOn)}
              style={pillStyle(menubarLyricsOn)}
              onClick={() => setMenubarLyrics(!menubarLyricsOn)}
            >
              {menubarLyricsOn ? tr("已开启", "On") : tr("已关闭", "Off")}
            </button>
            <button
              className="btn-secondary !py-1 !px-2.5 !text-[11px]"
              disabled={installingExt}
              onClick={async () => {
                setInstallingExt(true);
                try {
                  useStore.getState().toast(await api.menubarExtensionInstall(), "info");
                } catch (e) {
                  useStore.getState().toast(String(e), "error");
                } finally {
                  setInstallingExt(false);
                }
              }}
            >
              {installingExt
                ? tr("安装中…", "Installing…")
                : tr("安装 GNOME 扩展", "Install GNOME Extension")}
            </button>
            <label
              className="relative w-7 h-7 shrink-0 overflow-hidden rounded-full cursor-pointer transition-transform hover:scale-110"
              style={{
                background: menubarColor || "var(--shade-strong)",
                boxShadow: "0 0 0 1px var(--line), inset 0 0 0 1px rgba(0,0,0,0.06)",
              }}
              title={tr("顶栏歌词颜色", "Top bar lyrics color")}
            >
              {!menubarColor && (
                <span className="absolute inset-0 flex items-center justify-center text-[9px] text-[var(--ink-3)]">
                  {tr("默认", "Auto")}
                </span>
              )}
              <input
                type="color"
                value={menubarColor || "#ffffff"}
                onChange={(e) => {
                  setMenubarColorState(e.target.value);
                  setMenubarLyricsColor(e.target.value);
                }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </label>
            {menubarColor && (
              <button
                className="btn-secondary !py-1 !px-2.5 !text-[11px]"
                onClick={() => {
                  setMenubarColorState("");
                  setMenubarLyricsColor("");
                }}
              >
                {tr("默认", "Default")}
              </button>
            )}
          </div>
          <p className="text-[11.5px] text-[var(--ink-3)] mt-2">
            {tr(
              "在系统顶栏显示当前歌词行，与悬浮歌词相互独立；色块可自定义文字颜色（默认跟随顶栏主题）。首次使用先点「安装 GNOME 扩展」；Wayland 下安装后需注销并重新登录一次扩展才会出现。",
              'Shows the current lyric line in the system top bar independently from desktop lyrics. Color follows your top bar theme by default. Click "Install GNOME Extension" first (on Wayland, log out and back in for it to appear).'
            )}
          </p>
        </div>
      )}

      {/* 8. 任务栏歌词（Windows） */}
      {platform === "windows" && (
        <div className="flex items-center gap-4 mt-4 pt-4 border-t border-[var(--line)] flex-wrap">
          <span className="text-[12.5px] text-[var(--ink-2)] min-w-[116px] shrink-0">
            {tr("任务栏歌词", "Taskbar Lyrics")}
          </span>
          <button
            className={pillCls(taskbarLyricsOn)}
            style={pillStyle(taskbarLyricsOn)}
            onClick={() => setTaskbarLyrics(!taskbarLyricsOn)}
          >
            {taskbarLyricsOn ? tr("已开启", "On") : tr("已关闭", "Off")}
          </button>
          <Select
            value={taskbarDisplay}
            className="!h-7 !text-[11.5px] min-w-[175px]"
            options={[
              { value: "all", label: tr("全部显示器", "All Displays") },
              ...taskbarDisplays.map((d) => ({
                value: d.id,
                label: `${d.primary ? tr("主显示器", "Primary") : tr("副屏", "Secondary")} · ${d.name}${d.has_taskbar ? "" : tr("（无任务栏）", " (No taskbar)")}`,
              })),
            ]}
            onChange={(v) => {
              setTaskbarDisplayState(v);
              setTaskbarLyricsDisplay(v);
            }}
          />
          <label
            className="relative w-7 h-7 shrink-0 overflow-hidden rounded-full cursor-pointer transition-transform hover:scale-110"
            style={{
              background: taskbarColor || "var(--shade-strong)",
              boxShadow: "0 0 0 1px var(--line), inset 0 0 0 1px rgba(0,0,0,0.06)",
            }}
            title={tr("任务栏歌词颜色", "Taskbar lyrics color")}
          >
            {!taskbarColor && (
              <span className="absolute inset-0 flex items-center justify-center text-[9px] text-[var(--ink-3)]">
                {tr("默认", "Auto")}
              </span>
            )}
            <input
              type="color"
              value={taskbarColor || "#ffffff"}
              onChange={(e) => {
                setTaskbarColorState(e.target.value);
                setTaskbarLyricsColor(e.target.value);
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </label>
          {taskbarColor && (
            <button
              className="btn-secondary !py-1 !px-2.5 !text-[11px]"
              onClick={() => {
                setTaskbarColorState("");
                setTaskbarLyricsColor("");
              }}
            >
              {tr("默认", "Default")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
