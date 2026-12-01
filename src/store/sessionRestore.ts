//! 会话恢复持久化：记住上次视图上下文（含进阶子页面）与上次播放进度/队列。
import type {
  BiliTrack,
  CurrentTrack,
  KgSong,
  NeteaseTrack,
  OnlineRecState,
  OnlineSearchType,
  OnlineSource,
  QqSong,
  QueueItem,
  RepeatMode,
  ViewName,
} from "../types";
import type { Store } from "./contract";

const PREF_RESTORE_VIEW_KEY = "rustmusic.pref.restoreView";
const PREF_RESTORE_PLAYBACK_KEY = "rustmusic.pref.restorePlayback";
const SESSION_VIEW_KEY = "rustmusic.session.view";
const SESSION_PLAYBACK_KEY = "rustmusic.session.playback";

const VALID_VIEWS = new Set<ViewName>([
  "liked",
  "recent",
  "sources",
  "netease",
  "qq",
  "kugou",
  "settings",
  "playlist",
  "artist",
  "album",
]);

const VALID_SOURCES_TABS = new Set(["bilibili", "navidrome", "other", "downloads"] as const);

export interface SavedOnlineRecCtx {
  origin: "top" | "playlist" | "daily" | "fm";
  title: string;
  cover: string;
  subtitle: string;
  topId?: number;
  playlistId?: number | string;
}

export interface SavedBiliSpaceCtx {
  mid: string;
  order: "pubdate" | "click" | "stow";
}

export interface SavedViewSession {
  view: ViewName;
  viewParam: number;
  detailName?: string;
  detailSource?: "netease" | "qq" | "kugou" | null;
  viewHistory?: { view: ViewName; viewParam: number; detailName: string }[];
  sourcesTab?: "bilibili" | "navidrome" | "other" | "downloads";
  onlineSearchType?: Record<OnlineSource, OnlineSearchType>;
  onlineLastKw?: Record<OnlineSource, string>;
  onlineRecCtx?: Partial<Record<OnlineSource, SavedOnlineRecCtx | null>>;
  biliSpaceCtx?: SavedBiliSpaceCtx | null;
}

export interface SavedPlaybackSession {
  current: CurrentTrack | null;
  queue: QueueItem[];
  qIndex: number;
  pos: number;
  dur: number;
  repeat: RepeatMode;
  shuffle: boolean;
  queueFinished: boolean;
  playingSourceId: number | null;
  onlineMeta?: {
    netease?: Record<number, NeteaseTrack>;
    qq?: Record<string, QqSong>;
    kugou?: Record<string, KgSong>;
    bili?: Record<string, BiliTrack>;
    nd?: Record<
      string,
      { title: string; artist: string; album: string; cover: string; durationMs: number }
    >;
  };
  savedAt: number;
}

/** 记忆各在线曲库的“单曲 | 歌单”搜索模式（供 NeteaseView 与会话快照共享） */
const searchTypeMap: Record<OnlineSource, OnlineSearchType> = {
  netease: "track",
  qq: "track",
  kugou: "track",
};

export function getOnlineSearchType(source: OnlineSource): OnlineSearchType {
  return source === "kugou" ? "track" : searchTypeMap[source];
}

export function setOnlineSearchType(source: OnlineSource, next: OnlineSearchType): void {
  searchTypeMap[source] = source === "kugou" ? "track" : next;
}

/** 启动恢复时注入的一次性在线曲库恢复指令（挂载对应源视图时消费一次即清空） */
export interface PendingOnlineRestore {
  source: OnlineSource;
  searchType: OnlineSearchType;
  kw: string;
  rec: SavedOnlineRecCtx | null;
}

let pendingOnlineRestores: Partial<Record<OnlineSource, PendingOnlineRestore>> = {};
let pendingSourcesRestore: SavedBiliSpaceCtx | null = null;

export function setPendingOnlineRestore(source: OnlineSource, task: PendingOnlineRestore | null): void {
  if (task) pendingOnlineRestores[source] = task;
  else delete pendingOnlineRestores[source];
}

