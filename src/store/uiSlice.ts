//! UI/应用域：视图导航、提示、主题皮肤、桌面歌词、全局初始化（事件注册）。
import { create } from "zustand";
import type { StateCreator } from "zustand";
import { api, listenEvent, type ListenerUnbind } from "../api";
import {
  ACCENTS,
  applyAccent,
  applyTheme,
  loadAccent,
  loadUiTheme,
  saveUiTheme,
  applyUiTheme,
  type UiTheme,
  loadTheme,
  saveAccent,
  saveTheme,
  loadDesktopLyricsColors,
  saveDesktopLyricsColors,
  type DesktopLyricsColors,
} from "../theme";
import {
  DEFAULT_DLYRICS_CONFIG,
  loadDesktopLyricsConfig,
  normalizeDlyricsConfig,
  saveDesktopLyricsConfig,
} from "../dlyricsConfig";
import { applySkin, loadSkin, saveSkin } from "../skins";
import { loadFxPref, saveFxPref } from "../fx";
import { detectSystemLang, normalizeLanguagePref, setLanguagePref, tr } from "../i18n";
import type { PlayState, QueueItem, RepeatMode, ScanState } from "../types";
import type { Store } from "./contract";
import { capOnlineCache, pinnedIdsOf } from "./onlineCache";
import {
  captureAndSaveViewSession,
  getOnlineSearchType,
  loadSavedPlaybackSession,
  loadSavedViewSession,
  savePlaybackSessionNow,
  setOnlineSearchType,
  setPendingOnlineRestore,
  setPendingSourcesRestore,
  throttledSavePlaybackPos,
} from "./sessionRestore";
import { initMenubarLyrics, setMenubarLyricsEnabled, syncMenubarLyrics } from "./menubar";
import { initTaskbarLyrics, setTaskbarLyricsEnabled, syncTaskbarLyrics } from "./taskbar";
import { peekNextIdx } from "./playerSlice";
import { useStore } from ".";
import { pushDesktopLyrics, resetDesktopLyricsFrame } from "./util";

type SetFn = (partial: Partial<Store> | ((s: Store) => Partial<Store>)) => void;
type GetFn = () => Store;

const DLYRICS_OPEN_KEY = "mugodmusic.dlyrics.open";

type Fields = Pick<
  Store,
  | "ready"
  | "view"
  | "viewParam"
  | "detailName"
  | "detailSource"
  | "viewHistory"
  | "onlineRec"
  | "onlineNav"
  | "lastKw"
  | "search"
  | "nowPlayingOpen"
  | "fullscreen"
  | "queueOpen"
  | "miniPlayer"
  | "scan"
  | "download"
  | "toasts"
  | "theme"
  | "uiTheme"
  | "accent"
  | "skin"
  | "fxAudio"
  | "setFxAudio"
  | "desktopLyricsOn"
  | "desktopLyricsLock"
  | "dlyricsColors"
  | "dlyricsConfig"
  | "menubarLyricsOn"
  | "setMenubarLyrics"
  | "taskbarLyricsOn"
  | "setTaskbarLyrics"
  | "sourcesResult"
  | "sourcesTab"
  | "lyricsShowTrans"
  | "setLyricsShowTrans"
  | "lyricsFontScale"
  | "setLyricsFontScale"
  | "lyricOffsetMs"
  | "setLyricOffsetMs"
  | "init"
  | "toast"
  | "dismissToast"
  | "setView"
  | "setOnlineRec"
  | "pushOnlineNav"
  | "popOnlineNav"
  | "clearOnlineNav"
  | "setLastKw"
  | "openDetailPage"
  | "popDetailPage"
  | "setSearch"
  | "setNowPlayingOpen"
  | "toggleFullscreen"
  | "setQueueOpen"
  | "setMiniPlayer"
  | "setTheme"
  | "setUiTheme"
  | "setAccent"
  | "setSkin"
  | "openDesktopLyrics"
  | "closeDesktopLyrics"
  | "unlockDesktopLyrics"
  | "setDlyricsColors"
  | "setDlyricsConfig"
  | "resetDlyricsConfig"
  | "resetDlyricsGeom"
  | "setSourcesResult"
  | "setSourcesTab"
>;

let toastSeq = 1;
let unbinds: ListenerUnbind[] = [];
/** 最近一次收到引擎进度帧的时间（看门狗判断引擎是否静默用） */
let lastPosEventAt = 0;
/** init 单例：React StrictMode 双挂载 / 并发调用时只注册一次事件监听 */
let initPromise: Promise<void> | null = null;
/** pos 自愈拉快照的冷却时间戳（getPlayState 持续失败时避免逐帧 IPC 放大） */
let lastSelfHealPullAt = 0;
/** 播放中的音频下载失败（player://download-failed）：紧随其后的
 *  player://ended 不再视为自然播完，而是计入连跳统计（issue#8-3） */
let pendingDownloadFail: string | null = null;
/** 音质回退提示去重：同一曲目+同一文案 20s 内只弹一次（issue#8-4） */
let lastQualityToastKey = "";
let lastQualityToastAt = 0;

/** 应用后端播放状态：player://state 事件与挂起恢复后的主动拉取共用。
 *  posOverride：拉取快照自带进度时直接采用（事件路径由 isFreshStart 决定是否归零）。 */
