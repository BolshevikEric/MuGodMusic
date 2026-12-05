//! 在线歌曲播放优先级调度器：
//! ① 歌曲原源 > ② 原有三个音源（策略 B 严格同曲跨平台匹配） > ③ 音源脚本（需开启开关）。
//! 当三源均未登录且音源脚本开关打开时，直接跳过无效跨平台试错直奔音源脚本。
import { api } from "../api";
import { tr } from "../i18n";
import type {
  AuthStatusSnapshot,
  FallbackCandidate,
  OnlinePlayOutcome,
  PlayFailureReason,
} from "../types";
import type { Store } from "./contract";

type OnlineKind = "netease" | "qq" | "kugou";
export type OnlineQueueItem =
  | { kind: "netease"; id: number }
  | { kind: "qq" | "kugou"; id: string };

interface OriginTrackMeta {
  kind: OnlineKind;
  id: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  durationMs: number;
  vip: boolean;
  mediaMid: string;
  albumMid: string;
  albumAudioId: number;
  albumId: number;
  hqHash: string;
  sqHash: string;
  superHash: string;
}

const SESSION_MATCH_CAP = 200;
const sessionMatchCache = new Map<string, FallbackCandidate[]>();

function rememberMatches(originKey: string, list: FallbackCandidate[]) {
  if (!list.length) return;
  if (sessionMatchCache.size >= SESSION_MATCH_CAP) {
    const firstKey = sessionMatchCache.keys().next().value;
    if (firstKey !== undefined) sessionMatchCache.delete(firstKey);
  }
  sessionMatchCache.set(originKey, list);
}

const KIND_NAME: Record<OnlineKind, { zh: string; en: string }> = {
  netease: { zh: "网易云", en: "NetEase" },
  qq: { zh: "QQ音乐", en: "QQ Music" },
  kugou: { zh: "酷狗", en: "Kugou" },
};

function reasonBrief(reason?: PlayFailureReason): { zh: string; en: string } {
  switch (reason) {
    case "not_logged_in":
      return { zh: "未登录", en: "not signed in" };
    case "session_expired":
      return { zh: "登录已过期", en: "session expired" };
    case "need_vip":
      return { zh: "需要 VIP 权益", en: "VIP required" };
    case "no_copyright":
      return { zh: "无版权或已下架", en: "unavailable/removed" };
    case "rate_limited":
      return { zh: "请求频繁限流", en: "rate limited" };
    default:
      return { zh: "不可播放", en: "unplayable" };
  }
}