export function consumePendingOnlineRestore(source: OnlineSource): PendingOnlineRestore | null {
  const item = pendingOnlineRestores[source] ?? null;
  delete pendingOnlineRestores[source];
  return item;
}

export function setPendingSourcesRestore(ctx: SavedBiliSpaceCtx | null): void {
  pendingSourcesRestore = ctx;
}

export function consumePendingSourcesRestore(): SavedBiliSpaceCtx | null {
  const item = pendingSourcesRestore;
  pendingSourcesRestore = null;
  return item;
}

// ---------- 设置开关读写 ----------

export function loadRestoreViewPref(): boolean {
  try {
    return localStorage.getItem(PREF_RESTORE_VIEW_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveRestoreViewPref(on: boolean): void {
  try {
    localStorage.setItem(PREF_RESTORE_VIEW_KEY, on ? "1" : "0");
    if (!on) localStorage.removeItem(SESSION_VIEW_KEY);
  } catch {}
}

export function loadRestorePlaybackPref(): boolean {
  try {
    return localStorage.getItem(PREF_RESTORE_PLAYBACK_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveRestorePlaybackPref(on: boolean): void {
  try {
    localStorage.setItem(PREF_RESTORE_PLAYBACK_KEY, on ? "1" : "0");
    if (!on) localStorage.removeItem(SESSION_PLAYBACK_KEY);
  } catch {}
}

// ---------- 页面与子上下文快照 ----------

function simplifyRec(rec: OnlineRecState | null): SavedOnlineRecCtx | null {
  if (!rec) return null;
  if (rec.origin === "random") return null;
  return {
    origin: rec.origin,
    title: rec.title,
    cover: rec.cover,
    subtitle: rec.subtitle,
    ...(rec.topId != null ? { topId: rec.topId } : {}),
    ...(rec.playlistId != null ? { playlistId: rec.playlistId } : {}),
  };
}

export function captureAndSaveViewSession(s: Store): void {
  if (!s.ready || !s.restoreView) return;
  const view: ViewName = s.view === "library" ? "liked" : s.view;
  const biliSpaceCtx: SavedBiliSpaceCtx | null =
    s.sourcesResult?.type === "space" && s.sourcesResult.mid
      ? { mid: s.sourcesResult.mid, order: s.sourcesResult.order }
      : null;

  const payload: SavedViewSession = {
    view,
    viewParam: s.viewParam,
    detailName: s.detailName,
    detailSource: s.detailSource,
    viewHistory: s.viewHistory.slice(-5),
    sourcesTab: s.sourcesTab,
    onlineSearchType: {
      netease: searchTypeMap.netease,
      qq: searchTypeMap.qq,
      kugou: "track",
    },
    onlineLastKw: { ...s.lastKw },
    onlineRecCtx: {
      netease: simplifyRec(s.onlineRec.netease),
      qq: simplifyRec(s.onlineRec.qq),
      kugou: simplifyRec(s.onlineRec.kugou),
    },
    biliSpaceCtx,
  };
  try {
    localStorage.setItem(SESSION_VIEW_KEY, JSON.stringify(payload));
  } catch {}
}

export function loadSavedViewSession(): SavedViewSession | null {
  if (!loadRestoreViewPref()) return null;
  try {
    const raw = localStorage.getItem(SESSION_VIEW_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SavedViewSession>;
    if (!p || typeof p !== "object" || !p.view || !VALID_VIEWS.has(p.view)) {
      return null;
    }
    const sourcesTab =
      p.sourcesTab && VALID_SOURCES_TABS.has(p.sourcesTab) ? p.sourcesTab : "bilibili";
    const viewHistory = Array.isArray(p.viewHistory)
      ? p.viewHistory
          .filter(
            (h) =>
              h &&
              typeof h.view === "string" &&
              VALID_VIEWS.has(h.view) &&
              typeof h.viewParam === "number" &&
              typeof h.detailName === "string"
          )
          .slice(-5)
      : [];
    return {
      view: p.view,
      viewParam: typeof p.viewParam === "number" ? p.viewParam : 0,
      detailName: typeof p.detailName === "string" ? p.detailName : "",
      detailSource:
        p.detailSource === "netease" || p.detailSource === "qq" || p.detailSource === "kugou"
          ? p.detailSource
          : null,
      viewHistory,
      sourcesTab,
      onlineSearchType: p.onlineSearchType,
      onlineLastKw: p.onlineLastKw,
      onlineRecCtx: p.onlineRecCtx,
      biliSpaceCtx:
        p.biliSpaceCtx && typeof p.biliSpaceCtx.mid === "string" ? p.biliSpaceCtx : null,
    };
  } catch {
    return null;
  }
}

// ---------- 播放进度与队列快照 ----------

const PLAYBACK_SAVE_THROTTLE_MS = 5000;
const MAX_ONLINE_META_SAVED = 400;
let lastPlaybackSaveAt = 0;

/** 仅提取当前队列中引用的在线曲目元数据，控制快照体积 */
function pickQueueOnlineMeta(
  queue: QueueItem[],
  qIndex: number,
  s: Pick<Store, "neteaseCache" | "qqCache" | "kugouCache" | "biliCache" | "ndCache">
): SavedPlaybackSession["onlineMeta"] {
  if (!queue.length) return undefined;
  const netease: Record<number, NeteaseTrack> = {};
  const qq: Record<string, QqSong> = {};
  const kugou: Record<string, KgSong> = {};
  const bili: Record<string, BiliTrack> = {};
  const nd: Record<
    string,
    { title: string; artist: string; album: string; cover: string; durationMs: number }
  > = {};

  // 以 qIndex 为中心向两侧优先采集，保证当前曲目与前后邻居一定完整保留
  const order: number[] = [];
  const center = Math.max(0, Math.min(queue.length - 1, qIndex));
  order.push(center);
  for (let d = 1; order.length < queue.length; d++) {
    if (center + d < queue.length) order.push(center + d);
    if (center - d >= 0) order.push(center - d);
  }

  let savedCount = 0;
  for (const idx of order) {
    if (savedCount >= MAX_ONLINE_META_SAVED) break;
    const item = queue[idx];
    if (item.kind === "netease") {
      const m = s.neteaseCache[item.id];
      if (m && !netease[item.id]) {
        netease[item.id] = {
          id: m.id,
          name: m.name,
          ar: m.ar.slice(0, 6).map((a) => ({ name: a.name })),
          al: { name: m.al?.name ?? "", picUrl: m.al?.picUrl ?? "" },
          dt: m.dt,
          fee: m.fee,
        };
        savedCount++;
      }
    } else if (item.kind === "qq") {
      const m = s.qqCache[item.id];
      if (m && !qq[item.id]) {
        qq[item.id] = m;
        savedCount++;
      }
    } else if (item.kind === "kugou") {
      const m = s.kugouCache[item.id];
      if (m && !kugou[item.id]) {
        kugou[item.id] = m;
        savedCount++;
      }
    } else if (item.kind === "bilibili") {
      const m = s.biliCache[item.id];
      if (m && !bili[item.id]) {
        bili[item.id] = m;
        savedCount++;
      }
    } else if (item.kind === "navidrome") {
      const m = s.ndCache[item.id];
      if (m && !nd[item.id]) {
        nd[item.id] = m;
        savedCount++;
      }
    }
  }

  const out: SavedPlaybackSession["onlineMeta"] = {};
  if (Object.keys(netease).length) out.netease = netease;
  if (Object.keys(qq).length) out.qq = qq;
  if (Object.keys(kugou).length) out.kugou = kugou;
  if (Object.keys(bili).length) out.bili = bili;
  if (Object.keys(nd).length) out.nd = nd;
  return Object.keys(out).length ? out : undefined;
}

export function savePlaybackSessionNow(s: Store): void {
  if (!s.ready || !s.restorePlayback) return;
  lastPlaybackSaveAt = Date.now();
  if (!s.current && !s.queue.length) {
    try {
      localStorage.removeItem(SESSION_PLAYBACK_KEY);
    } catch {}
    return;
  }
  const payload: SavedPlaybackSession = {
    current: s.current,
    queue: s.queue,
    qIndex: s.qIndex,
    pos: Math.max(0, Math.round(s.pos)),
    dur: Math.max(0, Math.round(s.dur)),
    repeat: s.repeat,
    shuffle: s.shuffle,
    queueFinished: s.queueFinished,
    playingSourceId: s.playingSourceId,
    onlineMeta: pickQueueOnlineMeta(s.queue, s.qIndex, s),
    savedAt: lastPlaybackSaveAt,
  };
  try {
    localStorage.setItem(SESSION_PLAYBACK_KEY, JSON.stringify(payload));
  } catch {}
}

export function throttledSavePlaybackPos(s: Store): void {
  if (!s.ready || !s.restorePlayback || !s.current) return;
  const now = Date.now();
  if (now - lastPlaybackSaveAt < PLAYBACK_SAVE_THROTTLE_MS) return;
  savePlaybackSessionNow(s);
}

export function clearPlaybackSession(): void {
  try {
    localStorage.removeItem(SESSION_PLAYBACK_KEY);
  } catch {}
}

interface BackendLastPos {
  kind: string;
  id?: number | null;
  nid?: number | null;
  qid?: string | null;
  kgid?: string | null;
  path?: string;
  pos?: number;
  savedAt?: number;
}

function matchesCurrentTrack(cur: CurrentTrack, b: BackendLastPos): boolean {
  if (cur.kind !== b.kind) return false;
  if (cur.kind === "track") return cur.id != null && cur.id === b.id;
  if (cur.kind === "netease") return cur.nid != null && cur.nid === b.nid;
  if (cur.kind === "qq") return cur.qid != null && cur.qid === b.qid;
  if (cur.kind === "kugou") return cur.kgid != null && cur.kgid === b.kgid;
  if (cur.kind === "bilibili" || cur.kind === "navidrome") {
    return cur.qid != null && cur.qid === b.qid;
  }
  return Boolean(cur.path && cur.path === b.path);
}

export function loadSavedPlaybackSession(
  lastBackendPosRaw?: string | null
): SavedPlaybackSession | null {
  if (!loadRestorePlaybackPref()) return null;
  try {
    const raw = localStorage.getItem(SESSION_PLAYBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedPlaybackSession>;
    if (!parsed || typeof parsed !== "object") return null;

    const queue = Array.isArray(parsed.queue) ? parsed.queue : [];
    const current = parsed.current ?? null;
    if (!current && !queue.length) return null;

    let pos = typeof parsed.pos === "number" && Number.isFinite(parsed.pos) ? Math.max(0, parsed.pos) : 0;
    const dur = typeof parsed.dur === "number" && Number.isFinite(parsed.dur) ? Math.max(0, parsed.dur) : 0;
    const savedAt = typeof parsed.savedAt === "number" ? parsed.savedAt : 0;

    // 若托盘直退等场景下后端记录了更晚的同一首歌进度，采纳后端精确毫秒位置
    if (current && lastBackendPosRaw) {
      try {
        const b = JSON.parse(lastBackendPosRaw) as BackendLastPos;
        if (
          b &&
          typeof b.pos === "number" &&
          Number.isFinite(b.pos) &&
          typeof b.savedAt === "number" &&
          b.savedAt >= savedAt &&
          matchesCurrentTrack(current, b)
        ) {
          pos = Math.max(0, b.pos);
        }
      } catch {}
    }

    if (dur > 0 && pos > dur) pos = dur;

    return {
      current,
      queue,
      qIndex: typeof parsed.qIndex === "number" ? parsed.qIndex : 0,
      pos,
      dur,
      repeat:
        parsed.repeat === "all" || parsed.repeat === "one" || parsed.repeat === "off"
          ? parsed.repeat
          : "all",
      shuffle: Boolean(parsed.shuffle),
      queueFinished: Boolean(parsed.queueFinished),
      playingSourceId:
        typeof parsed.playingSourceId === "number" ? parsed.playingSourceId : null,
      onlineMeta: parsed.onlineMeta,
      savedAt,
    };
  } catch {
    return null;
  }
}