function applyPlayState(set: SetFn, get: GetFn, p: PlayState, posOverride?: number) {
  const prev = get();
  const liked =
    p.kind === "track" && p.id != null
      ? prev.tracks.find((t) => t.id === p.id)?.liked ?? false
      : false;
  // seq 增加 = 换曲开播，进度归零；seq 不变 = 暂停/恢复，保留进度
  const isFreshStart =
    p.seq != null ? p.seq > prev.playSeq : p.playing && !prev.playing;
  // 同一首歌（挂起恢复的拉取/补发常如此）保持 current 引用不变，避免播放条闪烁
  const cur = prev.current;
  const sameTrack =
    cur != null &&
    cur.kind === p.kind &&
    cur.id === (p.id ?? null) &&
    cur.path === p.path &&
    cur.title === p.title &&
    cur.artist === p.artist &&
    cur.album === p.album &&
    cur.cover === p.cover &&
    cur.durationMs === p.durationMs &&
    cur.nid === (p.nid ?? null) &&
    cur.qid === (p.qid ?? null) &&
    cur.kgid === (p.kgid ?? null) &&
    cur.quality === (p.quality ?? null) &&
    cur.liked === liked;

  // 合并单次 set()：避免一次切歌触发最多 4 轮订阅重渲染
  set((s) => {
    const patch: Partial<Store> = {
      restoredUnloaded: false,
      ...(p.seq != null ? { playSeq: p.seq } : {}),
      ...(sameTrack
        ? {}
        : {
            current: {
              id: p.id ?? null,
              kind: p.kind,
              path: p.path,
              title: p.title,
              artist: p.artist,
              album: p.album,
              cover: p.cover,
              durationMs: p.durationMs,
              nid: p.nid ?? null,
              qid: p.qid ?? null,
              kgid: p.kgid ?? null,
              quality: p.quality ?? null,
              liked,
            },
          }),
      playing: p.playing,
      dur: p.durationMs,
      pos: posOverride != null ? posOverride : isFreshStart ? (p.startPos ?? 0) : s.pos,
    };

    if (isFreshStart && p.kind === "track" && p.id != null) {
      const curItem = s.queue[s.qIndex];
      if (!(curItem?.kind === "track" && curItem.id === p.id)) {
        const qi = s.queue.findIndex((q) => q.kind === "track" && q.id === p.id);
        if (qi >= 0 && qi !== s.qIndex) patch.qIndex = qi;
      }
      const idx = s.tracks.findIndex((t) => t.id === p.id);
      if (idx >= 0) {
        const now = Math.floor(Date.now() / 1000);
        const nextTracks = s.tracks.slice();
        const t = nextTracks[idx];
        nextTracks[idx] = { ...t, lastPlayed: now, playCount: t.playCount + 1 };
        patch.tracks = nextTracks;
      }
    }
    return patch;
  });

  // 自动加载当前曲目的歌词（播放栏滚动展示用）
  const key =
    p.kind === "track" && p.id != null
      ? `track-${p.id}`
      : p.kind === "netease" && p.nid != null
        ? `net-${p.nid}`
        : p.kind === "qq" && p.qid != null
          ? `qq-${p.qid}`
          : p.kind === "kugou" && p.kgid != null
            ? `kug-${p.kgid}`
            : p.kind === "bilibili" && p.qid != null
              ? `bili-${p.qid}`
              : p.kind === "navidrome" && p.qid != null
                ? `nd-${p.qid}`
                : null;
  if (key) get().loadLyricsByKey(key);
  // 换曲开播：在线曲目更新“最近播放”
  if (isFreshStart && p.kind !== "track") get().refreshRecentOnline();
  // 播放/暂停/停止的即时同步：暂停后 pos 事件停发，
  // 不在这里推一帧的话桌面歌词会一直按旧 playing 状态外推
  pushDesktopLyrics(get());
  savePlaybackSessionNow(get());
}

/** 主动拉取后端播放状态快照（挂起恢复 / 引擎静默看门狗共用） */
function pullPlayState(set: SetFn, get: GetFn) {
  api
    .getPlayState()
    .then((p) => {
      if (p) applyPlayState(set, get, p, p.pos);
      // 快照为空 = 引擎从未开播：纠正残留的“播放中”按钮状态
      else set({ playing: false });
    })
    .catch(() => {});
}