function buildOriginMeta(
  item: OnlineQueueItem,
  state: Store
): OriginTrackMeta | null {
  if (item.kind === "netease") {
    const t = state.neteaseCache[item.id];
    if (!t) return null;
    return {
      kind: "netease",
      id: String(t.id),
      title: t.name,
      artist: t.ar.map((a) => a.name).join(" / "),
      album: t.al?.name ?? "",
      cover: t.al?.picUrl ?? "",
      durationMs: t.dt,
      vip: t.fee === 1 || t.fee === 4,
      mediaMid: "",
      albumMid: "",
      albumAudioId: 0,
      albumId: 0,
      hqHash: "",
      sqHash: "",
      superHash: "",
    };
  }
  if (item.kind === "qq") {
    const t = state.qqCache[item.id];
    if (!t) return null;
    return {
      kind: "qq",
      id: t.id,
      title: t.name,
      artist: t.singer,
      album: t.album,
      cover: t.albumMid
        ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${t.albumMid}.jpg`
        : "",
      durationMs: t.durationMs,
      vip: t.vip ?? false,
      mediaMid: t.mediaMid,
      albumMid: t.albumMid,
      albumAudioId: 0,
      albumId: 0,
      hqHash: "",
      sqHash: "",
      superHash: "",
    };
  }
  const t = state.kugouCache[item.id];
  if (!t) return null;
  return {
    kind: "kugou",
    id: t.id,
    title: t.name,
    artist: t.singer,
    album: t.album,
    cover: t.cover,
    durationMs: t.durationMs,
    vip: t.vip ?? false,
    mediaMid: "",
    albumMid: "",
    albumAudioId: t.albumAudioId ?? 0,
    albumId: t.albumId ?? 0,
    hqHash: t.hqHash ?? "",
    sqHash: t.sqHash ?? "",
    superHash: t.superHash ?? "",
  };
}

function playOriginByMeta(meta: OriginTrackMeta): Promise<OnlinePlayOutcome> {
  if (meta.kind === "netease") {
    return api.onlinePlayClassified({
      kind: "netease",
      netease: {
        id: Number(meta.id),
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        cover: meta.cover,
        durationMs: meta.durationMs,
        vip: meta.vip,
      },
    });
  }
  if (meta.kind === "qq") {
    return api.onlinePlayClassified({
      kind: "qq",
      qq: {
        songmid: meta.id,
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        albumMid: meta.albumMid,
        mediaMid: meta.mediaMid,
        durationMs: meta.durationMs,
        vip: meta.vip,
      },
    });
  }
  return api.onlinePlayClassified({
    kind: "kugou",
    kugou: {
      hash: meta.id,
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      cover: meta.cover,
      durationMs: meta.durationMs,
      vip: meta.vip,
      albumAudioId: meta.albumAudioId,
      albumId: meta.albumId,
      hqHash: meta.hqHash,
      sqHash: meta.sqHash,
      superHash: meta.superHash,
    },
  });
}

function playCandidate(cand: FallbackCandidate): Promise<OnlinePlayOutcome> {
  if (cand.kind === "netease") {
    return api.onlinePlayClassified({
      kind: "netease",
      netease: {
        id: Number(cand.id),
        title: cand.title,
        artist: cand.artist,
        album: cand.album,
        cover: cand.cover,
        durationMs: cand.durationMs,
        vip: cand.vip,
      },
    });
  }
  if (cand.kind === "qq") {
    return api.onlinePlayClassified({
      kind: "qq",
      qq: {
        songmid: cand.id,
        title: cand.title,
        artist: cand.artist,
        album: cand.album,
        albumMid: cand.albumMid,
        mediaMid: cand.mediaMid,
        durationMs: cand.durationMs,
        vip: cand.vip,
      },
    });
  }
  return api.onlinePlayClassified({
    kind: "kugou",
    kugou: {
      hash: cand.id,
      title: cand.title,
      artist: cand.artist,
      album: cand.album,
      cover: cand.cover,
      durationMs: cand.durationMs,
      vip: cand.vip,
      albumAudioId: cand.albumAudioId,
      albumId: cand.albumId,
      hqHash: cand.hqHash,
      sqHash: cand.sqHash,
      superHash: cand.superHash,
    },
  });
}

export async function playOnlineWithFallback(opts: {
  item: OnlineQueueItem;
  get: () => Store;
  isStale: () => boolean;
  ok: (sourceHint?: string) => void;
  fail: (msg: string) => void;
}): Promise<void> {
  const { item, get, isStale, ok, fail } = opts;
  const state = get();
  const meta = buildOriginMeta(item, state);
  if (!meta) {
    fail(tr("曲目信息缺失，请重试", "Missing track metadata, please retry"));
    return;
  }

  const fallbackEnabled = state.playbackFallbackEnabled;
  const scriptEnabled = state.extScriptFallbackEnabled;

  let auth: AuthStatusSnapshot;
  try {
    auth = await api.authStatusSnapshot();
  } catch {
    auth = {
      netease: state.neteaseLoggedIn,
      qq: state.qqLoggedIn,
      kugou: state.kugouLoggedIn,
      anyLoggedIn: state.neteaseLoggedIn || state.qqLoggedIn || state.kugouLoggedIn,
      hasEnabledScript: false,
    };
  }
  if (isStale()) return;

  const canUseScript = scriptEnabled && auth.hasEnabledScript;
  const allUnloggedWithScript = !auth.anyLoggedIn && canUseScript;

  // 若三源均未登录且音源脚本开关打开：
  // 1) 若原曲是 QQ（未登录必然失败）或已明确标记 VIP，直接跳过原源和三源试探，一步直达音源脚本
  let originOutcome: OnlinePlayOutcome | null = null;
  if (allUnloggedWithScript && (meta.kind === "qq" || meta.vip)) {
    originOutcome = {
      ok: false,
      reason: "not_logged_in",
      message: tr("内置三源均未登录，已直接使用音源脚本", "All native sources signed out; using script"),
      retryableFallback: true,
    };
  } else {
    // ① 第一优先级：歌曲原源
    try {
      originOutcome = await playOriginByMeta(meta);
    } catch (e) {
      originOutcome = {
        ok: false,
        reason: "network_error",
        message: String(e),
        retryableFallback: true,
      };
    }
    if (isStale()) return;
    if (originOutcome.ok) {
      const lbl = tr(KIND_NAME[meta.kind].zh, KIND_NAME[meta.kind].en);
      ok(tr(`当前使用「${lbl}」原源播放`, `Playing from "${lbl}" (original source)`));
      return;
    }
  }

  const originMsg =
    originOutcome.message || tr("原源暂不可播放", "Original source unavailable");

  // 既未开跨平台换源也未开脚本兜底：严格兼容原有模式
  if ((!fallbackEnabled && !canUseScript) || !originOutcome.retryableFallback) {
    fail(originMsg);
    return;
  }

  const originKey = `${meta.kind}:${meta.id}`;
  let matchedCandidates: FallbackCandidate[] = [];

  // ② 第二优先级：原有三个音源（策略 B 严格同曲跨平台匹配）
  // 如果三源均未登录且开了音源脚本，则跳过注定受限/低效的跨平台试探，直接进音源脚本
  if (fallbackEnabled && !allUnloggedWithScript) {
    const allBuiltins: OnlineKind[] = ["netease", "qq", "kugou"];
    const targetKinds = allBuiltins.filter((k) => {
      if (k === meta.kind) return false;
      // QQ 未登录任何歌曲都会拒播，直接剪枝避免无谓网络请求
      if (k === "qq" && !auth.qq) return false;
      return true;
    });

    if (targetKinds.length > 0) {
      const cached = sessionMatchCache.get(originKey);
      if (cached && cached.length > 0) {
        matchedCandidates = cached.filter((c) => targetKinds.includes(c.kind));
      }
      if (matchedCandidates.length === 0) {
        try {
          matchedCandidates = await api.fallbackMatchCandidates({
            originKind: meta.kind,
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            durationMs: meta.durationMs,
            targetKinds,
          });
          if (isStale()) return;
          if (matchedCandidates.length > 0) {
            rememberMatches(originKey, matchedCandidates);
          }
        } catch {
          matchedCandidates = [];
        }
      }

      for (const cand of matchedCandidates.slice(0, 3)) {
        if (isStale()) return;
        try {
          const res = await playCandidate(cand);
          if (isStale()) return;
          if (res.ok) {
            const rInfo = reasonBrief(originOutcome.reason);
            const fromLbl = tr(KIND_NAME[meta.kind].zh, KIND_NAME[meta.kind].en);
            const toLbl = tr(KIND_NAME[cand.kind].zh, KIND_NAME[cand.kind].en);
            ok(
              tr(
                `${fromLbl}${rInfo.zh}，已自动匹配至「${toLbl}」播放`,
                `${fromLbl} (${rInfo.en}); switched to "${toLbl}"`
              )
            );
            return;
          }
        } catch {
          // 当前候选播放失败，继续尝试下一候选
        }
      }
    }
  }

  // ③ 第三优先级：音源脚本（需要打开兜底开关）
  if (canUseScript) {
    // 3A：优先尝试用音源脚本解析“歌曲原源”本身（保证版本/时长 100% 原汁原味）
    try {
      const scriptRes = await api.extScriptPlay({
        resolvePlatform: meta.kind,
        resolveSongId: meta.id,
        mediaMid: meta.mediaMid,
        hash: meta.kind === "kugou" ? meta.id : "",
        displayKind: meta.kind,
        displayId: meta.id,
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        cover: meta.cover,
        durationMs: meta.durationMs,
        vip: meta.vip,
      });
      if (isStale()) return;
      const rInfo = reasonBrief(originOutcome.reason);
      ok(
        tr(
          allUnloggedWithScript
            ? `未登录原生账号，已由「${scriptRes.scriptName}」解析播放`
            : `原源${rInfo.zh}，已由「${scriptRes.scriptName}」解析播放`,
          allUnloggedWithScript
            ? `Playing via script "${scriptRes.scriptName}"`
            : `Source ${rInfo.en}; playing via script "${scriptRes.scriptName}"`
        )
      );
      return;
    } catch {
      // 原源在脚本解析失败，若还有策略 B 匹配到的跨平台候选 ID（或补充搜一次）继续用脚本兜底
    }
    if (isStale()) return;

    if (matchedCandidates.length === 0) {
      const otherKinds = (["netease", "qq", "kugou"] as OnlineKind[]).filter(
        (k) => k !== meta.kind
      );
      try {
        matchedCandidates = await api.fallbackMatchCandidates({
          originKind: meta.kind,
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          durationMs: meta.durationMs,
          targetKinds: otherKinds,
        });
        if (isStale()) return;
        if (matchedCandidates.length > 0) {
          rememberMatches(originKey, matchedCandidates);
        }
      } catch {
        matchedCandidates = [];
      }
    }

    for (const cand of matchedCandidates.slice(0, 2)) {
      if (isStale()) return;
      try {
        const scriptRes = await api.extScriptPlay({
          resolvePlatform: cand.kind,
          resolveSongId: cand.id,
          mediaMid: cand.mediaMid,
          hash: cand.kind === "kugou" ? cand.id : "",
          displayKind: meta.kind,
          displayId: meta.id,
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          cover: meta.cover,
          durationMs: meta.durationMs,
          vip: meta.vip,
        });
        if (isStale()) return;
        ok(
          tr(
            `已跨平台匹配并由「${scriptRes.scriptName}」播放`,
            `Cross-platform matched and playing via "${scriptRes.scriptName}"`
          )
        );
        return;
      } catch {
        // 继续尝试下一个候选
      }
    }
  }

  if (isStale()) return;

  // 若开启了自动换源但某个单平台（如未登录 QQ）碰巧所有其余平台与脚本都没拿下这首歌，
  // 且另外还有已登录的源可能能放队列接下来的歌曲，避免把单曲的“未登录 QQ”当成整个队列停播条件
  if (
    fallbackEnabled &&
    originOutcome.reason === "not_logged_in" &&
    auth.anyLoggedIn
  ) {
    const lbl = tr(KIND_NAME[meta.kind].zh, KIND_NAME[meta.kind].en);
    fail(
      tr(
        `${lbl}需登录授权且无替代音源（已跳过）`,
        `${lbl} authorization required and no fallback available`
      )
    );
    return;
  }

  fail(originMsg);
}
