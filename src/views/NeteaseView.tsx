import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Cloud,
  ListChecks,
  ListPlus,
  LogOut,
  MoreHorizontal,
  Play,
  Search,
  ShieldCheck,
  Loader2,
  Shuffle,
  X,
  Download,
  History,
  ListMusic,
  Headphones,
  Link2,
  ArrowUpRight,
  CalendarCheck,
} from "lucide-react";
import { useStore } from "../store";
import { capOnlineCache, pinnedIdsOf } from "../store/onlineCache";
import {
  captureAndSaveViewSession,
  consumePendingOnlineRestore,
  getOnlineSearchType,
  setOnlineSearchType,
} from "../store/sessionRestore";
import { useI18n } from "../i18n";
import { api } from "../api";
import { useVirtualWindow } from "../hooks/useVirtualWindow";
import { useLocatePill } from "../hooks/useLocatePill";
import LocateCurrentPill from "../components/LocateCurrentPill";
import CoverImg from "../components/CoverImg";
import type {
  NeteaseTrack,
  OnlineNavSnapshot,
  OnlineRecState,
  OnlineSearchType,
  QqSong,
  QueueItem,
} from "../types";
import { fmtTime } from "../utils";
import { ImportPlaylistModal } from "./online/ImportPlaylistModal";
import { PlaylistPickerModal } from "./online/PlaylistPickerModal";
import { QrLoginModal } from "./online/QrLoginModal";
import { RowMenu } from "./online/RowMenu";
import { TrackRowItem } from "./online/TrackRowItem";
import ViewShell from "../components/ViewShell";
import {
  loadSearchHistory,
  SEARCH_HISTORY_KEY,
  qqCover,
  type OnlineRow,
  type Source,
} from "./online/shared";


function formatPlayCount(n: number): string {
  if (!n || n <= 0) return "0";
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}亿`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}万`;
  return String(n);
}

function looksLikePlaylistLink(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  if (
    s.includes("music.163.com") ||
    s.includes("163cn.tv") ||
    s.includes("y.qq.com")
  ) {
    return true;
  }
  return /^(?:netease|wy|qq|tx)\s*:\s*\d{4,}$/i.test(s);
}