export const createUiSlice: StateCreator<Store, [], [], Fields> = (set, get) => ({
  ready: false,
  view: "liked",
  viewParam: 0,
  detailName: "",
  // 歌手/专辑详情页的音源上下文：从哪个音源的曲目点进来，就把该源结果排在最前
  detailSource: null as "netease" | "qq" | "kugou" | null,
  viewHistory: [],
  onlineRec: { netease: null, qq: null, kugou: null },
  onlineNav: { netease: [], qq: [], kugou: [] },
  lastKw: { netease: "", qq: "", kugou: "" },
  search: "",
  nowPlayingOpen: false,
  fullscreen: false,
  queueOpen: false,
  miniPlayer: false,
  scan: { active: false, done: 0, total: 0 },
  download: null,
  toasts: [],
  lyrics: null,
  lyricsLoading: false,
  lyricsFor: null,
  sourcesResult: null,
  sourcesTab: "bilibili",
  desktopLyricsOn: false,
  desktopLyricsLock: false,
  menubarLyricsOn: false,
  taskbarLyricsOn: false,
  dlyricsColors: loadDesktopLyricsColors(),
  dlyricsConfig: loadDesktopLyricsConfig(),
  lyricsShowTrans:
    ((): boolean => {
      try {
        return localStorage.getItem("mugodmusic.lyricsShowTrans") !== "0";
      } catch {
        return true;
      }
    })(),
  lyricsFontScale: (() => {
    const v = Number(localStorage.getItem("mugodmusic.lyricsFontScale"));
    return Number.isFinite(v) && v >= 0.85 && v <= 1.4 ? v : 1;
  })(),
  lyricOffsetMs: (() => {
    try {
      const v = Number(localStorage.getItem("mugodmusic.lyricOffsetMs"));
      return Number.isFinite(v) ? Math.max(-1000, Math.min(1000, Math.round(v))) : 0;
    } catch {
      return 0;
    }
  })(),
  theme: "light",
  uiTheme: "standard",
  accent: "amber",
  skin: "default",
  fxAudio: loadFxPref(),
  // ---------- 初始化 ----------

  async init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      // 菜单栏歌词开关恢复（localStorage）：开启时状态帧数据流即接入
      if (initMenubarLyrics()) set({ menubarLyricsOn: true });
      // 任务栏歌词开关恢复（Windows，localStorage）
      if (initTaskbarLyrics()) set({ taskbarLyricsOn: true });
      // 迷你模式开关恢复（localStorage）
      if (localStorage.getItem("mugodmusic.miniPlayer") === "1") {
        get().setMiniPlayer(true);
      }

      // 引擎预载下一曲（仅本库曲目）：队列/模式/定时停止变化即重算并下发。
      // 自然播完由引擎直接续播（monitor 驱动），挂起期间也无缝连续；
      // 在线曲目取链需要前端，传 null 走原有唤醒编排路径
      let lastPreloadKey = "";
      let prevPreloadDeps: {
        queue: QueueItem[];
        qIndex: number;
        repeat: RepeatMode;
        shuffle: boolean;
        unavailable: Record<string, string>;
        sleepStopAfterTrack: boolean;
        sleepStopAfterQueue: boolean;
        currentId: string | number | null;
      } | null = null;
      const planPreload = () => {
        const st = get();
        const currentId = st.current ? `${st.current.kind}:${st.current.id}` : null;
        if (
          prevPreloadDeps &&
          prevPreloadDeps.queue === st.queue &&
          prevPreloadDeps.qIndex === st.qIndex &&
          prevPreloadDeps.repeat === st.repeat &&
          prevPreloadDeps.shuffle === st.shuffle &&
          prevPreloadDeps.unavailable === st.unavailable &&
          prevPreloadDeps.sleepStopAfterTrack === st.sleepStopAfterTrack &&
          prevPreloadDeps.sleepStopAfterQueue === st.sleepStopAfterQueue &&
          prevPreloadDeps.currentId === currentId
        ) {
          return;
        }
        prevPreloadDeps = {
          queue: st.queue,
          qIndex: st.qIndex,
          repeat: st.repeat,
          shuffle: st.shuffle,
          unavailable: st.unavailable,
          sleepStopAfterTrack: st.sleepStopAfterTrack,
          sleepStopAfterQueue: st.sleepStopAfterQueue,
          currentId,
        };
        const item =
          !st.sleepStopAfterTrack && !st.sleepStopAfterQueue
            ? peekNextIdx(st, true, false)
            : null;
        const nextEntry = item != null ? st.queue[item] : null;
        const payload =
          nextEntry?.kind === "track" ? { id: nextEntry.id as number } : null;
        const key = payload ? `track:${payload.id}` : "";
        if (key === lastPreloadKey) return;
        lastPreloadKey = key;
        void api.enginePreloadNext(payload).catch(() => {});
      };
      planPreload();
      unbinds.push(useStore.subscribe(planPreload));
    unbinds.push(
      await listenEvent<PlayState>("player://state", (p) => applyPlayState(set, get, p))
    );

    unbinds.push(
      await listenEvent<{ pos: number; dur: number }>("player://pos", (p) => {
        lastPosEventAt = Date.now();
        // 拖动进度条期间不回写事件进度，避免位置抖动
        if (get().scrubbing) return;
        // 自愈：引擎只在播放中发 pos 事件。UI 的 playing 若与此不符
        // （在线切歌失败等路径误改），以引擎为准纠正。
        // 没有当前曲目时忽略：空引擎的 pos 帧（旧版 resync 补发）会把
        // 按钮误置为“播放中”
        if (!get().playing && get().current) set({ playing: true });
        // 有进度帧却没有当前曲目（状态事件丢失的窗口期）：拉权威快照补齐，
        // 否则表现为“在播但界面不知道在播什么”。2s 冷却：拉取持续失败时
        // 不逐帧放大 IPC
        if (!get().current && Date.now() - lastSelfHealPullAt > 2000) {
          lastSelfHealPullAt = Date.now();
          pullPlayState(set, get);
        }
        set({ pos: p.pos, dur: p.dur > 0 ? p.dur : get().dur });
        // 桌面歌词跟随（250ms 一帧，歌词窗口自行插值当前行）
        pushDesktopLyrics(get());
        throttledSavePlaybackPos(get());
      })
    );

    unbinds.push(
      await listenEvent("player://ended", () => {
        const s = get();
        // 睡眠定时“播完当前曲停止”：一次性消费
        if (s.sleepStopAfterTrack) {
          set({ sleepStopAfterTrack: false });
          api.stop().catch(() => {});
          set({ playing: false, pos: 0 });
          get().toast(tr("定时停止：当前歌曲已播完", "Sleep timer: stopped after track"), "info");
          return;
        }
        // 睡眠定时“播完列表停止”：按已播计数判定——随机播放不按序到尾、
        // 自动续页会追加队列，按位置判定可能永不触发
        if (s.sleepStopAfterQueue) {
          s.bumpSleepQueueCount();
          const reached =
            s.sleepQueueReached() ||
            s.repeat === "one" ||
            (!s.shuffle && s.qIndex >= s.queue.length - 1);
          if (reached) {
            set({ sleepStopAfterQueue: false });
            api.stop().catch(() => {});
            set({ playing: false, pos: 0 });
            get().toast(tr("定时停止：列表已播完", "Sleep timer: stopped after queue"), "info");
            return;
          }
        }
        // 音频下载失败导致的"播完"：按播放失败处理（计入连跳与熔断），
        // 避免断网时"取链→下载失败→跳下一首"无限循环刷屏（issue#8-3）
        if (pendingDownloadFail) {
          const msg = pendingDownloadFail;
          pendingDownloadFail = null;
          get().reportPlaybackFailure(msg);
          return;
        }
        get().next(true, true);
      })
    );

    // 播放中的音频下载失败：已开播的由紧随其后的 ended 消费，
    // 预缓冲阶段未开播即失败（不会触发新曲 ended）则立即上报失败避免卡死
    unbinds.push(
      await listenEvent<{ error: string; streaming?: boolean }>("player://download-failed", (p) => {
        if (p.streaming) {
          pendingDownloadFail = p.error;
        } else {
          pendingDownloadFail = null;
          get().reportPlaybackFailure(p.error);
        }
      })
    );

    // 独占模式协商失败回退共享模式时，明确告知用户（否则无声降级难以察觉）
    unbinds.push(
      await listenEvent<{ reason: string }>("player://exclusive-fallback", (p) => {
        get().toast(
          tr(
            `WASAPI 独占模式不可用，已自动回退普通模式：${p.reason}`,
            `WASAPI exclusive mode unavailable, fell back to shared mode: ${p.reason}`
          ),
          "error"
        );
      })
    );

    // 在线音质回退提示：设置档位未被账号权益满足时明确告知（否则静默降级）
    unbinds.push(
      await listenEvent<{ message: string }>("player://quality-fallback", (p) => {
        // 去重：同一曲目同一文案 20s 内只弹一次（连续切歌时避免刷屏，issue#8-4）
        const cur = get().current;
        const key = `${cur?.kind ?? ""}:${cur?.id ?? ""}:${p.message}`;
        const now = Date.now();
        if (key === lastQualityToastKey && now - lastQualityToastAt < 20_000) return;
        lastQualityToastKey = key;
        lastQualityToastAt = now;
        get().toast(p.message, "info");
      })
    );

    // 看门狗：UI 认为在播放但引擎 3 秒没有进度事件（托盘挂起期间状态事件
    // 丢失、恢复补发也没送达等极端情况的兜底自愈），主动拉取权威快照纠正。
    // 正常播放中 pos 250ms 一帧，不会触发；拉取走 invoke 请求-响应，
    // 不依赖恢复窗口期的事件投递。
    window.setInterval(() => {
      if (!get().playing || Date.now() - lastPosEventAt < 3000) return;
      pullPlayState(set, get);
    }, 5000);

    // 桌面歌词窗口就绪握手：窗口创建/重开的初期发出的瘦身帧（不带 lines）
    // 可能一条都没被收到（监听尚未注册），握手后强制补推一帧全量状态
    //（含当前歌词），保证窗口起来就一定能显示到当前歌词
    unbinds.push(
      await listenEvent("dlyrics://ready", () => {
        resetDesktopLyricsFrame();
        pushDesktopLyrics(get());
      })
    );

    // 歌词窗口自己的 ✕ 关闭 / 锁定切换：同步主窗口“词”按钮状态
    unbinds.push(
      await listenEvent("dlyrics://closed", () => {
        try {
          localStorage.setItem(DLYRICS_OPEN_KEY, "0");
        } catch {}
        set({ desktopLyricsOn: false, desktopLyricsLock: false });
      })
    );
    unbinds.push(
      await listenEvent<{ locked: boolean }>("dlyrics://lock", (p) =>
        set({ desktopLyricsLock: p.locked })
      )
    );
    unbinds.push(
      await listenEvent("app://open-dlyrics-settings", () => {
        set({ view: "settings", nowPlayingOpen: false, fullscreen: false, miniPlayer: false });
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent("rm:focus-dlyrics-settings"));
        }, 60);
      })
    );

    // QQ 音乐登录态在后台续期仍被服务端判定彻底失效（如修改密码/授权吊销）时，
    // 即时同步前端登录徽标，避免界面残留虚假的“已登录”状态
    unbinds.push(
      await listenEvent("qq://session-expired", () => {
        if (get().qqLoggedIn) {
          get().qqSetLogin(false, "");
        }
      })
    );

    // 主窗口隐藏到托盘时 WebView 会被挂起（后端 TrySuspend 回收渲染内存），
    // 挂起期间发往前端的事件全部丢失：恢复后刷新一遍数据收敛状态
    unbinds.push(
      await listenEvent("webview://resumed", () => {
        const s = get();
        s.refreshTracks();
        s.refreshFolders();
        s.refreshPlaylists();
        s.refreshRecentOnline();
        s.refreshCacheBytes();
        s.qqRefreshStatus();
        s.kugouRefreshStatus().then(() => {
          const cur = get();
          if (
            cur.kugouMode === "lite" &&
            cur.kugouLoggedIn &&
            cur.kugouAutoCheckin &&
            !cur.kugouCheckedInToday
          ) {
            void cur.kugouCheckin({ quiet: true });
          }
        });
        // 扫描进度以快照为准；下载完成事件若丢失则复位下载条
        api.getScanState().then((scan) => {
          const s = get().scan;
          // 快照没变化就不动引用，避免恢复时无谓重渲染
          if (
            s.active !== scan.active ||
            s.done !== scan.done ||
            s.total !== scan.total
          ) {
            set({ scan });
          }
        }).catch(() => {});
        set({ download: null });
        // 播放状态不依赖后端 250ms 补发推送（恢复窗口期投递不可靠）：
        // 主动拉取权威快照，播放/暂停/进度一律以后端为准
        pullPlayState(set, get);
        // 桌面歌词窗口在挂起期间可能被直接关闭（关闭事件丢失）：校准“词”按钮
        api
          .desktopLyricsIsOpen()
          .then((open) => {
            if (!open && get().desktopLyricsOn) {
              set({ desktopLyricsOn: false, desktopLyricsLock: false });
            }
          })
          .catch(() => {});
      })
    );

    unbinds.push(
      await listenEvent<{ action: string; value?: number }>("media://control", (p) =>
        get().applyMediaControl(p.action, p.value)
      )
    );

    let lastScanKey = "";
    unbinds.push(
      await listenEvent<ScanState>("scan://progress", (p) => {
        const wasActive = get().scan.active;
        // 大目录扫描时每个文件一条事件：内容未变不 set 新引用，
        // 订阅 scan 的组件不会逐条重渲染
        const key = `${p.active ? 1 : 0}:${p.done}/${p.total}`;
        if (key !== lastScanKey || !wasActive) {
          lastScanKey = key;
          set({ scan: p });
        }
        if (wasActive && !p.active) {
          get().refreshTracks();
          get().refreshFolders();
        }
      })
    );

    unbinds.push(
      await listenEvent<{
        url: string;
        pct?: number;
        done?: boolean;
        error?: string;
        received?: number;
        total?: number;
      }>("download://progress", (p) => {
        if (p.error) {
          set({ download: null });
          get().toast(tr(`音源下载失败：${p.error}`, `Stream download failed: ${p.error}`), "error");
          return;
        }
        if (p.done) {
          set({ download: null });
          return;
        }
        // pct 未变化（字节级事件）不产生新引用，避免下载条无谓重渲染
        const title = p.url.split("/").pop() ?? p.url;
        const pct = p.pct ?? 0;
        const cur = get().download;
        if (!cur || cur.title !== title || cur.pct !== pct) {
          set({ download: { title, pct } });
        }
      })
    );

    unbinds.push(
      await listenEvent<{ id: string; name: string; version: string }>("ext_script://updated", (p) => {
        get().toast(
          tr(`音源脚本「${p.name}」已自动更新至 ${p.version}`, `Audio script "${p.name}" auto-updated to ${p.version}`),
          "success"
        );
      })
    );

    // 窗口卸载前补写最后一次页面与播放快照
    const onBeforeUnload = () => {
      const s = get();
      captureAndSaveViewSession(s);
      savePlaybackSessionNow(s);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    unbinds.push(() => window.removeEventListener("beforeunload", onBeforeUnload));

    try {
      // 本地数据与登录态分离：任一在线 status 失败（cookie 损坏等）不该让
      // tracks/playlists 全空——此前 Promise.all 一损俱损，应用呈现“空资料库”
      const [settings, tracks, folders, playlists, sources, livePlayState] = await Promise.all([
        api.getSettings(),
        api.listTracks(),
        api.listFolders(),
        api.listPlaylists(),
        api.listSources(),
        api.getPlayState().catch(() => null),
      ]);
      const langPref = normalizeLanguagePref(settings.language);
      setLanguagePref(langPref);
      if (langPref === "auto") {
        api.syncSystemLang(detectSystemLang()).catch(() => {});
      }
      const [neteaseStatus, qqStatus, biliStatus, kugouStatus] = await Promise.all(
        [
          api.neteaseStatus().catch(() => ({ loggedIn: false, nickname: "" })),
          api.qqStatus().catch(() => ({ loggedIn: false, nickname: "" })),
          api.biliStatus().catch(() => ({ loggedIn: false, nickname: "" })),
          api.kugouStatus().catch(() => ({
            loggedIn: false,
            nickname: "",
            mode: "standard" as const,
            autoCheckin: true,
            checkedInToday: false,
            lastCheckinDate: "",
            lastCheckinMsg: "",
          })),
        ]
      );

      // 计算要恢复的上次页面与进阶子视图上下文（在 ready=true 前原子应用，无闪烁）
      const viewPatch: Partial<Store> = {};
      if (get().restoreView) {
        const savedView = loadSavedViewSession();
        if (savedView) {
          let nextView = savedView.view;
          let nextParam = savedView.viewParam;
          if (nextView === "playlist" && !playlists.some((p) => p.id === nextParam)) {
            nextView = "liked";
            nextParam = 0;
          } else if (
            (nextView === "artist" || nextView === "album") &&
            !savedView.detailName?.trim()
          ) {
            nextView = "liked";
            nextParam = 0;
          }
          viewPatch.view = nextView;
          viewPatch.viewParam = nextParam;
          viewPatch.detailName = savedView.detailName ?? "";
          viewPatch.detailSource = savedView.detailSource ?? null;
          viewPatch.viewHistory = savedView.viewHistory ?? [];
          if (savedView.sourcesTab) {
            viewPatch.sourcesTab = savedView.sourcesTab;
          }
          if (savedView.onlineSearchType) {
            setOnlineSearchType("netease", savedView.onlineSearchType.netease ?? "track");
            setOnlineSearchType("qq", savedView.onlineSearchType.qq ?? "track");
            setOnlineSearchType("kugou", savedView.onlineSearchType.kugou ?? "track");
          }
          if (savedView.onlineLastKw) {
            viewPatch.lastKw = {
              netease: savedView.onlineLastKw.netease ?? "",
              qq: savedView.onlineLastKw.qq ?? "",
              kugou: savedView.onlineLastKw.kugou ?? "",
            };
          }
          if (nextView === "netease" || nextView === "qq" || nextView === "kugou") {
            setPendingOnlineRestore(nextView, {
              source: nextView,
              searchType: getOnlineSearchType(nextView),
              kw: savedView.onlineLastKw?.[nextView] ?? "",
              rec: savedView.onlineRecCtx?.[nextView] ?? null,
            });
          } else if (
            nextView === "sources" &&
            (savedView.sourcesTab ?? "bilibili") === "bilibili" &&
            savedView.biliSpaceCtx
          ) {
            setPendingSourcesRestore(savedView.biliSpaceCtx);
          }
        }
      }

      // 计算要恢复的上次播放队列与进度（引擎已有在播状态时以引擎为准）
      const playbackPatch: Partial<Store> = {};
      let restoredLyricKey: string | null = null;
      if (!livePlayState && get().restorePlayback) {
        const savedPb = loadSavedPlaybackSession(settings.lastPlaybackPos);
        if (savedPb) {
          const validTrackIds = new Set(tracks.map((t) => t.id));
          const validSourceIds = new Set(sources.map((s) => s.id));
          const filteredQueue = savedPb.queue.filter((q) => {
            if (q.kind === "track") return validTrackIds.has(q.id);
            if (q.kind === "url") return validSourceIds.has(q.id);
            return true;
          });
          if (savedPb.onlineMeta?.netease) {
            playbackPatch.neteaseCache = capOnlineCache(
              "netease",
              { ...get().neteaseCache, ...savedPb.onlineMeta.netease },
              get().neteaseCache,
              pinnedIdsOf("netease", { queue: filteredQueue, likedOnline: get().likedOnline })
            );
          }
          if (savedPb.onlineMeta?.qq) {
            playbackPatch.qqCache = capOnlineCache(
              "qq",
              { ...get().qqCache, ...savedPb.onlineMeta.qq },
              get().qqCache,
              pinnedIdsOf("qq", { queue: filteredQueue, likedOnline: get().likedOnline })
            );
          }
          if (savedPb.onlineMeta?.kugou) {
            playbackPatch.kugouCache = capOnlineCache(
              "kugou",
              { ...get().kugouCache, ...savedPb.onlineMeta.kugou },
              get().kugouCache,
              pinnedIdsOf("kugou", { queue: filteredQueue, likedOnline: get().likedOnline })
            );
          }
          if (savedPb.onlineMeta?.bili) {
            playbackPatch.biliCache = capOnlineCache(
              "bili",
              { ...get().biliCache, ...savedPb.onlineMeta.bili },
              get().biliCache,
              pinnedIdsOf("bilibili", { queue: filteredQueue, likedOnline: get().likedOnline })
            );
          }
          if (savedPb.onlineMeta?.nd) {
            playbackPatch.ndCache = capOnlineCache(
              "nd",
              { ...get().ndCache, ...savedPb.onlineMeta.nd },
              get().ndCache,
              pinnedIdsOf("navidrome", { queue: filteredQueue, likedOnline: get().likedOnline })
            );
          }

          let restoredCurrent = savedPb.current;
          if (restoredCurrent?.kind === "track" && restoredCurrent.id != null) {
            const found = tracks.find((t) => t.id === restoredCurrent!.id);
            if (!found) {
              restoredCurrent = null;
            } else {
              restoredCurrent = { ...restoredCurrent, liked: found.liked };
            }
          } else if (
            restoredCurrent?.kind === "url" &&
            restoredCurrent.id != null &&
            !validSourceIds.has(restoredCurrent.id)
          ) {
            restoredCurrent = null;
          }

          let nextQIdx = savedPb.qIndex;
          if (restoredCurrent && filteredQueue.length) {
            const matchIdx = filteredQueue.findIndex((q) => {
              if (q.kind !== restoredCurrent!.kind) return false;
              if (q.kind === "track" || q.kind === "url") return q.id === restoredCurrent!.id;
              if (q.kind === "netease") return q.id === restoredCurrent!.nid;
              if (q.kind === "qq" || q.kind === "bilibili" || q.kind === "navidrome") {
                return q.id === restoredCurrent!.qid;
              }
              return q.id === restoredCurrent!.kgid;
            });
            nextQIdx =
              matchIdx >= 0 ? matchIdx : Math.max(0, Math.min(filteredQueue.length - 1, nextQIdx));
          } else {
            nextQIdx = Math.max(0, Math.min(Math.max(0, filteredQueue.length - 1), nextQIdx));
          }

          playbackPatch.queue = filteredQueue;
          playbackPatch.qIndex = nextQIdx;
          playbackPatch.repeat = savedPb.repeat;
          playbackPatch.shuffle = savedPb.shuffle;
          if (restoredCurrent) {
            playbackPatch.current = restoredCurrent;
            playbackPatch.playing = false;
            playbackPatch.pos = savedPb.pos;
            playbackPatch.dur = savedPb.dur || restoredCurrent.durationMs;
            playbackPatch.queueFinished = savedPb.queueFinished;
            playbackPatch.playingSourceId = savedPb.playingSourceId;
            playbackPatch.restoredUnloaded = true;
            restoredLyricKey =
              restoredCurrent.kind === "track" && restoredCurrent.id != null
                ? `track-${restoredCurrent.id}`
                : restoredCurrent.kind === "netease" && restoredCurrent.nid != null
                  ? `net-${restoredCurrent.nid}`
                  : restoredCurrent.kind === "qq" && restoredCurrent.qid != null
                    ? `qq-${restoredCurrent.qid}`
                    : restoredCurrent.kind === "kugou" && restoredCurrent.kgid != null
                      ? `kug-${restoredCurrent.kgid}`
                      : restoredCurrent.kind === "bilibili" && restoredCurrent.qid != null
                        ? `bili-${restoredCurrent.qid}`
                        : restoredCurrent.kind === "navidrome" && restoredCurrent.qid != null
                          ? `nd-${restoredCurrent.qid}`
                          : null;
          }
        }
      }

      set({
        theme: loadTheme(),
        uiTheme: loadUiTheme(),
        accent: loadAccent(),
        skin: loadSkin(),
        volume: settings.volume,
        speed: settings.speed,
        eqGains: settings.eqGains,
        eqEnabled: settings.eqEnabled,
        tracks,
        folders,
        playlists,
        sources,
        neteaseLoggedIn: neteaseStatus.loggedIn,
        neteaseNickname: neteaseStatus.nickname,
        qqLoggedIn: qqStatus.loggedIn,
        qqNickname: qqStatus.nickname,
        biliLoggedIn: biliStatus.loggedIn,
        biliNickname: biliStatus.nickname,
        kugouLoggedIn: kugouStatus.loggedIn,
        kugouNickname: kugouStatus.nickname,
        kugouMode: kugouStatus.mode ?? "standard",
        kugouAutoCheckin: kugouStatus.autoCheckin ?? true,
        kugouCheckedInToday: kugouStatus.checkedInToday ?? false,
        kugouLastCheckinMsg: kugouStatus.lastCheckinMsg ?? "",
        quality: settings.quality,
        qualities: {
          netease: settings.qualityNetease,
          qq: settings.qualityQq,
          kugou: settings.qualityKugou,
        },
        closeAction: settings.closeAction ?? "tray",
        language: langPref,
        autoUpdate: settings.autoUpdate ?? true,
        wasapiExclusive: settings.wasapiExclusive ?? false,
        cacheLimit: settings.cacheLimit ?? 2 * 1024 * 1024 * 1024,
        playbackFallbackEnabled: settings.playbackFallbackEnabled ?? true,
        extScriptFallbackEnabled: settings.extScriptFallbackEnabled ?? false,
        extScriptAutoUpdate: settings.extScriptAutoUpdate ?? true,
        ...viewPatch,
        ...playbackPatch,
        ready: true,
      });
      if (livePlayState) {
        applyPlayState(set, get, livePlayState, livePlayState.pos);
      } else if (restoredLyricKey) {
        void get().loadLyricsByKey(restoredLyricKey);
        pushDesktopLyrics(get());
      }
      if (get().restoreView) {
        captureAndSaveViewSession(get());
      }
      get().refreshCacheBytes();
      if (neteaseStatus.loggedIn) get().neteaseSyncLikes();
      if (
        kugouStatus.mode === "lite" &&
        kugouStatus.loggedIn &&
        (kugouStatus.autoCheckin ?? true) &&
        !kugouStatus.checkedInToday
      ) {
        void get().kugouCheckin({ quiet: true });
      }
      get().refreshLikedOnline();
      get().refreshRecentOnline();
      get().loadManualOrder("library");
      get().loadManualOrder("liked");
      // 延迟检查音源脚本自动更新（不抢占启动期音频与曲库初始化资源）
      if (settings.extScriptAutoUpdate ?? true) {
        setTimeout(() => {
          api.extScriptCheckAllUpdates().catch(() => {});
        }, 4000);
      }
      // 恢复桌面歌词开启与锁定状态（已挂载 dlyrics://ready 与 dlyrics://lock 监听，可安全握手）
      try {
        if (localStorage.getItem(DLYRICS_OPEN_KEY) === "1") {
          void get().openDesktopLyrics(true);
        }
      } catch {}
    } catch (e) {
      set({ ready: true });
      get().toast(tr(`初始化失败：${e}`, `Initialization failed: ${e}`), "error");
    }
    })();
    return initPromise;
  },
  // ---------- 提示 ----------

  toast(msg, type = "info") {
    const id = toastSeq++;
    // 数量封顶：批量操作逐项 toast 时丢最旧的，避免短时堆叠几十条
    set((s) => {
      const next = [...s.toasts, { id, msg, type }];
      return { toasts: next.length > 5 ? next.slice(next.length - 5) : next };
    });
    setTimeout(() => get().dismissToast(id), 3600);
    return id;
  },

  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  // ---------- 视图 ----------

  setView(v, param = 0) {
    set({ view: v, viewParam: param, search: "" });
    captureAndSaveViewSession(get());
  },

  setOnlineRec(source, rec) {
    set((s) => ({ onlineRec: { ...s.onlineRec, [source]: rec } }));
    captureAndSaveViewSession(get());
  },

  pushOnlineNav(source, snap) {
    set((s) => ({
      onlineNav: {
        ...s.onlineNav,
        [source]: [...s.onlineNav[source].slice(-9), snap],
      },
    }));
  },

  popOnlineNav(source) {
    const stack = get().onlineNav[source];
    if (!stack.length) return null;
    const prev = stack[stack.length - 1];
    set((s) => ({
      onlineNav: { ...s.onlineNav, [source]: s.onlineNav[source].slice(0, -1) },
    }));
    return prev;
  },

  clearOnlineNav(source) {
    set((s) => ({ onlineNav: { ...s.onlineNav, [source]: [] } }));
  },

  setLastKw(source, kw) {
    set((s) => ({ lastKw: { ...s.lastKw, [source]: kw } }));
    captureAndSaveViewSession(get());
  },

  openDetailPage(kind, name, source) {
    const nameTrim = name.trim();
    if (
      !nameTrim ||
      nameTrim === "未知艺术家" ||
      nameTrim === "未知专辑" ||
      nameTrim === "Unknown Artist" ||
      nameTrim === "Unknown Album"
    ) {
      return;
    }
    set((s) => ({
      view: kind,
      viewParam: 0,
      detailName: nameTrim,
      // 音源上下文：显式传入（列表行/歌单行知道自身音源）优先；
      // 否则取当前播放曲目的音源（播放页/当前行点击时即为其音源）
      detailSource:
        source ??
        (() => {
          const k = useStore.getState().current?.kind;
          return k === "netease" || k === "qq" || k === "kugou" ? k : null;
        })(),
      search: "",
      viewHistory: [
        ...s.viewHistory.slice(-9),
        // 记录 detailName：详情页可以嵌套跳转（歌手页→专辑页），返回时名字也要还原
        { view: s.view, viewParam: s.viewParam, detailName: s.detailName },
      ],
    }));
    captureAndSaveViewSession(get());
  },

  popDetailPage() {
    set((s) => {
      const prev = s.viewHistory[s.viewHistory.length - 1];
      if (!prev) return {};
      return {
        view: prev.view,
        viewParam: prev.viewParam,
        detailName: prev.detailName,
        viewHistory: s.viewHistory.slice(0, -1),
      };
    });
    captureAndSaveViewSession(get());
  },

  setSearch(s) {
    set({ search: s });
  },

  setNowPlayingOpen(v) {
    set({ nowPlayingOpen: v });
  },

  toggleFullscreen(v) {
    const prev = get().fullscreen;
    const next = v ?? !prev;
    set({ fullscreen: next });
    // 真全屏（占据整个显示器、隐藏任务栏）。最大化状态下 Windows 会拒绝
    // 切全屏，先还原窗口；失败回滚状态（否则 UI 进入全屏形态、窗口却不是）
    import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow();
        try {
          if (next && await win.isMaximized()) {
            await win.unmaximize();
          }
          await win.setFullscreen(next);
        } catch (e) {
          if (get().fullscreen === next) set({ fullscreen: prev });
          get().toast(tr(`全屏切换失败：${e}`, `Failed to toggle fullscreen: ${e}`), "error");
        }
      })
      .catch((e) => {
        if (get().fullscreen === next) set({ fullscreen: prev });
        get().toast(tr(`全屏切换失败：${e}`, `Failed to toggle fullscreen: ${e}`), "error");
      });
  },

  setMiniPlayer(on) {
    const prev = get().miniPlayer;
    if (prev === on) return;
    set({
      miniPlayer: on,
      ...(on ? { nowPlayingOpen: false, queueOpen: false } : {}),
    });
    try {
      localStorage.setItem("mugodmusic.miniPlayer", on ? "1" : "0");
    } catch {}

    // 优先调用 Rust 原生后端命令（已负责保存/恢复主窗尺寸位置与置顶），
    // 仅在后端调用失败时才回退前端 window API，避免双路径竞态互相覆盖窗口几何
    const backendAction = on ? api.enterMiniMode() : api.exitMiniMode();
    backendAction.catch((err) => {
      console.warn("后端切换迷你模式失败，回退前端窗口 API:", err);
      import("@tauri-apps/api/window")
        .then(async ({ getCurrentWindow }) => {
          const { LogicalSize, PhysicalSize, PhysicalPosition } = await import("@tauri-apps/api/dpi");
          const win = getCurrentWindow();

          if (on) {
            try {
              const isMax = await win.isMaximized().catch(() => false);
              if (isMax) {
                await win.unmaximize().catch(() => {});
              }
              const size = await win.outerSize().catch(() => null);
              const pos = await win.outerPosition().catch(() => null);
              if (size && pos) {
                sessionStorage.setItem(
                  "mugodmusic.prevWindowState",
                  JSON.stringify({
                    width: size.width,
                    height: size.height,
                    x: pos.x,
                    y: pos.y,
                    isMax,
                  })
                );
              }
            } catch (e) {
              console.warn("保存原窗口尺寸位置失败:", e);
            }

            try {
              await win.setMinSize(new LogicalSize(300, 70)).catch(() => {});
              await win.setSize(new LogicalSize(360, 118)).catch(() => {});
              await win.setAlwaysOnTop(true).catch(() => {});
            } catch (e) {
              console.error("切换至迷你小窗失败:", e);
            }
          } else {
            try {
              await win.setAlwaysOnTop(false).catch(() => {});

              let restored = false;
              const savedRaw = sessionStorage.getItem("mugodmusic.prevWindowState");
              if (savedRaw) {
                try {
                  const s = JSON.parse(savedRaw);
                  if (s && typeof s.width === "number" && typeof s.height === "number") {
                    if (s.width >= 600 && s.height >= 400) {
                      await win.setSize(new PhysicalSize(s.width, s.height)).catch(() => {});
                      if (typeof s.x === "number" && typeof s.y === "number") {
                        await win.setPosition(new PhysicalPosition(s.x, s.y)).catch(() => {});
                      }
                      await win.setMinSize(new LogicalSize(1000, 660)).catch(() => {});
                      if (s.isMax) {
                        await win.maximize().catch(() => {});
                      }
                      restored = true;
                    }
                  }
                } catch {}
              }
              if (!restored) {
                await win.setSize(new LogicalSize(1280, 880)).catch(() => {});
                await win.center().catch(() => {});
                await win.setMinSize(new LogicalSize(1000, 660)).catch(() => {});
              }
            } catch (e) {
              console.error("从迷你模式还原主窗口失败:", e);
            }
          }
        })
        .catch((e) => {
          console.error("导入 Tauri window 模块失败:", e);
        });
    });
  },

  setQueueOpen(v) {
    set({ queueOpen: v });
  },
  // ---------- 桌面歌词 ----------

  async openDesktopLyrics(silent?: boolean) {
    try {
      const locked = Boolean(await api.desktopLyricsOpen());
      try {
        localStorage.setItem(DLYRICS_OPEN_KEY, "1");
      } catch {}
      set({ desktopLyricsOn: true, desktopLyricsLock: locked });
      // 窗口是全新的（没有历史帧可沿用）：强制下一帧携带完整歌词
      resetDesktopLyricsFrame();
      // 立即推一帧当前状态（窗口加载完成可能晚于这次推送，靠后续 pos 事件补）
      pushDesktopLyrics(get());
      if (silent !== true) {
        get().toast(
          locked
            ? tr("桌面歌词已开启并保持锁定（L 键解锁）", "Desktop lyrics restored locked (press L to unlock)")
            : tr("桌面歌词已开启（L 键切换）", "Desktop lyrics enabled (press L to toggle)"),
          "info"
        );
      }
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  async closeDesktopLyrics() {
    try {
      await api.desktopLyricsClose();
      try {
        localStorage.setItem(DLYRICS_OPEN_KEY, "0");
      } catch {}
      set({ desktopLyricsOn: false, desktopLyricsLock: false });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  async unlockDesktopLyrics() {
    try {
      await api.desktopLyricsUnlock();
      set({ desktopLyricsLock: false });
      // 后端只恢复了鼠标事件；歌词窗口的 locked 状态必须经事件同步，
      // 否则窗口收得到点击但控制条/缩放手柄永不渲染（卡死在无 UI 状态）
      const { emit } = await import("@tauri-apps/api/event");
      await emit("dlyrics://lock", { locked: false });
    } catch {
      // 窗口可能已关闭：静默
    }
  },

  setDlyricsColors(c) {
    const nextCfg = normalizeDlyricsConfig({
      ...get().dlyricsConfig,
      colors: { ...get().dlyricsConfig.colors, ...c },
    });
    set({ dlyricsColors: c, dlyricsConfig: nextCfg });
    saveDesktopLyricsColors(c);
    saveDesktopLyricsConfig(nextCfg);
    // 即时生效：推一帧新颜色给悬浮窗（窗口没开时 push 内部自跳过）
    pushDesktopLyrics(get());
  },
  setDlyricsConfig(patch) {
    const prev = get().dlyricsConfig;
    const next = normalizeDlyricsConfig({
      ...prev,
      ...patch,
      colors: patch.colors ? { ...prev.colors, ...patch.colors } : prev.colors,
    });
    const nextColors: DesktopLyricsColors = {
      sung: next.colors.sung,
      unsung: next.colors.unsung,
      next: next.colors.next,
    };
    set({ dlyricsConfig: next, dlyricsColors: nextColors });
    saveDesktopLyricsConfig(next);
    pushDesktopLyrics(get());
  },
  resetDlyricsConfig() {
    const next = normalizeDlyricsConfig(DEFAULT_DLYRICS_CONFIG);
    const nextColors: DesktopLyricsColors = {
      sung: next.colors.sung,
      unsung: next.colors.unsung,
      next: next.colors.next,
    };
    set({ dlyricsConfig: next, dlyricsColors: nextColors });
    saveDesktopLyricsConfig(next);
    pushDesktopLyrics(get());
    get().toast(tr("已恢复桌面歌词默认样式", "Reset desktop lyrics style to default"), "info");
  },
  async resetDlyricsGeom() {
    try {
      await api.desktopLyricsResetGeom();
      get().toast(tr("已重置桌面歌词位置与大小", "Reset desktop lyrics position and size"), "info");
    } catch (e) {
      get().toast(String(e), "error");
    }
  },
  setMenubarLyrics(v) {
    set({ menubarLyricsOn: v });
    setMenubarLyricsEnabled(v);
    if (v) syncMenubarLyrics(get());
  },
  setTaskbarLyrics(v) {
    set({ taskbarLyricsOn: v });
    setTaskbarLyricsEnabled(v);
    if (v) syncTaskbarLyrics(get());
  },
  setLyricsShowTrans(v) {
    set({ lyricsShowTrans: v });
    try {
      localStorage.setItem("mugodmusic.lyricsShowTrans", v ? "1" : "0");
    } catch {}
  },

  setLyricsFontScale(v) {
    const scale = Math.min(1.4, Math.max(0.85, v));
    set({ lyricsFontScale: scale });
    try {
      localStorage.setItem("mugodmusic.lyricsFontScale", String(scale));
    } catch {}
  },

  setLyricOffsetMs(ms) {
    const clamped = Math.max(-1000, Math.min(1000, Math.round(ms)));
    set({ lyricOffsetMs: clamped });
    try {
      localStorage.setItem("mugodmusic.lyricOffsetMs", String(clamped));
    } catch {}
    pushDesktopLyrics(get());
  },

  setTheme(t) {
    set({ theme: t });
    saveTheme(t);
    applyTheme(t);
    applyAccent(get().accent); // 强调色需按模式重算
  },

  setUiTheme(t: UiTheme) {
    set({ uiTheme: t });
    saveUiTheme(t);
    applyUiTheme(t);
    // 各风格的默认明暗不同（液态玻璃默认浅色）：未显式选过明暗时随之更新
    const th = loadTheme();
    set({ theme: th });
    applyTheme(th);
    applyAccent(get().accent);
  },

  setAccent(key) {
    set({ accent: key });
    saveAccent(key);
    applyAccent(key);
  },

  setSkin(key) {
    set({ skin: key });
    saveSkin(key);
    applySkin(key);
  },

  setFxAudio(on) {
    set({ fxAudio: on });
    saveFxPref(on);
    // 皮肤背景在完整版/律动基座版之间切换由 DynamicBackdrop 的
    // effect 响应 fxAudio 变化统一驱动，这里只落状态与偏好
  },
  setSourcesResult(r) {
    if (typeof r === "function") {
      set((s) => ({ sourcesResult: r(s.sourcesResult) }));
    } else {
      set({ sourcesResult: r });
    }
    captureAndSaveViewSession(get());
  },

  setSourcesTab(t) {
    set({ sourcesTab: t });
    captureAndSaveViewSession(get());
  },
});
