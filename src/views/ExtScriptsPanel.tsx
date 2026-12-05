import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Code2,
  FileCode2,
  FlaskConical,
  Link2,
  Loader2,
  RefreshCw,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useStore } from "../store";
import type { ExtScriptView } from "../types";
import Modal from "../components/Modal";

const PLATFORM_LABELS: Record<string, { zh: string; en: string }> = {
  wy: { zh: "网易云", en: "NetEase" },
  tx: { zh: "QQ音乐", en: "QQ" },
  kg: { zh: "酷狗", en: "Kugou" },
  kw: { zh: "酷我", en: "Kuwo" },
  mg: { zh: "咪咕", en: "Migu" },
  qs: { zh: "汽水", en: "Qishui" },
  mix: { zh: "聚合", en: "Mix" },
};

function SwitchPill({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full transition-colors relative shrink-0 ${
        checked ? "bg-[var(--accent)]" : "bg-[var(--shade-hover)]"
      }`}
      style={{
        border: "1px solid var(--line)",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        className={`block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-[17px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}

export default function ExtScriptsPanel() {
  const { tr } = useI18n();
  const uiTheme = useStore((s) => s.uiTheme);
  const toast = useStore((s) => s.toast);
  const playbackFallbackEnabled = useStore((s) => s.playbackFallbackEnabled);
  const setPlaybackFallbackEnabled = useStore((s) => s.setPlaybackFallbackEnabled);
  const extScriptFallbackEnabled = useStore((s) => s.extScriptFallbackEnabled);
  const setExtScriptFallbackEnabled = useStore((s) => s.setExtScriptFallbackEnabled);
  const extScriptAutoUpdate = useStore((s) => s.extScriptAutoUpdate);
  const setExtScriptAutoUpdate = useStore((s) => s.setExtScriptAutoUpdate);

  const isLiquid = uiTheme === "liquid";
  const [scripts, setScripts] = useState<ExtScriptView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);

  // URL 导入 / 粘贴导入
  const [importUrl, setImportUrl] = useState("");
  const [importingUrl, setImportingUrl] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteCode, setPasteCode] = useState("");
  const [importingPaste, setImportingPaste] = useState(false);

  // 配置编辑弹窗
  const [cfgScript, setCfgScript] = useState<ExtScriptView | null>(null);
  const [cfgDraft, setCfgDraft] = useState<Record<string, string>>({});
  const [savingCfg, setSavingCfg] = useState(false);

  // 测试解析弹窗
  const [testScript, setTestScript] = useState<ExtScriptView | null>(null);
  const [testPlatform, setTestPlatform] = useState("netease");
  const [testSongId, setTestSongId] = useState("186016");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setLoading(true);
    try {
      const list = await api.extScriptsList();
      setScripts(list);
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const code = await file.text();
      const item = await api.extScriptImport(code);
      toast(
        tr(`已导入音源脚本「${item.name}」v${item.version}`, `Imported "${item.name}" v${item.version}`),
        "success"
      );
      await refresh();
    } catch (err) {
      toast(String(err), "error");
    }
  };

  const handleImportUrl = async () => {
    const u = importUrl.trim();
    if (!u || importingUrl) return;
    setImportingUrl(true);
    try {
      const item = await api.extScriptImportUrl(u);
      setImportUrl("");
      toast(
        tr(`已从 URL 导入「${item.name}」v${item.version}`, `Imported "${item.name}" v${item.version}`),
        "success"
      );
      await refresh();
    } catch (err) {
      toast(String(err), "error");
    } finally {
      setImportingUrl(false);
    }
  };

  const handleImportPaste = async () => {
    const code = pasteCode.trim();
    if (!code || importingPaste) return;
    setImportingPaste(true);
    try {
      const item = await api.extScriptImport(code);
      setPasteOpen(false);
      setPasteCode("");
      toast(
        tr(`已导入音源脚本「${item.name}」v${item.version}`, `Imported "${item.name}" v${item.version}`),
        "success"
      );
      await refresh();
    } catch (err) {
      toast(String(err), "error");
    } finally {
      setImportingPaste(false);
    }
  };

  const toggleEnabled = async (item: ExtScriptView) => {
    setBusyId(item.id);
    try {
      await api.extScriptSetEnabled(item.id, !item.enabled);
      await refresh();
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusyId(null);
    }
  };

  const moveUp = async (idx: number) => {
    if (idx <= 0) return;
    const next = scripts.slice();
    const [picked] = next.splice(idx, 1);
    next.splice(idx - 1, 0, picked);
    setScripts(next);
    try {
      await api.extScriptReorder(next.map((x) => x.id));
    } catch (e) {
      toast(String(e), "error");
      await refresh();
    }
  };

  const handleDelete = async (item: ExtScriptView) => {
    setBusyId(item.id);
    try {
      await api.extScriptDelete(item.id);
      toast(tr(`已删除脚本「${item.name}」`, `Deleted "${item.name}"`), "info");
      await refresh();
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckOne = async (item: ExtScriptView) => {
    setBusyId(item.id);
    try {
      const upd = await api.extScriptCheckUpdate(item.id);
      await refresh();
      if (upd) {
        toast(
          tr(`发现新版本 ${upd.version}（${item.name}）`, `Update ${upd.version} available (${item.name})`),
          "info"
        );
      } else {
        toast(tr(`「${item.name}」已是最新版本`, `"${item.name}" is up to date`), "success");
      }
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyUpdate = async (item: ExtScriptView) => {
    setBusyId(item.id);
    try {
      const updated = await api.extScriptApplyUpdate(item.id);
      toast(
        tr(`已更新「${updated.name}」至 v${updated.version}`, `Updated "${updated.name}" to v${updated.version}`),
        "success"
      );
      await refresh();
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCheckAll = async () => {
    setCheckingAll(true);
    try {
      const updated = await api.extScriptCheckAllUpdates();
      await refresh();
      if (updated.length > 0) {
        toast(
          tr(`完成更新检查：${updated.length} 个脚本有新版本/已更新`, `${updated.length} script(s) updated/have updates`),
          "success"
        );
      } else {
        toast(tr("所有启用的脚本均为最新版本", "All enabled scripts are up to date"), "info");
      }
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setCheckingAll(false);
    }
  };

  const openConfigModal = (item: ExtScriptView) => {
    const keys = Array.from(
      new Set([
        ...(item.configKeys ?? []),
        ...Object.keys(item.defaultConfig ?? {}),
        ...Object.keys(item.config ?? {}),
      ])
    );
    const merged: Record<string, string> = {};
    for (const k of keys) {
      const val =
        item.config?.[k] !== undefined ? item.config[k] : item.defaultConfig?.[k];
      merged[k] = val == null ? "" : String(val);
    }
    setCfgDraft(merged);
    setCfgScript(item);
  };

  const saveConfig = async () => {
    if (!cfgScript || savingCfg) return;
    setSavingCfg(true);
    try {
      await api.extScriptUpdateConfig(cfgScript.id, JSON.stringify(cfgDraft));
      toast(tr("脚本配置已保存", "Script configuration saved"), "success");
      setCfgScript(null);
      await refresh();
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setSavingCfg(false);
    }
  };

  const runTest = async () => {
    if (!testScript || !testSongId.trim() || testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.extScriptTest(testScript.id, testPlatform, testSongId.trim());
      setTestResult(
        tr(
          `解析成功 [${res.provider} / ${res.quality}]:\n${res.url}`,
          `Resolved [${res.provider} / ${res.quality}]:\n${res.url}`
        )
      );
    } catch (e) {
      setTestResult(tr(`解析失败: ${e}`, `Resolve failed: ${e}`));
    } finally {
      setTesting(false);
    }
  };

  const cardClass = isLiquid
    ? "rounded-2xl p-4 bg-[var(--shade)] border border-[var(--line)]"
    : "glass rounded-2xl p-4";

  return (
    <div className={`flex-1 min-h-0 flex flex-col gap-3.5 ${isLiquid ? "pb-[96px]" : "pb-4"} anim-fade`}>
      {/* 优先级路由与控制开关卡片 */}
      <div className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
          <div>
            <div className="text-[14px] font-semibold">
              {tr("播放换源与音源脚本策略", "Playback Fallback & Script Strategy")}
            </div>
            <div className="text-[11.5px] text-[var(--ink-3)] mt-0.5">
              {tr(
                "搜索仍走原网易云 / QQ / 酷狗模块；播放按「① 歌曲原源 > ② 原有三源(策略B) > ③ 音源脚本」逐级兜底",
                "Search stays on native NetEase / QQ / Kugou; playback falls back: Original > Native Trio (Strategy B) > Scripts"
              )}
            </div>
          </div>
          <button
            className="btn-secondary h-8 px-3 text-[12px] flex items-center gap-1.5"
            disabled={checkingAll || !scripts.length}
            onClick={handleCheckAll}
          >
            {checkingAll ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {tr("检查全部更新", "Check Updates")}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3">
          <div className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 bg-[var(--shade)] border border-[var(--line)]">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium">
                {tr("自动换源（策略 B）", "Auto Fallback (Strategy B)")}
              </div>
              <div className="text-[11px] text-[var(--ink-3)] mt-0.5 leading-snug">
                {tr(
                  "无版权/下架/未登录/无VIP时跨平台同曲替换；三源均未登录且开脚本则直连脚本",
                  "Match same track across native sources on copyright/auth/VIP errors"
                )}
              </div>
            </div>
            <SwitchPill
              checked={playbackFallbackEnabled}
              onChange={setPlaybackFallbackEnabled}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 bg-[var(--shade)] border border-[var(--line)]">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium">
                {tr("启用音源脚本兜底", "Enable Script Fallback")}
              </div>
              <div className="text-[11px] text-[var(--ink-3)] mt-0.5 leading-snug">
                {tr(
                  "总开关：打开后才会在原源和三源均不可播时调用以下音源脚本解析",
                  "Master switch: only run imported scripts after native sources fail"
                )}
              </div>
            </div>
            <SwitchPill
              checked={extScriptFallbackEnabled}
              onChange={setExtScriptFallbackEnabled}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 bg-[var(--shade)] border border-[var(--line)]">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium">
                {tr("脚本自动更新", "Auto-Update Scripts")}
              </div>
              <div className="text-[11px] text-[var(--ink-3)] mt-0.5 leading-snug">
                {tr(
                  "检测到脚本内置更新接口或源地址有新版时自动安全替换并保留配置",
                  "Automatically update scripts with built-in/URL updaters while keeping config"
                )}
              </div>
            </div>
            <SwitchPill
              checked={extScriptAutoUpdate}
              onChange={setExtScriptAutoUpdate}
            />
          </div>
        </div>
      </div>

      {/* 脚本导入条 */}
      <div className={cardClass}>
        <div className="text-[13px] font-semibold mb-2.5">
          {tr("导入音源脚本（支持 CeruMusic v3 插件脚本）", "Import Audio Script (CeruMusic v3 compatible)")}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".js,.cjs,.mjs,.txt"
            className="hidden"
            onChange={handleFilePick}
          />
          <button
            className="btn-primary h-9 px-3.5 text-[12.5px] flex items-center gap-1.5 shrink-0"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            {tr("导入本地 .js", "Import .js File")}
          </button>
          <button
            className="btn-secondary h-9 px-3 text-[12.5px] flex items-center gap-1.5 shrink-0"
            onClick={() => setPasteOpen(true)}
          >
            <Code2 size={14} />
            {tr("粘贴脚本代码", "Paste Script")}
          </button>
          <div className="flex-1 min-w-[220px] flex items-center gap-2">
            <div className="relative flex-1">
              <Link2
                size={13.5}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-3)]"
              />
              <input
                type="url"
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleImportUrl();
                }}
                placeholder={tr("https://... 远程脚本 URL（支持自动更新跟踪）", "https://... Remote script URL")}
                className={
                  isLiquid
                    ? "liquid-input w-full h-9 rounded-lg pl-8 pr-3 text-[12px]"
                    : "w-full h-9 rounded-lg bg-[var(--shade)] border border-[var(--line)] pl-8 pr-3 text-[12px]"
                }
              />
            </div>
            <button
              className="btn-secondary h-9 px-3 text-[12px] shrink-0 flex items-center gap-1"
              disabled={!importUrl.trim() || importingUrl}
              onClick={handleImportUrl}
            >
              {importingUrl ? <Loader2 size={13} className="animate-spin" /> : null}
              {tr("从 URL 导入", "Import URL")}
            </button>
          </div>
        </div>
      </div>

      {/* 已导入脚本列表 */}
      {loading ? (
        <div className="text-[12.5px] text-[var(--ink-3)] text-center py-10">
          {tr("加载音源脚本中…", "Loading scripts…")}
        </div>
      ) : scripts.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-[var(--ink-3)]">
          <FileCode2 size={28} />
          <div className="text-[13px]">
            {tr("尚未导入任何音源脚本", "No audio scripts imported yet")}
          </div>
          <div className="text-[11.5px]">
            {tr(
              "点击上方「导入本地 .js」或粘贴脚本即可添加（需打开「启用音源脚本兜底」开关生效）",
              "Click Import .js File above to add a script"
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {scripts.map((s, idx) => {
            const busy = busyId === s.id;
            return (
              <div key={s.id} className={cardClass}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold truncate">{s.name}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-weak)] text-[var(--accent-strong)] font-medium">
                        v{s.version}
                      </span>
                      {s.author && (
                        <span className="text-[11.5px] text-[var(--ink-3)]">
                          {tr(`作者: ${s.author}`, `by ${s.author}`)}
                        </span>
                      )}
                      {idx === 0 && (
                        <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--shade)] text-[var(--ink-2)] border border-[var(--line)]">
                          {tr("首选脚本", "Primary")}
                        </span>
                      )}
                    </div>
                    {s.description && (
                      <div className="text-[12px] text-[var(--ink-2)] mt-1 line-clamp-2">
                        {s.description}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      {s.providers.map((p) => {
                        const lbl = PLATFORM_LABELS[p.id];
                        return (
                          <span
                            key={p.id}
                            className="text-[10.5px] px-2 py-0.5 rounded bg-[var(--shade)] text-[var(--ink-2)] border border-[var(--line)]"
                            title={p.qualities.join(", ")}
                          >
                            {lbl ? tr(lbl.zh, lbl.en) : p.name || p.id}
                          </span>
                        );
                      })}
                      <span className="text-[11px] text-[var(--ink-3)] ml-1">
                        ID: {s.id}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <SwitchPill
                      checked={s.enabled}
                      disabled={busy}
                      onChange={() => toggleEnabled(s)}
                    />
                    {idx > 0 && (
                      <button
                        className="btn-ghost h-8 w-8 p-0 flex items-center justify-center"
                        title={tr("上移优先级", "Move up priority")}
                        onClick={() => moveUp(idx)}
                      >
                        <ArrowUp size={14} />
                      </button>
                    )}
                    <button
                      className="btn-ghost h-8 w-8 p-0 flex items-center justify-center"
                      title={tr("配置参数 (apiUrl / apiKey 等)", "Edit script config")}
                      onClick={() => openConfigModal(s)}
                    >
                      <Settings2 size={14} />
                    </button>
                    <button
                      className="btn-ghost h-8 w-8 p-0 flex items-center justify-center"
                      title={tr("测试解析单曲", "Test resolve")}
                      onClick={() => {
                        setTestResult(null);
                        setTestScript(s);
                      }}
                    >
                      <FlaskConical size={14} />
                    </button>
                    <button
                      className="btn-ghost h-8 w-8 p-0 flex items-center justify-center"
                      title={tr("检查脚本更新", "Check script update")}
                      disabled={busy}
                      onClick={() => handleCheckOne(s)}
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                    </button>
                    <button
                      className="btn-ghost h-8 w-8 p-0 flex items-center justify-center text-red-400 hover:text-red-300"
                      title={tr("删除脚本", "Delete script")}
                      disabled={busy}
                      onClick={() => handleDelete(s)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {s.pendingUpdate && (
                  <div className="mt-2.5 px-3 py-2 rounded-xl bg-[var(--accent-weak)] flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12px] text-[var(--accent-strong)] min-w-0">
                      <span className="font-semibold">
                        {tr(`发现新版本 v${s.pendingUpdate.version}`, `New version v${s.pendingUpdate.version} available`)}
                      </span>
                      {s.pendingUpdate.notes ? (
                        <span className="ml-2 text-[var(--ink-2)]">{s.pendingUpdate.notes}</span>
                      ) : null}
                    </div>
                    <button
                      className="btn-primary h-7 px-3 text-[11.5px] flex items-center gap-1"
                      disabled={busy}
                      onClick={() => handleApplyUpdate(s)}
                    >
                      <Check size={12} />
                      {tr("立即更新", "Update Now")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 粘贴源码导入弹窗 */}
      <Modal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title={tr("粘贴音源脚本代码", "Paste Audio Script Code")}
      >
        <div className="flex flex-col gap-3">
          <textarea
            rows={10}
            value={pasteCode}
            onChange={(e) => setPasteCode(e.target.value)}
            placeholder={tr(
              "粘贴完整的 CeruMusic v3 音源脚本内容（exports.manifest = ...）",
              "Paste full CeruMusic v3 script source..."
            )}
            className="w-full rounded-lg bg-[var(--shade)] border border-[var(--line)] p-3 text-[12px] font-mono outline-none"
          />
          <div className="flex justify-end gap-2">
            <button className="btn-secondary h-8 px-3 text-[12px]" onClick={() => setPasteOpen(false)}>
              {tr("取消", "Cancel")}
            </button>
            <button
              className="btn-primary h-8 px-3.5 text-[12px] flex items-center gap-1.5"
              disabled={!pasteCode.trim() || importingPaste}
              onClick={handleImportPaste}
            >
              {importingPaste ? <Loader2 size={13} className="animate-spin" /> : null}
              {tr("校验并导入", "Validate & Import")}
            </button>
          </div>
        </div>
      </Modal>

      {/* 配置编辑弹窗 */}
      <Modal
        open={cfgScript !== null}
        onClose={() => setCfgScript(null)}
        title={cfgScript ? tr(`配置：${cfgScript.name}`, `Config: ${cfgScript.name}`) : ""}
      >
        <div className="flex flex-col gap-3">
          {Object.keys(cfgDraft).length === 0 ? (
            <div className="text-[12px] text-[var(--ink-3)]">
              {tr("该脚本未声明可配置参数。", "This script declares no configurable options.")}
            </div>
          ) : (
            Object.entries(cfgDraft).map(([k, val]) => (
              <label key={k} className="flex flex-col gap-1">
                <span className="text-[12px] text-[var(--ink-2)] font-medium">{k}</span>
                <input
                  type={/key|secret|token|password/i.test(k) ? "password" : "text"}
                  value={val}
                  onChange={(e) => setCfgDraft((prev) => ({ ...prev, [k]: e.target.value }))}
                  className="h-9 rounded-lg bg-[var(--shade)] border border-[var(--line)] px-3 text-[12.5px]"
                />
              </label>
            ))
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button className="btn-secondary h-8 px-3 text-[12px]" onClick={() => setCfgScript(null)}>
              {tr("取消", "Cancel")}
            </button>
            {Object.keys(cfgDraft).length > 0 && (
              <button
                className="btn-primary h-8 px-3.5 text-[12px]"
                disabled={savingCfg}
                onClick={saveConfig}
              >
                {tr("保存配置", "Save")}
              </button>
            )}
          </div>
        </div>
      </Modal>

      {/* 测试解析弹窗 */}
      <Modal
        open={testScript !== null}
        onClose={() => setTestScript(null)}
        title={testScript ? tr(`测试解析：${testScript.name}`, `Test: ${testScript.name}`) : ""}
      >
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <select
              value={testPlatform}
              onChange={(e) => setTestPlatform(e.target.value)}
              className="h-9 rounded-lg bg-[var(--shade)] border border-[var(--line)] px-2.5 text-[12.5px]"
            >
              <option value="netease">{tr("网易云 (wy)", "NetEase (wy)")}</option>
              <option value="qq">{tr("QQ音乐 (tx)", "QQ Music (tx)")}</option>
              <option value="kugou">{tr("酷狗 (kg)", "Kugou (kg)")}</option>
            </select>
            <input
              type="text"
              value={testSongId}
              onChange={(e) => setTestSongId(e.target.value)}
              placeholder={tr("输入对应平台歌曲 ID / songmid / hash", "Song ID / songmid / hash")}
              className="flex-1 h-9 rounded-lg bg-[var(--shade)] border border-[var(--line)] px-3 text-[12.5px]"
            />
          </div>
          {testResult && (
            <pre className="p-2.5 rounded-lg bg-[var(--shade)] border border-[var(--line)] text-[11.5px] whitespace-pre-wrap break-all max-h-40 overflow-auto">
              {testResult}
            </pre>
          )}
          <div className="flex justify-end gap-2">
            <button className="btn-secondary h-8 px-3 text-[12px]" onClick={() => setTestScript(null)}>
              {tr("关闭", "Close")}
            </button>
            <button
              className="btn-primary h-8 px-3.5 text-[12px] flex items-center gap-1.5"
              disabled={testing || !testSongId.trim()}
              onClick={runTest}
            >
              {testing ? <Loader2 size={13} className="animate-spin" /> : null}
              {tr("执行测试", "Run Test")}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