function parseBarePlaylistId(raw: string): number | null {
  const m = raw.trim().match(/^(\d{5,15})$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseKugouCollectionId(raw: string): string | null {
  const s = raw.trim();
  const stripped = s.replace(/^(?:kugou|kg)\s*:\s*/i, "");
  return /^collection_\d+_\d+_\d+_\d+$/i.test(stripped) ? stripped : null;
}

export default function OnlineLibraryView({ source }: { source: Source }) {
  const { tr } = useI18n();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onFocusSearch = () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("rm:focus-search", onFocusSearch);
    return () => window.removeEventListener("rm:focus-search", onFocusSearch);
  }, []);
  const uiTheme = useStore((s) => s.uiTheme);
  const isLiquid = uiTheme === "liquid";
  const isSkeuo = uiTheme === "skeuo";
  const qqPage = useStore((s) => s.qqPage);
  const kugouPage = useStore((s) => s.kugouPage);
  const neteaseResults = useStore((s) => s.neteaseResults);
  const neteaseSearching = useStore((s) => s.neteaseSearching);
  const neteaseSearched = useStore((s) => s.neteaseSearched);
  const neteaseTotal = useStore((s) => s.neteaseTotal);
  const neteasePlaylists = useStore((s) => s.neteasePlaylists);
  const neteasePlaylistTotal = useStore((s) => s.neteasePlaylistTotal);
  const neteasePlaylistSearching = useStore((s) => s.neteasePlaylistSearching);
  const neteasePlaylistSearched = useStore((s) => s.neteasePlaylistSearched);
  const qqResults = useStore((s) => s.qqResults);
  const qqSearching = useStore((s) => s.qqSearching);
  const qqSearched = useStore((s) => s.qqSearched);
  const qqPlaylists = useStore((s) => s.qqPlaylists);
  const qqPlaylistSearching = useStore((s) => s.qqPlaylistSearching);
  const qqPlaylistSearched = useStore((s) => s.qqPlaylistSearched);
  const qqPlaylistPage = useStore((s) => s.qqPlaylistPage);
  const qqPlaylistHasMore = useStore((s) => s.qqPlaylistHasMore);
  const kugouResults = useStore((s) => s.kugouResults);
  const kugouSearching = useStore((s) => s.kugouSearching);
  const kugouSearched = useStore((s) => s.kugouSearched);
  const kugouPlaylists = useStore((s) => s.kugouPlaylists);
  const kugouPlaylistSearching = useStore((s) => s.kugouPlaylistSearching);
  const kugouPlaylistSearched = useStore((s) => s.kugouPlaylistSearched);
  const kugouPlaylistPage = useStore((s) => s.kugouPlaylistPage);
  const kugouPlaylistHasMore = useStore((s) => s.kugouPlaylistHasMore);
  const current = useStore((s) => s.current);
  const playing = useStore((s) => s.playing);
  const savedOnline = useStore((s) => s.savedOnline);
  const toggleLikeOnline = useStore((s) => s.toggleLikeOnline);
  const downloadOnline = useStore((s) => s.downloadOnline);
  const addOnlineToPlaylist = useStore((s) => s.addOnlineToPlaylist);
  const neteaseLiked = useStore((s) => s.neteaseLiked);
  const playNetease = useStore((s) => s.playNetease);
  const playQq = useStore((s) => s.playQq);
  const playKugou = useStore((s) => s.playKugou);
  const playNext = useStore((s) => s.playNext);
  const addToQueue = useStore((s) => s.addToQueue);
  const addManyToQueue = useStore((s) => s.addManyToQueue);
  const qqHasMore = useStore((s) => s.qqHasMore);
  const kugouHasMore = useStore((s) => s.kugouHasMore);
  const neteaseSearch = useStore((s) => s.neteaseSearch);
  const neteaseSearchPlaylists = useStore((s) => s.neteaseSearchPlaylists);
  const kugouSearch = useStore((s) => s.kugouSearch);
  const kugouSearchPlaylists = useStore((s) => s.kugouSearchPlaylists);
  const qqSearch = useStore((s) => s.qqSearch);
  const qqSearchPlaylists = useStore((s) => s.qqSearchPlaylists);
  const neteaseLoggedIn = useStore((s) => s.neteaseLoggedIn);
  const neteaseNickname = useStore((s) => s.neteaseNickname);
  const qqLoggedIn = useStore((s) => s.qqLoggedIn);
  const qqNickname = useStore((s) => s.qqNickname);
  const kugouLoggedIn = useStore((s) => s.kugouLoggedIn);
  const kugouNickname = useStore((s) => s.kugouNickname);
  const kugouMode = useStore((s) => s.kugouMode);
  const kugouAutoCheckin = useStore((s) => s.kugouAutoCheckin);
  const kugouCheckedInToday = useStore((s) => s.kugouCheckedInToday);
  const kugouLastCheckinMsg = useStore((s) => s.kugouLastCheckinMsg);
  const kugouCheckinBusy = useStore((s) => s.kugouCheckinBusy);
  const kugouSetMode = useStore((s) => s.kugouSetMode);
  const kugouSetAutoCheckin = useStore((s) => s.kugouSetAutoCheckin);
  const kugouCheckin = useStore((s) => s.kugouCheckin);
  const neteaseLogout = useStore((s) => s.neteaseLogout);
  const qqLogout = useStore((s) => s.qqLogout);
  const kugouLogout = useStore((s) => s.kugouLogout);
  const playlists = useStore((s) => s.playlists);
  const createPlaylist = useStore((s) => s.createPlaylist);
  const importNeteasePlaylist = useStore((s) => s.importNeteasePlaylist);
  const importQqPlaylist = useStore((s) => s.importQqPlaylist);
  const importKugouPlaylist = useStore((s) => s.importKugouPlaylist);
  const importAllPlaylists = useStore((s) => s.importAllPlaylists);
  const openDetailPage = useStore((s) => s.openDetailPage);
  const toast = useStore((s) => s.toast);

  const [kw, setKw] = useState(useStore.getState().lastKw[source] ?? "");
  const [searchType, setSearchTypeState] = useState<OnlineSearchType>(() =>
    getOnlineSearchType(source)
  );
  const setSearchType = (next: OnlineSearchType) => {
    setOnlineSearchType(source, next);
    setSearchTypeState(getOnlineSearchType(source));
    captureAndSaveViewSession(useStore.getState());
  };
  const activeSearchType: OnlineSearchType = searchType;
  const [resolvingLink, setResolvingLink] = useState(false);
  const [importingPlId, setImportingPlId] = useState<number | string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: OnlineRow } | null>(
    null
  );
  // 推荐态：随机歌单/榜单加载后接管列表展示，搜索时清空回到搜索态。
  // 存在 store（按源）：跳转歌手/专辑页再返回时还原当时的推荐列表
  const rec = useStore((s) => s.onlineRec[source]);
  const setRec = (r: OnlineRecState | null) =>
    useStore.getState().setOnlineRec(source, r);
  const [recLoading, setRecLoading] = useState(false);
  // 推荐/榜单异步请求代际号：切搜索、返回或卸载时递增，丢弃晚到的旧响应
  const recGenRef = useRef(0);
  useEffect(() => {
    return () => {
      recGenRef.current += 1;
    };
  }, []);
  const [toplists, setToplists] = useState<
    { id: number; name: string; cover: string }[]
  >([]);
  // 批量选择：key = `${kind}-${id}`，与行渲染 key 一致
  const [sel, setSel] = useState<Set<string>>(new Set());
  // 批量加入播放列表的待选行（非空时打开歌单选择弹窗）
  const [pickerRows, setPickerRows] = useState<OnlineRow[] | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [searchHistory, setSearchHistory] = useState<string[]>(loadSearchHistory);

  // ---------- 视图内导航历史（点歌手/专辑/搜索后可返回上一页） ----------
  // 栈存 store（按源）：跳转歌手/专辑页往返后，之前的搜索历史依然可逐步返回
  const navStack = useStore((s) => s.onlineNav[source]);
  const [qrSource, setQrSource] = useState<Source | null>(null);
  const [newPlName, setNewPlName] = useState("");
  // “创建并添加”进行中：双击会创建两个同名歌单（后端不按名去重）
  const [creatingPl, setCreatingPl] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importList, setImportList] = useState<
    { id: number | string; name: string; trackCount: number }[] | null
  >(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    name: string;
  } | null>(null);

  const playlistMode = !rec && activeSearchType === "playlist";
  const searching =
    resolvingLink ||
    (playlistMode
      ? source === "netease"
        ? neteasePlaylistSearching
        : source === "qq"
          ? qqPlaylistSearching
          : kugouPlaylistSearching
      : source === "netease"
        ? neteaseSearching
        : source === "qq"
          ? qqSearching
          : kugouSearching);
  const searched = playlistMode
    ? source === "netease"
      ? neteasePlaylistSearched
      : source === "qq"
        ? qqPlaylistSearched
        : kugouPlaylistSearched
    : source === "netease"
      ? neteaseSearched
      : source === "qq"
        ? qqSearched
        : kugouSearched;
  // 酷狗搜索/播放匿名可用；登录用于 VIP 曲目按会员权益播放
  const loggedIn =
    source === "netease"
      ? neteaseLoggedIn
      : source === "qq"
        ? qqLoggedIn
        : kugouLoggedIn;
  const nickname =
    source === "netease"
      ? neteaseNickname
      : source === "qq"
        ? qqNickname
        : kugouNickname;
  const sourceName =
    source === "netease"
      ? tr("网易云", "NetEase")
      : source === "qq"
        ? tr("QQ 音乐", "QQ Music")
        : kugouMode === "lite"
          ? tr("酷狗概念版", "KuGou Lite")
          : tr("酷狗", "Kugou");
  // 推荐入口（榜单/随便听听）三源都接了：酷狗为匿名接口
  const recommendable = true;

  // 推荐接口预取：榜单 chip 数据量小、匿名可拉，进视图静默加载；
  // 失败只影响推荐入口，不打扰搜索主流程。
  // 注意：此 effect 只在挂载时执行一次（App 对三个源是独立挂载的实例）。
  // 不要在这里清导航栈/推荐内容——它们按源存 store，清掉会毁掉
  // 「跳转歌手/专辑页 → 返回」的还原链（此前正是这个自毁导致无法返回）
  useEffect(() => {
    setKw(useStore.getState().lastKw[source] ?? "");
    setSearchTypeState(getOnlineSearchType(source));

    const restore = consumePendingOnlineRestore(source);
    if (restore) {
      setOnlineSearchType(source, restore.searchType);
      setSearchTypeState(getOnlineSearchType(source));
      if (restore.kw) {
        setKw(restore.kw);
      }
      const rCtx = restore.rec;
      if (rCtx) {
        if (rCtx.origin === "playlist" && rCtx.playlistId != null) {
          if (source === "netease" || source === "qq") {
            void openPlaylistDetail(
              source,
              Number(rCtx.playlistId),
              { title: rCtx.title, cover: rCtx.cover, subtitle: rCtx.subtitle },
              true
            );
          } else if (source === "kugou") {
            const gen = ++recGenRef.current;
            setRecLoading(true);
            api
              .kugouPlaylistTracks(String(rCtx.playlistId))
              .then((res) => {
                if (gen !== recGenRef.current) return;
                const next: OnlineRecState = {
                  origin: "playlist",
                  title: rCtx.title,
                  cover: rCtx.cover,
                  subtitle: rCtx.subtitle,
                  playlistId: String(rCtx.playlistId),
                  kugou: res.songs,
                };
                cacheRecSongs(next);
                setRec(next);
              })
              .catch(() => {})
              .finally(() => {
                if (gen === recGenRef.current) setRecLoading(false);
              });
          }
        } else if (rCtx.origin === "top" && rCtx.topId != null) {
          void loadToplist({ id: rCtx.topId, name: rCtx.title, cover: rCtx.cover });
        } else if (rCtx.origin === "daily" && source === "netease" && useStore.getState().neteaseLoggedIn) {
          void loadNeteaseFeed("daily", () => api.neteaseDailyRecommend());
        } else if (rCtx.origin === "fm" && source === "netease" && useStore.getState().neteaseLoggedIn) {
          void loadNeteaseFeed("fm", () => api.neteasePersonalFm());
        }
      } else if (restore.kw.trim() && !looksLikePlaylistLink(restore.kw)) {
        runSearchByType(restore.kw.trim(), restore.searchType);
      }
    }

    if (!recommendable) return;
    let dead = false;
    (async () => {
      try {
        if (source === "netease") {
          const r = await api.neteaseToplists();
          if (!dead)
            setToplists(
              (r.toplists ?? []).map((t) => ({
                id: t.id,
                name: t.name,
                cover: t.cover,
              }))
            );
        } else if (source === "qq") {
          const r = await api.qqToplists();
          if (!dead)
            setToplists(
              (r.toplists ?? []).map((t) => ({
                id: t.id,
                name: t.title,
                cover: t.pic,
              }))
            );
        } else {
          const r = await api.kugouToplists();
          if (!dead)
            setToplists(
              (r.toplists ?? []).map((t) => ({
                id: t.id,
                name: t.name,
                cover: t.pic,
              }))
            );
        }
      } catch {
        /* 榜单入口拿不到就隐藏，不报错 */
      }
    })();
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // 推荐曲目写入 store 缓存：与搜索结果一致，保证“下一首播放/加入队列”
  // 在从未播放过的情况下也能解析出曲目信息
  const cacheRecSongs = (r: OnlineRecState) => {
    if (r.netease) {
      useStore.setState((s) => ({
        neteaseCache: capOnlineCache(
          "netease",
          { ...s.neteaseCache, ...Object.fromEntries(r.netease!.map((t) => [t.id, t])) },
          s.neteaseCache,
          pinnedIdsOf("netease", s)
        ),
      }));
    } else if (r.qq) {
      useStore.setState((s) => ({
        qqCache: capOnlineCache(
          "qq",
          { ...s.qqCache, ...Object.fromEntries(r.qq!.map((t) => [t.id, t])) },
          s.qqCache,
          pinnedIdsOf("qq", s)
        ),
      }));
    } else if (r.kugou) {
      useStore.setState((s) => ({
        kugouCache: capOnlineCache(
          "kugou",
          { ...s.kugouCache, ...Object.fromEntries(r.kugou!.map((t) => [t.id, t])) },
          s.kugouCache,
          pinnedIdsOf("kugou", s)
        ),
      }));
    }
  };

  const loadRandom = async () => {
    if (recLoading) return;
    const gen = ++recGenRef.current;
    setRecLoading(true);
    try {
      if (source === "netease") {
        const r = await api.neteaseRandomPlaylist();
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "random",
          title: r.name,
          cover: r.cover,
          subtitle: r.creator,
          playlistId: r.id,
          netease: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      } else if (source === "qq") {
        const r = await api.qqRandomPlaylist();
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "random",
          title: r.name,
          cover: r.cover,
          subtitle: r.creator,
          playlistId: r.id,
          qq: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      } else {
        const r = await api.kugouRandomPlaylist();
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "random",
          title: r.name,
          cover: r.cover,
          subtitle: r.creator,
          playlistId: r.id,
          kugou: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      }
    } catch (e) {
      if (gen === recGenRef.current) toast(String(e), "error");
    } finally {
      if (gen === recGenRef.current) setRecLoading(false);
    }
  };

  const loadToplist = async (
    t: { id: number; name: string; cover: string },
    page = 1,
  ): Promise<QueueItem[]> => {
    if (recLoading) return [];
    setRecLoading(true);
    try {
      const append = page > 1 && rec?.origin === "top" && rec.topId === t.id;
      // 追加去重：榜单接口两次请求间数据变动会返回重叠条目
      //（同 key 双行 + React 行复用错位）
      const merge = <T extends { kind?: string; id?: string | number }>(
        old: T[] | undefined,
        add: T[],
        idOf?: (x: T) => string,
      ): T[] => {
        const seen = new Set((old ?? []).map((x) => (idOf ? idOf(x) : String(x.id))));
        const fresh = add.filter((x) => !seen.has(idOf ? idOf(x) : String(x.id)));
        return [...(old ?? []), ...fresh];
      };
      const next: OnlineRecState =
        source === "netease"
          ? await (async () => {
              const r = await api.neteaseToplistTracks(t.id, page);
              const prev = append ? rec : undefined;
              return {
                origin: "top" as const,
                title: t.name,
                cover: t.cover,
                subtitle: tr(`${sourceName}官方榜单`, `${sourceName} Top Charts`),
                // 网易云榜单 ID 即歌单 ID，可整单收藏
                playlistId: t.id,
                topId: t.id,
                recPage: page,
                recHasMore: r.hasMore,
                netease: merge(prev?.netease, r.songs as NeteaseTrack[]),
              };
            })()
          : source === "qq"
            ? await (async () => {
                const r = await api.qqToplistTracks(t.id, page);
                const prev = append ? rec : undefined;
                return {
                  origin: "top" as const,
                  title: t.name,
                  cover: t.cover,
                  subtitle: tr(`${sourceName}官方榜单`, `${sourceName} Top Charts`),
                  topId: t.id,
                  recPage: page,
                  recHasMore: r.hasMore,
                  qq: merge(prev?.qq, r.songs as QqSong[]),
                };
              })()
            : await (async () => {
                const r = await api.kugouToplistTracks(t.id, page);
                const prev = append ? rec : undefined;
                return {
                  origin: "top" as const,
                  title: t.name,
                  cover: t.cover,
                  subtitle: tr(`${sourceName}官方榜单`, `${sourceName} Top Charts`),
                  topId: t.id,
                  recPage: page,
                  recHasMore: r.hasMore,
                  kugou: merge(prev?.kugou, r.songs),
                };
              })();
      cacheRecSongs(next);
      setRec(next);
      // 本页新增行 → 队列项（自动续页时追加进播放队列；prevLen 与上面
      // merge 用的同一个 rec 快照，slice 结果恰为本次接口返回的新增）
      const prevLen =
        source === "netease"
          ? (append ? rec?.netease?.length ?? 0 : 0)
          : source === "qq"
            ? (append ? rec?.qq?.length ?? 0 : 0)
            : (append ? rec?.kugou?.length ?? 0 : 0);
      const merged =
        source === "netease" ? next.netease : source === "qq" ? next.qq : next.kugou;
      return (merged ?? []).slice(prevLen).map((t) =>
        source === "netease"
          ? ({ kind: "netease", id: t.id } as QueueItem)
          : ({ kind: source, id: t.id } as QueueItem)
      );
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setRecLoading(false);
    }
    return [];
  };

  // 每日推荐 / 私人 FM：仅网易云且已登录可用
  const loadNeteaseFeed = async (
    kind: "daily" | "fm",
    loader: () => Promise<{ songs: NeteaseTrack[] }>
  ) => {
    if (recLoading) return;
    if (!neteaseLoggedIn) {
      toast(
        tr(
          "请先扫码登录网易云账号",
          "Please sign in to NetEase Cloud Music via QR code first"
        ),
        "error"
      );
      return;
    }
    setRecLoading(true);
    const gen = ++recGenRef.current;
    try {
      const r = await loader();
      if (gen !== recGenRef.current) return;
      const next: OnlineRecState =
        kind === "daily"
          ? {
              origin: "daily",
              title: tr("每日推荐", "Daily Mix"),
              cover: "",
              subtitle: tr("根据你的听歌口味生成", "Curated from your listening taste"),
              netease: r.songs,
            }
          : {
              origin: "fm",
              title: tr("私人 FM", "Personal FM"),
              cover: "",
              subtitle: tr("换个批次继续听", "Refresh for another batch"),
              netease: r.songs,
            };
      cacheRecSongs(next);
      setRec(next);
    } catch (e) {
      if (gen === recGenRef.current) toast(String(e), "error");
    } finally {
      if (gen === recGenRef.current) setRecLoading(false);
    }
  };

  // 把当前推荐歌单整单收藏为本地播放列表（复用导入合并逻辑，去重不乱序）
  const saveRecPlaylist = async () => {
    if (!rec?.playlistId || recLoading) return;
    try {
      if (source === "netease") await importNeteasePlaylist(rec.playlistId as number, rec.title);
      else if (source === "qq") await importQqPlaylist(rec.playlistId as number, rec.title);
      else await importKugouPlaylist(String(rec.playlistId), rec.title);
    } catch (e) {
      toast(String(e), "error");
    }
  };

  // 打开搜索出的歌单或分享链接识别到的歌单详情（支持跨源打开链接）
  const openPlaylistDetail = async (
    targetSource: "netease" | "qq" | "kugou",
    pid: number | string,
    preview?: { title?: string; cover?: string; subtitle?: string },
    skipNavPush = false
  ) => {
    if (targetSource !== source) {
      setResolvingLink(true);
      try {
        if (targetSource === "netease") {
          const numPid = Number(pid);
          const r = await api.neteasePlaylistDetail(numPid);
          useStore.setState((s) => ({
            neteaseCache: capOnlineCache(
              "netease",
              { ...s.neteaseCache, ...Object.fromEntries(r.songs.map((t) => [t.id, t])) },
              s.neteaseCache,
              pinnedIdsOf("netease", s)
            ),
          }));
          useStore.getState().setOnlineRec("netease", {
            origin: "playlist",
            title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
            cover: r.cover || preview?.cover || "",
            subtitle: r.creator || preview?.subtitle || "",
            playlistId: r.id,
            netease: r.songs,
          });
        } else if (targetSource === "qq") {
          const numPid = Number(pid);
          const r = await api.qqPlaylistDetail(numPid);
          useStore.setState((s) => ({
            qqCache: capOnlineCache(
              "qq",
              { ...s.qqCache, ...Object.fromEntries(r.songs.map((t) => [t.id, t])) },
              s.qqCache,
              pinnedIdsOf("qq", s)
            ),
          }));
          useStore.getState().setOnlineRec("qq", {
            origin: "playlist",
            title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
            cover: r.cover || preview?.cover || "",
            subtitle: r.creator || preview?.subtitle || "",
            playlistId: r.id,
            qq: r.songs,
          });
        } else {
          const r = await api.kugouPlaylistTracks(String(pid));
          useStore.setState((s) => ({
            kugouCache: capOnlineCache(
              "kugou",
              { ...s.kugouCache, ...Object.fromEntries(r.songs.map((t) => [t.id, t])) },
              s.kugouCache,
              pinnedIdsOf("kugou", s)
            ),
          }));
          useStore.getState().setOnlineRec("kugou", {
            origin: "playlist",
            title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
            cover: r.cover || preview?.cover || "",
            subtitle: r.creator || preview?.subtitle || "",
            playlistId: r.id || String(pid),
            kugou: r.songs,
          });
        }
        setOnlineSearchType(targetSource, "playlist");
        useStore.getState().setView(targetSource);
      } catch (e) {
        toast(String(e), "error");
      } finally {
        setResolvingLink(false);
      }
      return;
    }

    const gen = ++recGenRef.current;
    if (!skipNavPush) pushNav();
    setSel(new Set());
    setBatchMode(false);
    setRecLoading(true);
    setRec({
      origin: "playlist",
      title: preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
      cover: preview?.cover || "",
      subtitle: preview?.subtitle || "",
      playlistId: pid,
      ...(targetSource === "netease"
        ? { netease: [] }
        : targetSource === "qq"
          ? { qq: [] }
          : { kugou: [] }),
    });
    try {
      if (targetSource === "netease") {
        const r = await api.neteasePlaylistDetail(Number(pid));
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "playlist",
          title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
          cover: r.cover || preview?.cover || "",
          subtitle: r.creator || preview?.subtitle || "",
          playlistId: r.id,
          netease: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      } else if (targetSource === "qq") {
        const r = await api.qqPlaylistDetail(Number(pid));
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "playlist",
          title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
          cover: r.cover || preview?.cover || "",
          subtitle: r.creator || preview?.subtitle || "",
          playlistId: r.id,
          qq: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      } else {
        const r = await api.kugouPlaylistTracks(String(pid));
        if (gen !== recGenRef.current) return;
        const next: OnlineRecState = {
          origin: "playlist",
          title: r.name || preview?.title || tr(`歌单 #${pid}`, `Playlist #${pid}`),
          cover: r.cover || preview?.cover || "",
          subtitle: r.creator || preview?.subtitle || "",
          playlistId: r.id || String(pid),
          kugou: r.songs,
        };
        cacheRecSongs(next);
        setRec(next);
      }
    } catch (e) {
      if (gen === recGenRef.current) {
        toast(String(e), "error");
        setRec(null);
      }
    } finally {
      if (gen === recGenRef.current) setRecLoading(false);
    }
  };

  const handleImportPlaylistCard = async (
    e: React.MouseEvent,
    pid: number | string,
    name: string
  ) => {
    e.stopPropagation();
    if (importingPlId != null) return;
    setImportingPlId(pid);
    try {
      if (source === "netease") await importNeteasePlaylist(Number(pid), name);
      else if (source === "qq") await importQqPlaylist(Number(pid), name);
      else await importKugouPlaylist(String(pid), name);
    } catch (err) {
      toast(String(err), "error");
    } finally {
      setImportingPlId(null);
    }
  };

  const playlistCards = useMemo(() => {
    if (source === "netease") {
      return neteasePlaylists.map((p) => ({
        id: p.id as number | string,
        name: p.name,
        cover: p.cover,
        trackCount: p.trackCount,
        playCount: p.playCount,
        creator: p.creator,
      }));
    }
    if (source === "qq") {
      return qqPlaylists.map((p) => ({
        id: p.id as number | string,
        name: p.name,
        cover: p.cover,
        trackCount: p.songCount,
        playCount: p.listenNum,
        creator: p.creator,
      }));
    }
    return kugouPlaylists.map((p) => ({
      id: p.id as number | string,
      name: p.name,
      cover: p.cover,
      trackCount: p.songCount,
      playCount: p.playCount,
      creator: p.creator,
    }));
  }, [source, neteasePlaylists, qqPlaylists, kugouPlaylists]);

  const rows: OnlineRow[] = useMemo(() => {
    // 推荐态优先：随机歌单/榜单与搜索结果同构，行渲染与操作全部复用
    if (rec?.netease) {
      return rec.netease.map((t) => ({
        kind: "netease" as const,
        id: t.id,
        name: t.name,
        artist: t.ar.map((a) => a.name).join(" / "),
        album: t.al?.name ?? "",
        cover: t.al?.picUrl ?? "",
        durationMs: t.dt,
        vip: t.fee === 1 || t.fee === 4,
        mediaMid: "",
      }));
    }
    if (rec?.qq) {
      return rec.qq.map((t) => ({
        kind: "qq" as const,
        id: t.id,
        name: t.name,
        artist: t.singer,
        album: t.album,
        cover: qqCover(t.albumMid),
        durationMs: t.durationMs,
        vip: t.vip,
        mediaMid: t.mediaMid,
      }));
    }
    if (rec?.kugou) {
      return rec.kugou.map((t) => ({
        kind: "kugou" as const,
        id: t.id,
        name: t.name,
        artist: t.singer,
        album: t.album,
        cover: t.cover,
        durationMs: t.durationMs,
        vip: t.vip,
        mediaMid: String(t.albumAudioId ?? ""),
      }));
    }
    if (source === "netease") {
      return neteaseResults.map((t: NeteaseTrack) => ({
        kind: "netease" as const,
        id: t.id,
        name: t.name,
        artist: t.ar.map((a) => a.name).join(" / "),
        album: t.al?.name ?? "",
        cover: t.al?.picUrl ?? "",
        durationMs: t.dt,
        vip: t.fee === 1 || t.fee === 4,
        mediaMid: "",
      }));
    }
    if (source === "kugou") {
      return kugouResults.map((t) => ({
        kind: "kugou" as const,
        id: t.id,
        name: t.name,
        artist: t.singer,
        album: t.album,
        cover: t.cover,
        durationMs: t.durationMs,
        vip: t.vip,
        // mediaMid 通道复用：存专辑音频 ID，收藏/下载/恢复播放都要用
        mediaMid: String(t.albumAudioId ?? ""),
      }));
    }
    return qqResults.map((t: QqSong) => ({
      kind: "qq" as const,
      id: t.id,
      name: t.name,
      artist: t.singer,
      album: t.album,
      cover: qqCover(t.albumMid),
      durationMs: t.durationMs,
      vip: t.vip,
      mediaMid: t.mediaMid,
    }));
  }, [rec, source, neteaseResults, qqResults, kugouResults]);

  // 记录搜索历史（去重置顶，最多 12 条，localStorage 跨会话）
  const rememberSearch = (text: string) => {
    const kwTrim = text.trim();
    if (!kwTrim) return;
    setSearchHistory((prev) => {
      const next = [kwTrim, ...prev.filter((x) => x !== kwTrim)].slice(0, 12);
      try {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        /* 隐私模式等场景写不进就算了 */
      }
      return next;
    });
  };

  // 发起搜索前快照当前视图（推荐内容 + 各源搜索结果），供返回按钮恢复
  const snapshotNav = (): OnlineNavSnapshot => ({
    rec,
    kw,
    searchType: activeSearchType,
    neteaseResults,
    neteaseTotal,
    neteaseSearched,
    neteasePlaylists,
    neteasePlaylistTotal,
    neteasePlaylistSearched,
    qqResults,
    qqSearched,
    qqPage,
    qqPlaylists,
    qqPlaylistSearched,
    qqPlaylistPage,
    qqPlaylistHasMore,
    kugouResults,
    kugouSearched,
    kugouPage,
    kugouPlaylists,
    kugouPlaylistSearched,
    kugouPlaylistPage,
    kugouPlaylistHasMore,
  });
  const pushNav = () => useStore.getState().pushOnlineNav(source, snapshotNav());

  const goBack = () => {
    const prev = useStore.getState().popOnlineNav(source);
    if (!prev) return;
    recGenRef.current += 1;
    setRecLoading(false);
    setRec(prev.rec);
    setKw(prev.kw);
    if (prev.searchType) {
      setSearchType(prev.searchType);
    }
    setSel(new Set());
    // 仅恢复当前 source 的搜索结果，避免覆盖其他音源 Tab 的较新状态
    if (source === "netease") {
      useStore.setState({
        neteaseResults: prev.neteaseResults,
        neteaseTotal: prev.neteaseTotal,
        neteaseSearched: prev.neteaseSearched,
        ...(prev.neteasePlaylists !== undefined
          ? {
              neteasePlaylists: prev.neteasePlaylists,
              neteasePlaylistTotal: prev.neteasePlaylistTotal ?? 0,
              neteasePlaylistSearched: prev.neteasePlaylistSearched ?? false,
            }
          : {}),
      });
    } else if (source === "qq") {
      useStore.setState({
        qqResults: prev.qqResults,
        qqSearched: prev.qqSearched,
        qqPage: prev.qqPage,
        ...(prev.qqPlaylists !== undefined
          ? {
              qqPlaylists: prev.qqPlaylists,
              qqPlaylistSearched: prev.qqPlaylistSearched ?? false,
              qqPlaylistPage: prev.qqPlaylistPage ?? 1,
              qqPlaylistHasMore: prev.qqPlaylistHasMore ?? false,
            }
          : {}),
      });
    } else {
      useStore.setState({
        kugouResults: prev.kugouResults,
        kugouSearched: prev.kugouSearched,
        kugouPage: prev.kugouPage,
        ...(prev.kugouPlaylists !== undefined
          ? {
              kugouPlaylists: prev.kugouPlaylists,
              kugouPlaylistSearched: prev.kugouPlaylistSearched ?? false,
              kugouPlaylistPage: prev.kugouPlaylistPage ?? 1,
              kugouPlaylistHasMore: prev.kugouPlaylistHasMore ?? false,
            }
          : {}),
      });
    }
  };

  const runSearchByType = (q: string, targetType: OnlineSearchType) => {
    if (targetType === "playlist") {
      if (source === "netease") neteaseSearchPlaylists(q);
      else if (source === "qq") qqSearchPlaylists(q);
      else kugouSearchPlaylists(q);
      return;
    }
    if (source === "netease") neteaseSearch(q);
    else if (source === "qq") qqSearch(q);
    else kugouSearch(q);
  };

  const switchSearchType = (nextType: OnlineSearchType) => {
    if (nextType === activeSearchType) {
      if (rec) {
        setRec(null);
        setSel(new Set());
      }
      return;
    }
    recGenRef.current += 1;
    setRecLoading(false);
    setRec(null);
    setSel(new Set());
    setBatchMode(false);
    setSearchType(nextType);
    const q = kw.trim();
    if (!q || looksLikePlaylistLink(q)) return;
    if (nextType === "playlist") {
      const already =
        source === "netease"
          ? neteasePlaylistSearched
          : source === "qq"
            ? qqPlaylistSearched
            : kugouPlaylistSearched;
      if (!already) runSearchByType(q, "playlist");
    } else {
      const already =
        source === "netease"
          ? neteaseSearched
          : source === "qq"
            ? qqSearched
            : kugouSearched;
      if (!already) runSearchByType(q, "track");
    }
  };

  const submit = async (query?: string) => {
    const q = (typeof query === "string" ? query : kw).trim();
    if (!q) return;

    if (looksLikePlaylistLink(q)) {
      setResolvingLink(true);
      try {
        const resolved = await api.resolveOnlinePlaylistLink(q);
        if (resolved) {
          rememberSearch(q);
          useStore.getState().setLastKw(source, q);
          setResolvingLink(false);
          await openPlaylistDetail(resolved.source, resolved.id);
          return;
        }
        toast(
          tr(
            "未从链接中识别到网易云或 QQ 歌单 ID",
            "Could not extract a NetEase or QQ playlist ID from this link"
          ),
          "error"
        );
        return;
      } catch (e) {
        toast(String(e), "error");
        return;
      } finally {
        setResolvingLink(false);
      }
    }

    recGenRef.current += 1;
    setRecLoading(false);
    pushNav();
    setRec(null);
    setSel(new Set());
    setBatchMode(false);
    rememberSearch(q);
    useStore.getState().setLastKw(source, q);
    runSearchByType(q, activeSearchType);
  };

  // 搜索结果随“加载更多”无上限增长：窗口化渲染（行高 60px 恒定）
  const ROW_H = 60;
  const win = useVirtualWindow(rows.length, ROW_H);

  // 队列自动续页：把当前列表（搜索结果 / 榜单）的"加载下一页"注册给队列。
  // 播到队列最后一条时 store 触发本回调，加载的新行追加进队列——最后一首
  // 自然播完后无缝继续。tail 校验防止队列被替换后过期回调误续页。
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const recRef = useRef(rec);
  recRef.current = rec;
  const loadToplistRef = useRef(loadToplist);
  loadToplistRef.current = loadToplist;
  const registerQueueExtender = () => {
    const tail = rowsRef.current[rowsRef.current.length - 1];
    if (!tail) return;
    let expectedTail = String(tail.id);
    const tailKind = tail.kind;
    const kwAtPlay = useStore.getState().lastKw[source] || kw;
    const srcAtPlay = source;
    useStore.getState().setQueueExtender(async () => {
      const st = useStore.getState();
      const last = st.queue[st.queue.length - 1];
      if (!last || last.kind !== tailKind || String(last.id) !== expectedTail) {
        return null; // 队列尾部已变（换队列/手动增删）：本上下文过期
      }
      const rec = recRef.current;
      if (rec) {
        // 歌单/榜单模式：榜单有分页（加载更多），歌单/每日推荐整单加载无续页
        if (rec.origin !== "top" || !rec.recHasMore || rec.topId == null) return null;
        const fresh = await loadToplistRef.current(
          { id: rec.topId, name: rec.title, cover: rec.cover },
          (rec.recPage ?? 1) + 1,
        );
        if (!fresh.length) return null;
        expectedTail = String(fresh[fresh.length - 1].id);
        return fresh;
      }
      // 搜索结果模式：hasMore 判定与"加载更多"按钮一致
      if (srcAtPlay === "netease") {
        if (st.neteaseResults.length >= st.neteaseTotal) return null;
        const before = st.neteaseResults.length;
        await neteaseSearch(kwAtPlay, true);
        const fresh = useStore.getState().neteaseResults.slice(before);
        if (!fresh.length) return null;
        expectedTail = String(fresh[fresh.length - 1].id);
        return fresh.map((t) => ({ kind: "netease", id: t.id }) as QueueItem);
      }
      if (srcAtPlay === "qq") {
        if (!st.qqHasMore) return null;
        const before = st.qqResults.length;
        await qqSearch(kwAtPlay, true);
        const fresh = useStore.getState().qqResults.slice(before);
        if (!fresh.length) return null;
        expectedTail = String(fresh[fresh.length - 1].id);
        return fresh.map((t) => ({ kind: "qq", id: t.id }) as QueueItem);
      }
      if (!st.kugouHasMore) return null;
      const before = st.kugouResults.length;
      await kugouSearch(kwAtPlay, true);
      const fresh = useStore.getState().kugouResults.slice(before);
      if (!fresh.length) return null;
      expectedTail = String(fresh[fresh.length - 1].id);
      return fresh.map((t) => ({ kind: "kugou", id: t.id }) as QueueItem);
    });
  };

  // 当前播放行的下标（网易比 nid、酷狗比 kgid、QQ 比 qid）——
  // 搜索结果与歌单/榜单共用（药丸两种模式都要工作）
  const currentIdx = useMemo(
    () =>
      rows.findIndex(
        (t) =>
          current?.kind === t.kind &&
          (t.kind === "netease"
            ? current.nid === t.id
            : t.kind === "kugou"
              ? current.kgid === t.id
              : current.qid === t.id)
      ),
    [rows, current]
  );

  // 打开歌单/榜单（列表身份变化）时定位到当前播放行；不在列表则回到顶部。
  // rows 由 rec 同步派生（setRec 在数据就绪后调用），此时 rows 已是新列表。
  // 注意按"列表身份"判重而不是 rec 对象引用：榜单"加载更多"会重建 rec
  // （merge 出新数组后 setRec），若按引用触发会把每次翻页都变成一次
  // 重新定位——列表跳回顶部/正在播放行，滚动位置丢失
  const recKeyRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = win.containerRef.current;
    if (!el || !rec) {
      recKeyRef.current = null;
      return;
    }
    const key = `${rec.origin}|${rec.topId ?? rec.playlistId ?? rec.title}`;
    if (key === recKeyRef.current) return;
    recKeyRef.current = key;
    if (currentIdx >= 0) win.scrollToIndex(currentIdx);
    else el.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec]);

  // 当前播放行滚出可视区时浮出「回到当前歌曲」药丸
  const pill = useLocatePill({
    containerRef: win.containerRef,
    rowHeight: ROW_H,
    currentIndex: currentIdx,
  });

  const playRow = (i: number) => {
    if (rec) {
      // 推荐态：队列 = 当前推荐列表（曲目信息已在加载时写入缓存）
      if (rec.netease) playNetease(rec.netease, i);
      else if (rec.qq) playQq(rec.qq, i);
      else if (rec.kugou) playKugou(rec.kugou, i);
      registerQueueExtender();
      return;
    }
    if (source === "netease") playNetease(neteaseResults, i);
    else if (source === "kugou") playKugou(kugouResults, i);
    else playQq(qqResults, i);
    // 必须在 playNetease/playQq/playKugou 替换队列（其会清空 queueExtender）之后注册
    registerQueueExtender();
  };

  const menuAction = (row: OnlineRow, action: "play" | "next" | "queue") => {
    if (action === "play") {
      const idx = Math.max(
        0,
        rows.findIndex((t) => t.kind === row.kind && t.id === row.id)
      );
      playRow(idx);
      return;
    }
    const q =
      row.kind === "netease"
        ? { kind: "netease" as const, id: row.id as number }
        : { kind: row.kind as "qq" | "kugou", id: row.id as string };
    if (action === "next") playNext(q);
    else addToQueue(q);
  };

  // ---------- 批量操作（多选行 → 加入歌单 / 队列 / 下载） ----------
  const selKeyOf = (row: OnlineRow) => `${row.kind}-${row.id}`;
  const toggleSel = (row: OnlineRow) =>
    setSel((prev) => {
      const next = new Set(prev);
      const k = selKeyOf(row);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const selectedRows = rows.filter((r) => sel.has(selKeyOf(r)));

  // 批量模式下 Ctrl+A 全选 / Ctrl+D 清空选择
  useEffect(() => {
    if (!batchMode) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.tagName === "INPUT" || el?.tagName === "TEXTAREA" || el?.isContentEditable)
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        setBatchMode(false);
        setSel(new Set());
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
        e.preventDefault();
        setSel(new Set(rows.map(selKeyOf)));
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyD") {
        e.preventDefault();
        setSel(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [batchMode, rows]);

  const batchQueue = () => {
    const items: QueueItem[] = selectedRows.map((row) =>
      row.kind === "netease"
        ? { kind: "netease" as const, id: row.id as number }
        : { kind: row.kind as "qq" | "kugou", id: row.id as string }
    );
    addManyToQueue(items);
    setSel(new Set());
    setBatchMode(false);
  };

  const batchDownload = async () => {
    const list = [...selectedRows];
    setSel(new Set());
    setBatchMode(false);
    for (const row of list) {
      try {
        await downloadOnline({
          kind: row.kind,
          id: row.id,
          name: row.name,
          artist: row.artist,
          album: row.album,
          cover: row.cover,
          durationMs: row.durationMs,
          mediaMid: row.mediaMid,
        });
      } catch (e) {
        toast(tr(`下载「${row.name}」失败：${String(e)}`, `Failed to download "${row.name}": ${String(e)}`), "error");
      }
    }
  };

  // 批量加入播放列表：弹出歌单选择（选择后逐条写入，store 内部按在线条目去重）
  const batchAddToPlaylist = () => {
    if (!selectedRows.length) return;
    setPickerRows(selectedRows);
  };

  const hasMore =
    !rec &&
    (playlistMode
      ? source === "netease"
        ? playlistCards.length < neteasePlaylistTotal
        : source === "qq"
          ? qqPlaylistHasMore
          : kugouPlaylistHasMore
      : source === "netease"
        ? rows.length < neteaseTotal
        : source === "kugou"
          ? kugouHasMore
          : qqHasMore);

  const barePlaylistId =
    playlistMode && source !== "kugou"
      ? parseBarePlaylistId(useStore.getState().lastKw[source] || kw)
      : null;
  const kugouCollectionId =
    playlistMode && source === "kugou"
      ? parseKugouCollectionId(useStore.getState().lastKw.kugou || kw)
      : null;
  const visibleCount = playlistMode ? playlistCards.length : rows.length;

  const autoCheckinSwitch = (titleText: string) => (
    <div
      className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)] select-none"
      title={titleText}
    >
      <span
        className="cursor-pointer"
        onClick={() => void kugouSetAutoCheckin(!kugouAutoCheckin)}
      >
        {tr("自动签到", "Auto Check-in")}
      </span>
      {isSkeuo ? (
        <button
          type="button"
          role="switch"
          aria-checked={kugouAutoCheckin}
          aria-label={tr("自动签到", "Auto Check-in")}
          className={`skeuo-switch !scale-75 origin-right ${kugouAutoCheckin ? "active" : ""}`}
          onClick={() => void kugouSetAutoCheckin(!kugouAutoCheckin)}
        >
          <span className="skeuo-switch-thumb" />
        </button>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={kugouAutoCheckin}
          aria-label={tr("自动签到", "Auto Check-in")}
          className={`relative w-8 h-[18px] rounded-full transition-colors cursor-pointer ${
            kugouAutoCheckin ? "bg-[var(--accent)]" : "bg-[var(--shade-strong)]"
          }`}
          onClick={() => void kugouSetAutoCheckin(!kugouAutoCheckin)}
        >
          <span
            className={`absolute top-[2px] w-3.5 h-3.5 rounded-full bg-white shadow transition-all ${
              kugouAutoCheckin ? "left-[16px]" : "left-[2px]"
            }`}
          />
        </button>
      )}
    </div>
  );

  const headerContent = (
    <div className="flex items-end justify-between gap-5">
          <div className="min-w-0 anim-rise shrink-0">
            <div className="flex items-center gap-2.5 mb-2">
              <div className="flex items-center gap-2 text-[11px] text-[var(--ink-3)] tracking-[0.24em]">
                <Cloud size={13} />
                {tr("在线曲库", "Online Music")}
              </div>
              {source === "kugou" && (
                <div
                  className="inline-flex items-center rounded-lg p-0.5 border border-[var(--line)] tracking-normal"
                  style={{ background: "var(--shade)" }}
                  role="tablist"
                  aria-label={tr("酷狗版本", "KuGou edition")}
                >
                  {(
                    [
                      { value: "standard", label: tr("标准版", "Standard") },
                      { value: "lite", label: tr("概念版", "Lite") },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      role="tab"
                      aria-selected={kugouMode === m.value}
                      onClick={() => void kugouSetMode(m.value)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                        kugouMode === m.value
                          ? "bg-[var(--accent)] text-[var(--ink-on-accent,#161310)] shadow-sm"
                          : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <h1 className="text-[30px] font-extrabold leading-none tracking-tight text-[var(--ink)]">
              {tr("搜一下，就能听", "Search & Stream")}
            </h1>
            <div className="flex items-center gap-3 mt-3 text-[12.5px] text-[var(--ink-2)]">
              <span className="tabular-nums">
                {playlistMode
                  ? tr(
                      `${visibleCount} 个歌单`,
                      `${visibleCount} ${visibleCount === 1 ? "playlist" : "playlists"}`
                    )
                  : tr(
                      `${visibleCount} 条结果`,
                      `${visibleCount} ${visibleCount === 1 ? "result" : "results"}`
                    )}
              </span>
              <div
                className="inline-flex items-center rounded-lg p-0.5 border border-[var(--line)]"
                style={{ background: "var(--shade)" }}
                role="tablist"
                aria-label={tr("搜索类型", "Search type")}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSearchType === "track"}
                  onClick={() => switchSearchType("track")}
                  className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-medium transition-colors ${
                    activeSearchType === "track"
                      ? "bg-[var(--accent)] text-[var(--ink-on-accent,#161310)] shadow-sm"
                      : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                  }`}
                >
                  {tr("单曲", "Tracks")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSearchType === "playlist"}
                  onClick={() => switchSearchType("playlist")}
                  className={`px-2.5 py-0.5 rounded-md text-[11.5px] font-medium transition-colors ${
                    activeSearchType === "playlist"
                      ? "bg-[var(--accent)] text-[var(--ink-on-accent,#161310)] shadow-sm"
                      : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                  }`}
                >
                  {tr("歌单", "Playlists")}
                </button>
              </div>
            </div>
          </div>

          {/* 搜索（与标题同行）；有导航历史时显示返回按钮 */}
          <div className="flex items-center gap-2.5 flex-1 max-w-[520px] mb-1">
            {navStack.length > 0 && (
              <button
                className="btn-ghost w-10 h-10 shrink-0"
                onClick={goBack}
                title={tr("返回上一页", "Back")}
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div className="relative flex-1">
              <Search
                size={14}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-3)]"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={kw}
                onChange={(e) => setKw(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                placeholder={
                  source === "netease"
                    ? activeSearchType === "playlist"
                      ? tr(
                          "搜网易云歌单，或粘贴歌单链接 / ID…",
                          "Search NetEase playlists or paste link / ID…"
                        )
                      : tr(
                          "搜索网易云曲库，或粘贴歌单链接…",
                          "Search NetEase tracks or paste playlist link…"
                        )
                    : source === "qq"
                      ? activeSearchType === "playlist"
                        ? tr(
                            "搜 QQ 歌单，或粘贴歌单链接 / ID…",
                            "Search QQ playlists or paste link / ID…"
                          )
                        : tr(
                            "搜索 QQ 音乐曲库，或粘贴歌单链接…",
                            "Search QQ Music tracks or paste playlist link…"
                          )
                      : activeSearchType === "playlist"
                        ? tr(
                            "搜酷狗歌单，或粘贴 collection_ ID…",
                            "Search Kugou playlists or paste collection_ ID…"
                          )
                        : tr("搜索酷狗曲库…", "Search Kugou Music…")
                }
                className={
                  isLiquid
                    ? "w-full h-10 rounded-2xl liquid-input pl-9 pr-3 text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[var(--accent)] transition-all outline-none"
                    : "w-full h-10 rounded-xl bg-[var(--shade)] border border-[var(--line)] pl-9 pr-3 text-[12.5px] text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-[rgba(240,162,74,0.45)] transition-colors"
                }
              />
            </div>
            <button
              className="btn-primary h-10 shrink-0 whitespace-nowrap"
              onClick={() => submit()}
              disabled={searching}
            >
              {searching ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Search size={13} />
              )}
              {tr("搜索", "Search")}
            </button>
            {!playlistMode && (
              <button
                className={`btn-ghost w-10 h-10 shrink-0 ${
                  batchMode ? "text-[var(--accent)]" : ""
                }`}
                onClick={() => {
                  setBatchMode(!batchMode);
                  setSel(new Set());
                }}
                title={
                  batchMode
                    ? tr("退出多选", "Exit Selection")
                    : tr(
                        "批量选择：加入播放列表 / 队列 / 下载",
                        "Batch Select: Add to Playlist / Queue / Download"
                      )
                }
              >
                <ListChecks size={17} />
              </button>
            )}
          </div>

          {/* 登录状态（概念版支持自动/手动每日签到领 VIP）；liquid 主题下预留顶部空间避开右上角窗口控制按钮 */}
          <div className={`shrink-0 flex flex-col items-end gap-2 mb-1 ${isLiquid ? "pt-5" : ""}`}>
            {loggedIn ? (
              <>
                <span
                  className="chip text-[var(--accent-strong)]"
                  style={{ background: "rgba(240,162,74,0.12)" }}
                  title={
                    source === "kugou" && kugouMode === "lite" && kugouLastCheckinMsg
                      ? kugouLastCheckinMsg
                      : tr(`已登录${sourceName}账号`, `Signed in to ${sourceName}`)
                  }
                >
                  <ShieldCheck size={13} />
                  {nickname || tr("已登录", "Signed in")}
                </span>
                <div className="flex items-center gap-2">
                  {source === "kugou" && kugouMode === "lite" && (
                    <>
                      {autoCheckinSwitch(
                        tr(
                          "启动、登录或跨天时自动领取概念版每日 VIP",
                          "Automatically claim KuGou Lite daily VIP on startup or login"
                        )
                      )}
                      <button
                        type="button"
                        disabled={kugouCheckinBusy}
                        className="btn-secondary !py-1.5 !px-2.5 whitespace-nowrap"
                        onClick={() => void kugouCheckin()}
                        title={
                          kugouLastCheckinMsg ||
                          tr("每日签到领取 1 天概念版 VIP", "Claim daily 1-day KuGou Lite VIP")
                        }
                      >
                        {kugouCheckinBusy ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <CalendarCheck size={12} />
                        )}
                        {kugouCheckedInToday
                          ? tr("今日已签", "Checked In")
                          : tr("每日签到", "Check In")}
                      </button>
                    </>
                  )}
                  <button
                    className="btn-secondary !py-1.5 !px-3 whitespace-nowrap"
                    onClick={async () => {
                      setImportList(null);
                      setImportOpen(true);
                      try {
                        const list =
                          source === "netease"
                            ? await api.neteaseUserPlaylists()
                            : source === "qq"
                              ? await api.qqUserPlaylists()
                              : await api.kugouUserPlaylists();
                        setImportList(list);
                      } catch (e) {
                        setImportOpen(false);
                        toast(String(e), "error");
                      }
                    }}
                  >
                    {tr("导入歌单", "Import Playlists")}
                  </button>
                  <button
                    className="btn-secondary !py-1.5 !px-3 whitespace-nowrap"
                    onClick={() =>
                      source === "netease"
                        ? neteaseLogout()
                        : source === "qq"
                          ? qqLogout()
                          : kugouLogout()
                    }
                  >
                    {tr("退出", "Sign Out")}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2.5">
                {source === "kugou" &&
                  kugouMode === "lite" &&
                  autoCheckinSwitch(
                    tr(
                      "登录后自动领取概念版每日 VIP",
                      "Automatically claim KuGou Lite daily VIP after sign-in"
                    )
                  )}
                <button
                  className="btn-secondary !py-1.5 !px-3 whitespace-nowrap"
                  onClick={() => setQrSource(source)}
                >
                  {tr("扫码登录", "QR Sign In")}
                </button>
              </div>
            )}
          </div>
        </div>
  );

  return (
    <>
      <ViewShell
        uiTheme={uiTheme}
        header={headerContent}
        headerClass="px-8 pt-7 pb-4"
        liquidHeaderClass="px-5 pt-4 pb-4 shrink-0"
        bottomPadding={isSkeuo ? "pb-[96px]" : "pb-[86px]"}
      >
          {/* 推荐横幅：随机歌单/榜单接管列表时的来源说明与操作 */}
          {rec && (
            <div className="flex items-center gap-4 px-5 py-4 border-b border-[var(--line)] shrink-0">
              {rec.cover ? (
                <CoverImg
                  src={rec.cover}
                  seed={rec.title}
                  className="w-14 h-14 rounded-xl shadow-[var(--cover-shadow-sm)] shrink-0"
                  iconSize={18}
                />
              ) : (
                <div
                  className="w-14 h-14 rounded-xl shrink-0 flex items-center justify-center"
                  style={{ background: "rgba(243,233,216,0.07)" }}
                >
                  <Shuffle size={18} className="text-[var(--ink-3)]" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-[var(--ink)] truncate">
                  {rec.origin === "daily"
                    ? tr("每日推荐", "Daily Mix")
                    : rec.origin === "fm"
                      ? tr("私人 FM", "Personal FM")
                      : rec.title}
                </div>
                <div className="text-[12px] text-[var(--ink-3)] truncate mt-1">
                  {(() => {
                    const sub =
                      rec.origin === "daily"
                        ? tr("根据你的听歌口味生成", "Curated from your listening taste")
                        : rec.origin === "fm"
                          ? tr("换个批次继续听", "Refresh for another batch")
                          : rec.origin === "top"
                            ? tr(`${sourceName}官方榜单`, `${sourceName} Top Charts`)
                            : rec.subtitle;
                    return sub ? `${sub} · ` : "";
                  })()}
                  {tr(
                    `${rows.length} 首 · 双击播放，配合底部随机播放打乱顺序`,
                    `${rows.length} ${rows.length === 1 ? "track" : "tracks"} · Double-click to play; pair with Shuffle for mixed order`,
                  )}
                </div>
              </div>
              {rec.origin !== "playlist" && (
                <button
                  className="btn-secondary !py-1.5 !px-3 shrink-0 whitespace-nowrap"
                  onClick={() =>
                    rec.origin === "daily"
                      ? loadNeteaseFeed("daily", api.neteaseDailyRecommend)
                      : rec.origin === "fm"
                        ? loadNeteaseFeed("fm", api.neteasePersonalFm)
                        : loadRandom()
                  }
                  disabled={recLoading}
                  title={
                    rec.origin === "daily"
                      ? tr("刷新每日推荐", "Refresh Daily Mix")
                      : rec.origin === "fm"
                        ? tr("换一批 FM 歌曲", "Load another Personal FM batch")
                        : tr("随机换一个推荐歌单", "Pick another random playlist")
                  }
                >
                  {recLoading ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Shuffle size={13} />
                  )}
                  {tr("换一批", "Refresh")}
                </button>
              )}
              {rec.playlistId != null && (
                <button
                  className="btn-secondary !py-1.5 !px-3 shrink-0 whitespace-nowrap"
                  onClick={saveRecPlaylist}
                  title={tr(
                    "收藏这个歌单到本地播放列表（与已有列表合并去重）",
                    "Save this playlist locally (merges duplicates if it exists)",
                  )}
                >
                  <ListPlus size={13} />
                  {tr("收藏歌单", "Save Playlist")}
                </button>
              )}
              <button
                className="btn-ghost w-8 h-8 shrink-0"
                onClick={() => {
                  setRec(null);
                  setSel(new Set());
                }}
                title={tr("退出推荐", "Close recommendations")}
              >
                <X size={15} />
              </button>
            </div>
          )}
          {/* 批量操作栏：多选模式下显示（选择数为 0 时只提示） */}
          {batchMode && (
            <div className="flex items-center gap-2 px-5 py-2.5 border-b border-[var(--line)] shrink-0 flex-wrap">
              <span className="text-[12.5px] text-[var(--ink-2)] mr-1">
                {tr(`已选 ${sel.size} 首`, `${sel.size} selected`)}
              </span>
              <button
                className="btn-secondary !py-1.5 !px-3"
                disabled={!rows.length}
                onClick={() => setSel(new Set(rows.map(selKeyOf)))}
                title={tr("全选当前列表（Ctrl+A）", "Select all in current list (Ctrl+A)")}
              >
                <ListChecks size={13} />
                {tr("全选", "Select All")}
              </button>
              <button
                className="btn-secondary !py-1.5 !px-3"
                disabled={!sel.size}
                onClick={batchAddToPlaylist}
              >
                <ListPlus size={13} />
                {tr("加入播放列表", "Add to Playlist")}
              </button>
              <button
                className="btn-secondary !py-1.5 !px-3"
                disabled={!sel.size}
                onClick={batchQueue}
              >
                <Play size={13} />
                {tr("加入队列", "Add to Queue")}
              </button>
              <button
                className="btn-secondary !py-1.5 !px-3"
                disabled={!sel.size}
                onClick={batchDownload}
              >
                <Download size={13} />
                {tr("下载到本地", "Download to Library")}
              </button>
              <button
                className="btn-ghost !py-1.5 !px-3 text-[12.5px]"
                onClick={() => setSel(new Set())}
                disabled={!sel.size}
              >
                {tr("清除选择", "Clear")}
              </button>
              <span className="text-[11px] text-[var(--ink-3)] ml-auto">
                {tr(
                  "点击行勾选 / 取消，再点右上角图标退出",
                  "Click rows to select/deselect, click top-right icon to exit",
                )}
              </span>
            </div>
          )}
          {!playlistMode && rows.length > 0 && (
            <div
              className={
                isLiquid
                  ? "grid grid-cols-[56px_minmax(200px,460px)_minmax(180px,300px)_92px_136px] items-center gap-4 h-11 px-5 border-b border-[var(--line)] bg-[var(--liquid-glass-bg-subtle)] text-[10.5px] text-[var(--ink-3)] tracking-[0.18em] font-medium"
                  : "grid grid-cols-[56px_minmax(200px,460px)_minmax(180px,300px)_92px_136px] items-center gap-4 h-10 px-5 border-b border-[var(--line)] text-[10.5px] text-[var(--ink-3)] tracking-[0.18em]"
              }
            >
              <span className="text-center">{tr("序号", "#")}</span>
              <span>{tr("歌曲", "TITLE")}</span>
              <span>{tr("专辑", "ALBUM")}</span>
              <span className="text-right">{tr("时长", "DURATION")}</span>
              <span className="text-right">{tr("操作", "ACTIONS")}</span>
            </div>
          )}
          <div
            ref={win.containerRef}
            onScroll={win.onScroll}
            className="flex-1 min-h-0 overflow-y-auto px-2.5 pt-2.5 pb-[90px]"
          >
            {searching &&
              (resolvingLink ||
                (playlistMode ? playlistCards.length === 0 : rows.length === 0)) && (
              <div className="flex items-center justify-center gap-2.5 text-[var(--ink-3)] text-[13px] pt-16">
                <Loader2 size={15} className="animate-spin" />
                {resolvingLink
                  ? tr("正在解析歌单链接…", "Resolving playlist link…")
                  : tr("正在搜索…", "Searching…")}
              </div>
            )}
            {!searching && searched && (playlistMode ? playlistCards.length === 0 : rows.length === 0) && !barePlaylistId && !kugouCollectionId && (
              <div className="text-center text-[var(--ink-3)] text-[13px] pt-16">
                {playlistMode
                  ? tr("没有找到相关歌单", "No matching playlists found")
                  : tr("没有找到相关歌曲", "No matching tracks found")}
              </div>
            )}
            {!searched && !searching && !rec && !barePlaylistId && !kugouCollectionId && (
              <div className="flex flex-col items-center justify-center gap-4 pt-16 anim-fade">
                <div className="relative">
                  <div
                    className="absolute -inset-8 rounded-full"
                    style={{
                      background:
                        "radial-gradient(circle, var(--accent) 0%, transparent 65%)",
                      opacity: 0.14,
                    }}
                  />
                  <div
                    className="relative w-[76px] h-[76px] rounded-3xl flex items-center justify-center"
                    style={{
                      background:
                        "linear-gradient(135deg, rgba(243,233,216,0.1), rgba(243,233,216,0.03))",
                      border: "1px solid rgba(243,233,216,0.12)",
                    }}
                  >
                    <Cloud size={30} className="text-[var(--ink-2)]" />
                  </div>
                </div>
                <div className="text-[13.5px] text-[var(--ink-2)]">
                  {playlistMode
                    ? tr(
                        "输入关键词搜歌单，或直接粘贴歌单链接 / ID 打开",
                        "Search playlists by keyword, or paste a playlist link / ID"
                      )
                    : tr("搜索在线曲库，双击即可播放", "Search online tracks and double-click to play")}
                </div>
                <div className="text-[11.5px] text-[var(--ink-3)] max-w-[440px] text-center leading-relaxed">
                  {tr(
                    `${sourceName}免费曲目可直接播放；扫码登录自己的账号后按账号权益播放（含会员曲目）。请支持正版。`,
                    `Free tracks on ${sourceName} play right away. Sign in with your own account via QR code to stream VIP tracks according to your subscription. Please support licensed music.`,
                  )}
                </div>
                {recommendable && (
                  <>
                    <div className="flex items-center gap-2 mt-1">
                      <button
                        className="btn-primary h-9 !px-5"
                        onClick={loadRandom}
                        disabled={recLoading}
                      >
                        {recLoading ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Shuffle size={13} />
                        )}
                        {tr("随便听听", "Discover")}
                      </button>
                      {source === "netease" && neteaseLoggedIn && (
                        <>
                          <button
                            className="btn-secondary h-9 !px-4"
                            onClick={() =>
                              loadNeteaseFeed("daily", api.neteaseDailyRecommend)
                            }
                            disabled={recLoading}
                            title={tr(
                              "根据你的听歌口味每天更新（需登录）",
                              "Updated daily based on your listening taste (sign-in required)",
                            )}
                          >
                            {tr("每日推荐", "Daily Mix")}
                          </button>
                          <button
                            className="btn-secondary h-9 !px-4"
                            onClick={() =>
                              loadNeteaseFeed("fm", api.neteasePersonalFm)
                            }
                            disabled={recLoading}
                            title={tr(
                              "私人 FM，按批次换歌（需登录）",
                              "Personal FM radio in batches (sign-in required)",
                            )}
                          >
                            {tr("私人 FM", "Personal FM")}
                          </button>
                        </>
                      )}
                    </div>
                    {toplists.length > 0 && (
                      <div className="flex flex-wrap justify-center gap-1.5 max-w-[620px]">
                        {toplists.map((t) => (
                          <button
                            key={t.id}
                            className="chip text-[var(--ink-2)] hover:text-[var(--accent-strong)] transition-colors"
                            style={{ background: "var(--shade)" }}
                            disabled={recLoading}
                            onClick={() => loadToplist(t)}
                            title={tr(`查看${sourceName}${t.name}`, `View ${sourceName} ${t.name}`)}
                          >
                            {t.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {searchHistory.length > 0 && (
                  <div className="flex flex-wrap justify-center items-center gap-1.5 max-w-[620px] mt-1">
                    <span className="flex items-center gap-1 text-[11px] text-[var(--ink-3)]">
                      <History size={12} />
                      {tr("最近搜索", "Recent")}
                    </span>
                    {searchHistory.slice(0, 8).map((h) => (
                      <button
                        key={h}
                        className="chip text-[var(--ink-3)] hover:text-[var(--ink)] transition-colors max-w-[140px]"
                        style={{ background: "var(--shade)" }}
                        onClick={() => {
                          setKw(h);
                          submit(h);
                        }}
                        title={tr(`搜索「${h}」`, `Search "${h}"`)}
                      >
                        <span className="truncate">{h}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {rec && rows.length === 0 && recLoading && (
              <div className="flex items-center justify-center gap-2.5 text-[var(--ink-3)] text-[13px] pt-16">
                <Loader2 size={15} className="animate-spin" />
                {rec.origin === "playlist"
                  ? tr("正在加载歌单曲目…", "Loading playlist tracks…")
                  : tr("正在挑选推荐内容…", "Picking recommendations…")}
              </div>
            )}
            {rec && rows.length === 0 && !recLoading && (
              <div className="text-center text-[var(--ink-3)] text-[13px] pt-16">
                {tr("该歌单暂无可用曲目", "No tracks in this playlist")}
              </div>
            )}

            {playlistMode ? (
              <div className="px-2.5 pb-2 space-y-3">
                {((barePlaylistId && (source === "netease" || source === "qq")) ||
                  (kugouCollectionId && source === "kugou")) && (
                  <button
                    type="button"
                    onClick={() =>
                      source === "kugou" && kugouCollectionId
                        ? openPlaylistDetail("kugou", kugouCollectionId)
                        : barePlaylistId && (source === "netease" || source === "qq")
                          ? openPlaylistDetail(source, barePlaylistId)
                          : undefined
                    }
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--line)] hover:border-[var(--accent)] transition-colors text-left"
                    style={{ background: "var(--shade)" }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-[var(--accent-strong)]"
                        style={{ background: "rgba(240,162,74,0.14)" }}
                      >
                        <Link2 size={16} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[var(--ink)] truncate">
                          {tr(
                            `直达${sourceName}歌单 #${kugouCollectionId ?? barePlaylistId}`,
                            `Open ${sourceName} Playlist #${kugouCollectionId ?? barePlaylistId}`
                          )}
                        </div>
                        <div className="text-[11.5px] text-[var(--ink-3)] truncate">
                          {tr(
                            "识别到歌单 ID，点击直接拉取并打开该歌单",
                            "Playlist ID detected — click to open directly"
                          )}
                        </div>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-strong)] shrink-0">
                      {tr("立即打开", "Open")}
                      <ArrowUpRight size={14} />
                    </span>
                  </button>
                )}

                {playlistCards.length > 0 && (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3">
                    {playlistCards.map((pl) => (
                      <div
                        key={pl.id}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          openPlaylistDetail(source, pl.id, {
                            title: pl.name,
                            cover: pl.cover,
                            subtitle: pl.creator,
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openPlaylistDetail(source, pl.id, {
                              title: pl.name,
                              cover: pl.cover,
                              subtitle: pl.creator,
                            });
                          }
                        }}
                        className="group flex items-center gap-3 p-3 rounded-xl border border-[var(--line)] hover:border-[var(--accent)]/60 transition-all cursor-pointer text-left"
                        style={{ background: "var(--shade)" }}
                      >
                        <CoverImg
                          src={pl.cover}
                          seed={pl.name}
                          className="w-16 h-16 rounded-lg shadow-[var(--cover-shadow-sm)] shrink-0"
                          iconSize={20}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-semibold text-[var(--ink)] line-clamp-2 leading-snug group-hover:text-[var(--accent-strong)] transition-colors">
                            {pl.name}
                          </div>
                          {pl.creator && (
                            <div className="text-[11.5px] text-[var(--ink-3)] truncate mt-1">
                              {pl.creator}
                            </div>
                          )}
                          <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--ink-3)] tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <ListMusic size={11} />
                              {pl.trackCount}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Headphones size={11} />
                              {formatPlayCount(pl.playCount)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleImportPlaylistCard(e, pl.id, pl.name)}
                          disabled={importingPlId === pl.id}
                          className="btn-ghost w-8 h-8 shrink-0 opacity-75 group-hover:opacity-100"
                          title={tr("收藏歌单到本地", "Save playlist locally")}
                        >
                          {importingPlId === pl.id ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <ListPlus size={15} />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div style={{ height: win.start * ROW_H }} aria-hidden />
                {rows.slice(win.start, win.end).map((t, k) => {
                  const i = win.start + k;
                  const checked = sel.has(`${t.kind}-${t.id}`);
                  return (
                    <TrackRowItem
                      key={`${t.kind}-${t.id}`}
                      row={t}
                      index={i}
                      batchMode={batchMode}
                      checked={checked}
                      onToggleSel={() => toggleSel(t)}
                      onPlay={() => playRow(i)}
                      onNext={() => menuAction(t, "next")}
                      onLike={() =>
                        toggleLikeOnline({
                          kind: t.kind,
                          id: t.id,
                          name: t.name,
                          artist: t.artist,
                          album: t.album,
                          cover: t.cover,
                          durationMs: t.durationMs,
                          mediaMid: t.mediaMid,
                          vip: t.vip,
                        })
                      }
                      onMore={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setMenu({ x: r.right - 215, y: r.bottom + 4, row: t });
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setMenu({ x: e.clientX, y: e.clientY, row: t });
                      }}
                      onOpenDetail={openDetailPage}
                    />
                  );
                })}
                <div style={{ height: Math.max(0, rows.length - win.end) * ROW_H }} aria-hidden />
              </>
            )}
            {rec?.origin === "top" && rec.recHasMore && (
              <div className="flex justify-center pt-1 pb-2">
                <button
                  className="btn-secondary !py-1.5 !px-4"
                  disabled={recLoading}
                  onClick={() =>
                    rec.topId != null &&
                    loadToplist(
                      { id: rec.topId, name: rec.title, cover: rec.cover },
                      (rec.recPage ?? 1) + 1,
                    )
                  }
                >
                  {recLoading ? <Loader2 size={13} className="animate-spin" /> : null}
                  {tr("加载更多", "Load More")}
                </button>
              </div>
            )}
            {hasMore && !rec && (
              <div className="flex justify-center pt-1 pb-2">
                <button
                  className="btn-secondary !py-1.5 !px-4"
                  disabled={searching}
                  onClick={() => {
                    const q = useStore.getState().lastKw[source] || kw;
                    if (playlistMode) {
                      if (source === "netease") neteaseSearchPlaylists(q, true);
                      else if (source === "qq") qqSearchPlaylists(q, true);
                      else kugouSearchPlaylists(q, true);
                    } else {
                      if (source === "netease") neteaseSearch(q, true);
                      else if (source === "kugou") kugouSearch(q, true);
                      else qqSearch(q, true);
                    }
                  }}
                >
                  {searching ? <Loader2 size={13} className="animate-spin" /> : null}
                  {tr("加载更多", "Load More")}
                </button>
              </div>
            )}
          </div>
          {!playlistMode && (
            <LocateCurrentPill show={pill.show} onClick={pill.locate} className="absolute bottom-3 left-1/2 -translate-x-1/2" />
          )}
        </ViewShell>

        {/* 右键菜单 */}
      {menu && (
        <RowMenu
          menu={menu}
          onClose={() => setMenu(null)}
          menuAction={menuAction}
          onAddToPlaylist={(row) => setPickerRows([row])}
        />
      )}

      {/* 添加到播放列表弹窗（单行右键 / 批量多选共用） */}
      <PlaylistPickerModal rows={pickerRows} onClose={() => setPickerRows(null)} />

      {/* 导入歌单弹窗（网易云 / QQ 音乐） */}
      <ImportPlaylistModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        list={importList}
        source={source}
        sourceName={sourceName}
      />

      {/* 扫码登录弹窗 */}
      <QrLoginModal source={qrSource} onClose={() => setQrSource(null)} />
    </>
  );
}
