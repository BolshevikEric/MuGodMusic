//! 外部音源脚本管理、结构化播放原因诊断与策略 B 同曲校验搜索命令。

use std::collections::HashSet;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::{self, ExtScriptRecord};
use crate::engine::TrackInfo;
use crate::ext_source::{self, ScriptManifest, ScriptResolveReq, ScriptUpdateInfo};
use crate::AppState;

use super::engine_clone;
use super::kugou::{kg_is_logged_in, kugou_play_task, KgPlayReq};
use super::netease::{netease_cookie, netease_play_task, NeteasePlayReq};
use super::qq::{load_qq_session, qq_play_task, QqPlayReq};

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn scripts_dir(app_data: &std::path::Path) -> PathBuf {
    app_data.join("ext_scripts")
}

fn safe_script_filename(id: &str) -> String {
    let clean: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim_matches('.');
    if trimmed.is_empty() {
        "script.js".to_string()
    } else {
        format!("{trimmed}.js")
    }
}

fn read_script_code(state: &AppState, rec: &ExtScriptRecord) -> Result<String, String> {
    let p = scripts_dir(&state.app_data).join(&rec.script_file);
    std::fs::read_to_string(&p).map_err(|e| format!("读取脚本文件失败 ({}): {e}", rec.name))
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExtScriptView {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub homepage: String,
    pub providers: Vec<ext_source::ProviderDecl>,
    pub default_config: serde_json::Value,
    pub config: serde_json::Value,
    pub config_keys: Vec<String>,
    pub source_url: String,
    pub enabled: bool,
    pub priority: i64,
    pub pending_update: Option<ScriptUpdateInfo>,
    pub last_checked_at: i64,
    pub updated_at: i64,
}

fn to_script_view(rec: &ExtScriptRecord) -> ExtScriptView {
    let manifest: Option<ScriptManifest> = serde_json::from_str(&rec.manifest_json).ok();
    let default_config = manifest
        .as_ref()
        .map(|m| m.config.clone())
        .unwrap_or_else(|| serde_json::json!({}));
    let config: serde_json::Value =
        serde_json::from_str(&rec.config_json).unwrap_or_else(|_| serde_json::json!({}));
    let pending_update: Option<ScriptUpdateInfo> = if rec.pending_update_json.is_empty() {
        None
    } else {
        serde_json::from_str(&rec.pending_update_json).ok()
    };

    ExtScriptView {
        id: rec.id.clone(),
        name: rec.name.clone(),
        version: rec.version.clone(),
        author: rec.author.clone(),
        description: rec.description.clone(),
        homepage: manifest.as_ref().map(|m| m.homepage.clone()).unwrap_or_default(),
        providers: manifest.as_ref().map(|m| m.providers.clone()).unwrap_or_default(),
        default_config,
        config,
        config_keys: manifest
            .as_ref()
            .map(|m| m.config_keys.clone())
            .unwrap_or_default(),
        source_url: rec.source_url.clone(),
        enabled: rec.enabled,
        priority: rec.priority,
        pending_update,
        last_checked_at: rec.last_checked_at,
        updated_at: rec.updated_at,
    }
}

// ---------- 三源登录态快照 & 结构化播放错误 ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatusSnapshot {
    pub netease: bool,
    pub qq: bool,
    pub kugou: bool,
    pub any_logged_in: bool,
    pub has_enabled_script: bool,
}

#[tauri::command]
pub async fn auth_status_snapshot(state: State<'_, AppState>) -> Result<AuthStatusSnapshot, String> {
    let netease = netease_cookie(&state).is_some();
    let qq = load_qq_session(&state).is_some();
    let kugou = kg_is_logged_in(&state);
    let has_enabled_script = {
        let conn = state.db.lock();
        db::list_ext_scripts(&conn).iter().any(|s| s.enabled)
    };
    Ok(AuthStatusSnapshot {
        netease,
        qq,
        kugou,
        any_logged_in: netease || qq || kugou,
        has_enabled_script,
    })
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PlayFailureReason {
    NotLoggedIn,
    SessionExpired,
    NeedVip,
    NoCopyright,
    RateLimited,
    NetworkError,
    MissingMetadata,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OnlinePlayOutcome {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<PlayFailureReason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub retryable_fallback: bool,
}

pub fn classify_play_error(
    source: &str,
    msg: &str,
    logged_in: bool,
    vip_hint: bool,
) -> (PlayFailureReason, bool) {
    let low = msg.to_ascii_lowercase();
    if msg.contains("登录已过期")
        || msg.contains("重新登录")
        || low.contains("session expired")
        || low.contains("sign in again")
    {
        return (PlayFailureReason::SessionExpired, true);
    }
    if msg.contains("未登录")
        || low.contains("not signed in")
        || low.contains("not logged in")
    {
        return (PlayFailureReason::NotLoggedIn, true);
    }
    if low.contains("429")
        || msg.contains("频繁")
        || msg.contains("风控")
        || low.contains("rate limit")
        || low.contains("too many")
    {
        return (PlayFailureReason::RateLimited, true);
    }
    if msg.contains("网络连接失败")
        || msg.contains("请求失败")
        || msg.contains("超时")
        || low.contains("network")
        || low.contains("timeout")
        || low.contains("failed to fetch")
    {
        return (PlayFailureReason::NetworkError, true);
    }
    if msg.contains("VIP")
        || msg.contains("会员")
        || msg.contains("付费")
        || low.contains("vip")
        || low.contains("membership")
        || low.contains("purchase")
        || low.contains("paid")
    {
        // 如果本地根本没登录，直接视为未登录导致受限；已登录仍失败才是缺 VIP 权益
        if !logged_in && source != "kugou" {
            return (PlayFailureReason::NotLoggedIn, true);
        }
        return (PlayFailureReason::NeedVip, true);
    }
    if msg.contains("无版权")
        || msg.contains("已下架")
        || msg.contains("暂无可播放")
        || msg.contains("没有可播放")
        || low.contains("copyright")
        || low.contains("removed")
        || low.contains("no playable")
    {
        if !logged_in && vip_hint {
            return (PlayFailureReason::NotLoggedIn, true);
        }
        return (PlayFailureReason::NoCopyright, true);
    }
    (PlayFailureReason::NetworkError, true)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartPlayReq {
    pub kind: String,
    #[serde(default)]
    pub netease: Option<NeteasePlayReq>,
    #[serde(default)]
    pub qq: Option<QqPlayReq>,
    #[serde(default)]
    pub kugou: Option<KgPlayReq>,
}

/// 统一带结构化原因诊断的三源播放命令：
/// 成功返回 `{ ok: true }`；失败时不直接抛出裸字符串错误，而是返回携带明确 `reason` 的对象，
/// 便于前端播放器精准识别“未登录 / 登录过期 / 无 VIP / 无版权 / 网络异常”再走换源调度。
#[tauri::command]
pub async fn online_play_classified(
    app: AppHandle,
    req: SmartPlayReq,
) -> Result<OnlinePlayOutcome, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        match req.kind.as_str() {
            "netease" => {
                let Some(nr) = req.netease else {
                    return Ok(OnlinePlayOutcome {
                        ok: false,
                        reason: Some(PlayFailureReason::MissingMetadata),
                        message: Some("缺少网易云曲目参数".into()),
                        retryable_fallback: false,
                    });
                };
                let logged_in = netease_cookie(&state).is_some();
                let vip_hint = nr.vip;
                match netease_play_task(&task_app, nr) {
                    Ok(()) => Ok(OnlinePlayOutcome {
                        ok: true,
                        reason: None,
                        message: None,
                        retryable_fallback: false,
                    }),
                    Err(e) => {
                        let (reason, retryable) = classify_play_error("netease", &e, logged_in, vip_hint);
                        // 仅当登录过期时透传含"未登录/重新登录"的阻断词；单曲受限保持可继续跳过后续免费曲，
                        // 避免免费歌单中混入 VIP 单曲时误触发全队列停播
                        let msg = if reason == PlayFailureReason::NotLoggedIn {
                            crate::i18n::pick(
                                "该歌曲需网易云登录或 VIP 权益（已无可用替代源）",
                                "NetEase Cloud sign-in or VIP required (no fallback available)",
                            )
                            .to_string()
                        } else {
                            e
                        };
                        Ok(OnlinePlayOutcome {
                            ok: false,
                            reason: Some(reason),
                            message: Some(msg),
                            retryable_fallback: retryable,
                        })
                    }
                }
            }
            "qq" => {
                let Some(qr) = req.qq else {
                    return Ok(OnlinePlayOutcome {
                        ok: false,
                        reason: Some(PlayFailureReason::MissingMetadata),
                        message: Some("缺少 QQ 音乐曲目参数".into()),
                        retryable_fallback: false,
                    });
                };
                let logged_in = load_qq_session(&state).is_some();
                let vip_hint = qr.vip;
                match qq_play_task(&task_app, qr) {
                    Ok(()) => Ok(OnlinePlayOutcome {
                        ok: true,
                        reason: None,
                        message: None,
                        retryable_fallback: false,
                    }),
                    Err(e) => {
                        let (reason, retryable) = classify_play_error("qq", &e, logged_in, vip_hint);
                        Ok(OnlinePlayOutcome {
                            ok: false,
                            reason: Some(reason),
                            message: Some(e),
                            retryable_fallback: retryable,
                        })
                    }
                }
            }
            "kugou" => {
                let Some(kr) = req.kugou else {
                    return Ok(OnlinePlayOutcome {
                        ok: false,
                        reason: Some(PlayFailureReason::MissingMetadata),
                        message: Some("缺少酷狗曲目参数".into()),
                        retryable_fallback: false,
                    });
                };
                let logged_in = kg_is_logged_in(&state);
                let vip_hint = kr.vip;
                match kugou_play_task(&task_app, kr) {
                    Ok(()) => Ok(OnlinePlayOutcome {
                        ok: true,
                        reason: None,
                        message: None,
                        retryable_fallback: false,
                    }),
                    Err(e) => {
                        let (reason, retryable) = classify_play_error("kugou", &e, logged_in, vip_hint);
                        Ok(OnlinePlayOutcome {
                            ok: false,
                            reason: Some(reason),
                            message: Some(e),
                            retryable_fallback: retryable,
                        })
                    }
                }
            }
            _ => Err("不支持的内置音源类型".into()),
        }
    })
    .await
}

// ---------- 策略 B：并发跨平台同曲严格匹配搜歌 ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FallbackCandidate {
    pub kind: String, // "netease" | "qq" | "kugou"
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover: String,
    pub duration_ms: u64,
    pub media_mid: String,
    pub album_mid: String,
    pub vip: bool,
    pub album_audio_id: u64,
    pub album_id: u64,
    pub hq_hash: String,
    pub sq_hash: String,
    pub super_hash: String,
    pub score: i32,
    pub playable_likely: bool,
}

const DERIVED_ZH_TAGS: &[&str] = &[
    "现场", "演唱会", "伴奏", "纯音乐", "翻唱", "铃声", "片段", "变速", "降调", "升调", "试唱", "清唱",
];
const DERIVED_EN_TAGS: &[&str] = &[
    "live",
    "concert",
    "instrumental",
    "off vocal",
    "karaoke",
    "ktv",
    "remix",
    "dj",
    "cover",
    "sped up",
    "speed up",
    "demo",
    "acapella",
    "piano",
    "guitar",
    "clip",
];

fn contains_en_word(haystack: &str, word: &str) -> bool {
    let lower = haystack.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let wlen = word.len();
    let mut start = 0usize;
    while let Some(pos) = lower[start..].find(word) {
        let abs = start + pos;
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_idx = abs + wlen;
        let right_ok = right_idx >= bytes.len() || !bytes[right_idx].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        start = abs + wlen;
    }
    false
}

fn has_derived_mismatch(orig_title: &str, cand_title: &str) -> bool {
    for kw in DERIVED_ZH_TAGS {
        if cand_title.contains(kw) && !orig_title.contains(kw) {
            return true;
        }
    }
    for kw in DERIVED_EN_TAGS {
        if contains_en_word(cand_title, kw) && !contains_en_word(orig_title, kw) {
            return true;
        }
    }
    false
}

/// 剥离括号内的非核心附加信息，提取纯主歌名
fn strip_brackets(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth = 0usize;
    for ch in s.chars() {
        match ch {
            '(' | '（' | '[' | '【' => depth += 1,
            ')' | '）' | ']' | '】' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

fn norm_text(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(c))
        .collect()
}

fn split_artists(s: &str) -> Vec<String> {
    let replaced = s
        .replace("feat.", "/")
        .replace("Feat.", "/")
        .replace("FEAT.", "/")
        .replace("ft.", "/")
        .replace("Ft.", "/")
        .replace(['、', '&', ',', '，', ';', '；', '|'], "/");
    replaced
        .split('/')
        .map(|part| norm_text(&strip_brackets(part)))
        .filter(|x| !x.is_empty() && x != "unknownartist" && x != "未知艺术家" && x != "群星")
        .collect()
}

/// 5 层严格同曲匹配评分器；返回 None 表示拒绝匹配
pub fn score_strict_same_track(
    orig_title: &str,
    orig_artist: &str,
    orig_album: &str,
    orig_dur_ms: u64,
    cand_title: &str,
    cand_artist: &str,
    cand_album: &str,
    cand_dur_ms: u64,
) -> Option<i32> {
    // 门禁 1：衍生版本（Live/伴奏/DJ/翻唱）隔离检查
    if has_derived_mismatch(orig_title, cand_title) {
        return None;
    }

    // 门禁 2：主歌名归一化一致性
    let ot_full = norm_text(orig_title);
    let ct_full = norm_text(cand_title);
    let ot_core = norm_text(&strip_brackets(orig_title));
    let ct_core = norm_text(&strip_brackets(cand_title));
    if ot_core.is_empty() || ct_core.is_empty() {
        return None;
    }

    let mut score = 0i32;
    if !ot_full.is_empty() && ot_full == ct_full {
        score += 55;
    } else if ot_core == ct_core {
        score += 48;
    } else if ct_core.contains(&ot_core) || ot_core.contains(&ct_core) {
        let min_len = ot_core.chars().count().min(ct_core.chars().count());
        let max_len = ot_core.chars().count().max(ct_core.chars().count());
        if max_len == 0 || (min_len * 100 / max_len) < 60 {
            return None;
        }
        score += 28;
    } else {
        return None;
    }

    // 门禁 3：多歌手拆分集合交集校验
    let oa = split_artists(orig_artist);
    let ca = split_artists(cand_artist);
    if !oa.is_empty() {
        if ca.is_empty() {
            return None;
        }
        let exact_inter = oa.iter().filter(|a| ca.iter().any(|b| *a == b)).count();
        let fuzzy_inter = oa
            .iter()
            .filter(|a| ca.iter().any(|b| *a == b || (a.len() >= 2 && b.len() >= 2 && (a.contains(b.as_str()) || b.contains(a.as_str())))))
            .count();
        if exact_inter == 0 && fuzzy_inter == 0 {
            return None;
        }
        if exact_inter == oa.len() && oa.len() == ca.len() {
            score += 35;
        } else if exact_inter > 0 {
            score += 28;
        } else {
            score += 20;
        }
    }

    // 门禁 4：专辑匹配辅助（同时决定极端时长容差）
    let oal = norm_text(&strip_brackets(orig_album));
    let cal = norm_text(&strip_brackets(cand_album));
    let album_matched = !oal.is_empty() && !cal.is_empty() && (oal == cal || oal.contains(&cal) || cal.contains(&oal));
    if album_matched {
        score += 18;
    }

    // 门禁 5：时长差硬门禁
    if orig_dur_ms > 0 && cand_dur_ms > 0 {
        let diff = orig_dur_ms.abs_diff(cand_dur_ms);
        let hard_cap = if album_matched && ot_core == ct_core { 10_000 } else { 8_000 };
        if diff > hard_cap {
            return None;
        }
        if diff <= 2_000 {
            score += 35;
        } else if diff <= 5_000 {
            score += 22;
        } else {
            score += 8;
        }
    } else if orig_dur_ms > 0 && cand_dur_ms == 0 {
        // 缺少候选时长仅在标题和歌手都强一致时勉强保留但减分
        score -= 5;
    }

    if score < 75 {
        None
    } else {
        Some(score)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FallbackMatchReq {
    pub origin_kind: String,
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub duration_ms: u64,
    /// 指定希望检索的目标内置平台（如 `["qq", "kugou"]`）
    #[serde(default)]
    pub target_kinds: Vec<String>,
}

/// 并发搜索内置其余平台的高置信度同曲候选
#[tauri::command]
pub async fn fallback_match_candidates(
    state: State<'_, AppState>,
    req: FallbackMatchReq,
) -> Result<Vec<FallbackCandidate>, String> {
    let music_u = netease_cookie(&state);
    let net_logged = music_u.is_some();
    let qq_logged = load_qq_session(&state).is_some();
    let kg_logged = kg_is_logged_in(&state);
    if req.target_kinds.iter().any(|k| k == "kugou") {
        let _ = super::kugou::kg_prepare(&state);
    }

    super::blocking(move || {
        let clean_title = strip_brackets(req.title.trim()).trim().to_string();
        let search_title = if clean_title.is_empty() {
            req.title.trim().to_string()
        } else {
            clean_title
        };
        let artists = split_artists(&req.artist);
        let first_artist = req
            .artist
            .split(['/', '、', '&', ',', '，'])
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "未知艺术家" && !s.eq_ignore_ascii_case("Unknown Artist"))
            .unwrap_or("");
        let keyword = if first_artist.is_empty() || artists.is_empty() {
            search_title.clone()
        } else {
            format!("{search_title} {first_artist}")
        };
        if keyword.is_empty() {
            return Ok(vec![]);
        }

        let want: HashSet<String> = if req.target_kinds.is_empty() {
            ["netease", "qq", "kugou"]
                .into_iter()
                .filter(|k| *k != req.origin_kind)
                .map(ToString::to_string)
                .collect()
        } else {
            req.target_kinds.into_iter().collect()
        };

        let kw_n = keyword.clone();
        let kw_q = keyword.clone();
        let kw_k = keyword.clone();

        let h_net = want.contains("netease").then(|| {
            std::thread::spawn(move || {
                crate::netease::search(&kw_n, 10, 0, music_u.as_deref())
                    .map(|r| r.songs)
                    .unwrap_or_default()
            })
        });
        let h_qq = want.contains("qq").then(|| {
            std::thread::spawn(move || crate::qq::search(&kw_q, 10, 1).unwrap_or_default())
        });
        let h_kg = want.contains("kugou").then(|| {
            std::thread::spawn(move || crate::kugou::search(&kw_k, 1).unwrap_or_default())
        });

        let mut all = Vec::new();

        if let Some(h) = h_net {
            if let Ok(songs) = h.join() {
                let mut group = Vec::new();
                for s in songs.into_iter().take(10) {
                    let artist = s.artist_str();
                    let album = s.album_name();
                    let dur_ms = s.duration_ms().max(0) as u64;
                    let Some(score) = score_strict_same_track(
                        &req.title,
                        &req.artist,
                        &req.album,
                        req.duration_ms,
                        &s.name,
                        &artist,
                        &album,
                        dur_ms,
                    ) else {
                        continue;
                    };
                    let vip = s.fee == 1 || s.fee == 4;
                    let playable_likely = net_logged || !vip;
                    group.push(FallbackCandidate {
                        kind: "netease".into(),
                        id: s.id.to_string(),
                        title: s.name,
                        artist,
                        album,
                        cover: s.al.pic_url.unwrap_or_default(),
                        duration_ms: dur_ms,
                        media_mid: String::new(),
                        album_mid: String::new(),
                        vip,
                        album_audio_id: 0,
                        album_id: 0,
                        hq_hash: String::new(),
                        sq_hash: String::new(),
                        super_hash: String::new(),
                        score,
                        playable_likely,
                    });
                }
                group.sort_by(|a, b| {
                    b.playable_likely
                        .cmp(&a.playable_likely)
                        .then_with(|| b.score.cmp(&a.score))
                });
                all.extend(group.into_iter().take(2));
            }
        }

        if let Some(h) = h_qq {
            if let Ok(songs) = h.join() {
                let mut group = Vec::new();
                for s in songs.into_iter().take(10) {
                    let Some(score) = score_strict_same_track(
                        &req.title,
                        &req.artist,
                        &req.album,
                        req.duration_ms,
                        &s.name,
                        &s.singer,
                        &s.album,
                        s.duration_ms,
                    ) else {
                        continue;
                    };
                    let playable_likely = qq_logged;
                    group.push(FallbackCandidate {
                        kind: "qq".into(),
                        id: s.id,
                        title: s.name,
                        artist: s.singer,
                        album: s.album,
                        cover: if s.album_mid.is_empty() {
                            String::new()
                        } else {
                            format!("https://y.gtimg.cn/music/photo_new/T002R300x300M000{}.jpg", s.album_mid)
                        },
                        duration_ms: s.duration_ms,
                        media_mid: s.media_mid,
                        album_mid: s.album_mid,
                        vip: s.vip,
                        album_audio_id: 0,
                        album_id: 0,
                        hq_hash: String::new(),
                        sq_hash: String::new(),
                        super_hash: String::new(),
                        score,
                        playable_likely,
                    });
                }
                group.sort_by(|a, b| {
                    b.playable_likely
                        .cmp(&a.playable_likely)
                        .then_with(|| b.score.cmp(&a.score))
                });
                all.extend(group.into_iter().take(2));
            }
        }

        if let Some(h) = h_kg {
            if let Ok(songs) = h.join() {
                let mut group = Vec::new();
                for s in songs.into_iter().take(10) {
                    let Some(score) = score_strict_same_track(
                        &req.title,
                        &req.artist,
                        &req.album,
                        req.duration_ms,
                        &s.name,
                        &s.singer,
                        &s.album,
                        s.duration_ms,
                    ) else {
                        continue;
                    };
                    let playable_likely = kg_logged || !s.vip;
                    group.push(FallbackCandidate {
                        kind: "kugou".into(),
                        id: s.id,
                        title: s.name,
                        artist: s.singer,
                        album: s.album,
                        cover: s.cover,
                        duration_ms: s.duration_ms,
                        media_mid: String::new(),
                        album_mid: String::new(),
                        vip: s.vip,
                        album_audio_id: s.album_audio_id,
                        album_id: s.album_id,
                        hq_hash: s.hq_hash,
                        sq_hash: s.sq_hash,
                        super_hash: s.super_hash,
                        score,
                        playable_likely,
                    });
                }
                group.sort_by(|a, b| {
                    b.playable_likely
                        .cmp(&a.playable_likely)
                        .then_with(|| b.score.cmp(&a.score))
                });
                all.extend(group.into_iter().take(2));
            }
        }

        all.sort_by(|a, b| {
            b.playable_likely
                .cmp(&a.playable_likely)
                .then_with(|| b.score.cmp(&a.score))
        });
        Ok(all)
    })
    .await
}

// ---------- 外部音源脚本 CRUD、自动更新与解析播放 ----------

#[tauri::command]
pub async fn ext_scripts_list(state: State<'_, AppState>) -> Result<Vec<ExtScriptView>, String> {
    let conn = state.db.lock();
    Ok(db::list_ext_scripts(&conn).iter().map(to_script_view).collect())
}

fn save_script_from_code(
    state: &AppState,
    code: String,
    source_url: String,
) -> Result<ExtScriptView, String> {
    let manifest = ext_source::parse_manifest(&code)?;
    let dir = scripts_dir(&state.app_data);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建脚本目录失败: {e}"))?;
    let fname = safe_script_filename(&manifest.id);
    std::fs::write(dir.join(&fname), code.as_bytes()).map_err(|e| format!("保存脚本文件失败: {e}"))?;

    let now = now_secs();
    let rec = {
        let conn = state.db.lock();
        let existing = db::get_ext_script(&conn, &manifest.id);
        let max_priority = db::list_ext_scripts(&conn)
            .iter()
            .map(|x| x.priority)
            .max()
            .unwrap_or(-1)
            + 1;
        // 保留用户此前自定义覆写过的 config（如 apiKey / apiUrl）
        let config_json = existing
            .as_ref()
            .map(|e| e.config_json.clone())
            .unwrap_or_else(|| "{}".to_string());
        let enabled = existing.as_ref().map(|e| e.enabled).unwrap_or(true);
        let priority = existing.as_ref().map(|e| e.priority).unwrap_or(max_priority);
        let r = ExtScriptRecord {
            id: manifest.id.clone(),
            name: manifest.name.clone(),
            version: manifest.version.clone(),
            author: manifest.author.clone(),
            description: manifest.description.clone(),
            manifest_json: serde_json::to_string(&manifest).unwrap_or_default(),
            config_json,
            script_file: fname,
            source_url,
            update_md5: manifest.script_md5.clone(),
            enabled,
            priority,
            pending_update_json: String::new(),
            last_checked_at: existing.map(|e| e.last_checked_at).unwrap_or(0),
            updated_at: now,
        };
        db::upsert_ext_script(&conn, &r)?;
        r
    };
    Ok(to_script_view(&rec))
}

#[tauri::command]
pub async fn ext_script_import(
    app: AppHandle,
    code: String,
    source_url: Option<String>,
) -> Result<ExtScriptView, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        save_script_from_code(&state, code, source_url.unwrap_or_default())
    })
    .await
}

#[tauri::command]
pub async fn ext_script_import_url(app: AppHandle, url: String) -> Result<ExtScriptView, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let trimmed = url.trim().to_string();
        let code = ext_source::fetch_script_text(&trimmed)?;
        let state = task_app.state::<AppState>();
        save_script_from_code(&state, code, trimmed)
    })
    .await
}

#[tauri::command]
pub async fn ext_script_set_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    let conn = state.db.lock();
    db::set_ext_script_enabled(&conn, &id, enabled)
}

#[tauri::command]
pub async fn ext_script_update_config(
    state: State<'_, AppState>,
    id: String,
    config_json: String,
) -> Result<(), String> {
    // 验证必须是合法 JSON 对象
    let val: serde_json::Value =
        serde_json::from_str(&config_json).map_err(|e| format!("配置不是有效 JSON: {e}"))?;
    if !val.is_object() {
        return Err("配置必须为 JSON 对象".into());
    }
    let conn = state.db.lock();
    db::update_ext_script_config(&conn, &id, &config_json)
}

#[tauri::command]
pub async fn ext_script_reorder(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
    let conn = state.db.lock();
    db::reorder_ext_scripts(&conn, &ids)
}

#[tauri::command]
pub async fn ext_script_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let file = {
        let conn = state.db.lock();
        db::delete_ext_script(&conn, &id)
    };
    if let Some(f) = file {
        let _ = std::fs::remove_file(scripts_dir(&state.app_data).join(f));
    }
    Ok(())
}

fn check_and_maybe_apply_one(
    app: &AppHandle,
    rec: &ExtScriptRecord,
    auto_apply: bool,
) -> Result<Option<ScriptUpdateInfo>, String> {
    let state = app.state::<AppState>();
    let code = read_script_code(&state, rec)?;
    let mut found = ext_source::check_builtin_update(&code, &rec.config_json)?;

    // 若脚本本身未调 pluginUpdate.request，且存在远程 source_url，则补充检查远端最新脚本
    if found.is_none() && !rec.source_url.is_empty() {
        if let Ok(remote_code) = ext_source::fetch_script_text(&rec.source_url) {
            if let Ok(remote_m) = ext_source::parse_manifest(&remote_code) {
                if remote_m.id == rec.id
                    && (remote_m.version != rec.version || remote_m.script_md5 != rec.update_md5)
                {
                    found = Some(ScriptUpdateInfo {
                        version: remote_m.version,
                        url: rec.source_url.clone(),
                        notes: crate::i18n::pick(
                            "检测到远程脚本文件已更新",
                            "Remote script source updated",
                        )
                        .to_string(),
                    });
                }
            }
        }
    }

    let now = now_secs();
    if let Some(ref upd) = found {
        let is_newer = upd.version != rec.version || upd.url != rec.source_url;
        if !is_newer {
            let conn = state.db.lock();
            let _ = db::set_ext_script_pending_update(&conn, &rec.id, "", now);
            return Ok(None);
        }
        if auto_apply {
            if let Ok(new_code) = ext_source::fetch_script_text(&upd.url) {
                if let Ok(new_manifest) = ext_source::parse_manifest(&new_code) {
                    if new_manifest.id == rec.id {
                        let _ = save_script_from_code(&state, new_code, rec.source_url.clone());
                        let _ = app.emit(
                            "ext_script://updated",
                            serde_json::json!({
                                "id": rec.id,
                                "name": new_manifest.name,
                                "version": new_manifest.version,
                            }),
                        );
                        return Ok(Some(upd.clone()));
                    }
                }
            }
        }
        let pending_json = serde_json::to_string(upd).unwrap_or_default();
        let conn = state.db.lock();
        let _ = db::set_ext_script_pending_update(&conn, &rec.id, &pending_json, now);
    } else {
        let conn = state.db.lock();
        let _ = db::set_ext_script_pending_update(&conn, &rec.id, "", now);
    }
    Ok(found)
}

#[tauri::command]
pub async fn ext_script_check_update(
    app: AppHandle,
    id: String,
) -> Result<Option<ScriptUpdateInfo>, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        let (rec, auto_update) = {
            let conn = state.db.lock();
            let rec = db::get_ext_script(&conn, &id)
                .ok_or_else(|| "脚本不存在".to_string())?;
            let auto = db::get_setting(&conn, "ext_script_auto_update")
                .map(|s| s != "false")
                .unwrap_or(true);
            (rec, auto)
        };
        check_and_maybe_apply_one(&task_app, &rec, auto_update)
    })
    .await
}

#[tauri::command]
pub async fn ext_script_apply_update(app: AppHandle, id: String) -> Result<ExtScriptView, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        let rec = {
            let conn = state.db.lock();
            db::get_ext_script(&conn, &id).ok_or_else(|| "脚本不存在".to_string())?
        };
        let pending: ScriptUpdateInfo = serde_json::from_str(&rec.pending_update_json)
            .map_err(|_| "当前没有可用的脚本更新".to_string())?;
        let new_code = ext_source::fetch_script_text(&pending.url)?;
        let new_manifest = ext_source::parse_manifest(&new_code)?;
        if new_manifest.id != rec.id {
            return Err(format!(
                "更新包脚本 ID ({}) 与当前脚本 ({}) 不匹配，已拒绝覆写",
                new_manifest.id, rec.id
            ));
        }
        save_script_from_code(&state, new_code, rec.source_url)
    })
    .await
}

#[tauri::command]
pub async fn ext_script_check_all_updates(app: AppHandle) -> Result<Vec<String>, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        let (list, auto_update) = {
            let conn = state.db.lock();
            let list = db::list_ext_scripts(&conn);
            let auto = db::get_setting(&conn, "ext_script_auto_update")
                .map(|s| s != "false")
                .unwrap_or(true);
            (list, auto)
        };
        let mut updated_ids = Vec::new();
        for rec in list.into_iter().filter(|r| r.enabled) {
            if let Ok(Some(_)) = check_and_maybe_apply_one(&task_app, &rec, auto_update) {
                updated_ids.push(rec.id);
            }
        }
        Ok(updated_ids)
    })
    .await
}

#[tauri::command]
pub async fn ext_script_test(
    app: AppHandle,
    id: String,
    platform: String,
    song_id: String,
) -> Result<ext_source::ScriptResolveOut, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        let rec = {
            let conn = state.db.lock();
            db::get_ext_script(&conn, &id).ok_or_else(|| "脚本不存在".to_string())?
        };
        let code = read_script_code(&state, &rec)?;
        ext_source::resolve_playable_url(
            &code,
            &rec.config_json,
            &ScriptResolveReq {
                platform,
                song_id,
                media_mid: String::new(),
                hash: String::new(),
                title: String::new(),
                artist: String::new(),
                album: String::new(),
                quality: "high".to_string(),
            },
        )
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtScriptPlayReq {
    /// 用于脚本解析的源平台："netease" | "qq" | "kugou"
    pub resolve_platform: String,
    pub resolve_song_id: String,
    #[serde(default)]
    pub media_mid: String,
    #[serde(default)]
    pub hash: String,
    /// 用于播放栏展示与历史关联的原曲身份（不污染原本队列记录）
    pub display_kind: String,
    pub display_id: String,
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub cover: String,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default)]
    pub vip: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExtScriptPlayResult {
    pub script_id: String,
    pub script_name: String,
    pub provider: String,
    pub quality: String,
}

/// 按优先级轮询已启用脚本解析播放直链，并通过 Engine::play_url_with_headers 起播
#[tauri::command]
pub async fn ext_script_play(
    app: AppHandle,
    req: ExtScriptPlayReq,
) -> Result<ExtScriptPlayResult, String> {
    let task_app = app.clone();
    super::blocking(move || {
        let state = task_app.state::<AppState>();
        let (scripts, quality) = {
            let conn = state.db.lock();
            let list = db::list_ext_scripts(&conn);
            let q = super::source_quality(&conn, &req.resolve_platform);
            (list, q)
        };
        let enabled_scripts: Vec<ExtScriptRecord> =
            scripts.into_iter().filter(|s| s.enabled).collect();
        if enabled_scripts.is_empty() {
            return Err("没有已启用的音源脚本".into());
        }

        let mut last_err = String::new();
        for rec in enabled_scripts {
            let code = match read_script_code(&state, &rec) {
                Ok(c) => c,
                Err(e) => {
                    last_err = e;
                    continue;
                }
            };
            let resolved = match ext_source::resolve_playable_url(
                &code,
                &rec.config_json,
                &ScriptResolveReq {
                    platform: req.resolve_platform.clone(),
                    song_id: req.resolve_song_id.clone(),
                    media_mid: req.media_mid.clone(),
                    hash: req.hash.clone(),
                    title: req.title.clone(),
                    artist: req.artist.clone(),
                    album: req.album.clone(),
                    quality: quality.clone(),
                },
            ) {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("{}：{e}", rec.name);
                    continue;
                }
            };

            let mut info = TrackInfo {
                id: None,
                kind: req.display_kind.clone(),
                path: String::new(),
                title: req.title.clone(),
                artist: req.artist.clone(),
                album: req.album.clone(),
                cover: req.cover.clone(),
                duration_ms: req.duration_ms,
                nid: None,
                qid: None,
                kgid: None,
                quality: Some(resolved.quality.clone()),
            };
            match req.display_kind.as_str() {
                "netease" => info.nid = req.display_id.parse().ok(),
                "qq" => info.qid = Some(req.display_id.clone()),
                "kugou" => info.kgid = Some(req.display_id.clone()),
                _ => {}
            }

            let clean_id: String = req
                .resolve_song_id
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .take(48)
                .collect();
            let clean_q: String = resolved
                .quality
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .take(24)
                .collect();
            let cache_key = format!("ext-{}-{}-{}", req.resolve_platform, clean_id, clean_q);
            let headers = (!resolved.headers.is_empty()).then_some(resolved.headers);
            super::record_online_play(&state, &info, &req.media_mid, req.vip);
            engine_clone(&state).play_url_with_headers(
                resolved.url,
                info,
                headers,
                Some(cache_key),
            )?;
            return Ok(ExtScriptPlayResult {
                script_id: rec.id,
                script_name: rec.name,
                provider: resolved.provider,
                quality: resolved.quality,
            });
        }

        Err(if last_err.is_empty() {
            "全部音源脚本均未能解析播放地址".into()
        } else {
            last_err
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strict_same_track_rejects_mismatch_variants_and_artists() {
        // 1. 正常同曲应高分通过
        let s1 = score_strict_same_track(
            "晴天",
            "周杰伦",
            "叶惠美",
            269_000,
            "晴天",
            "周杰伦",
            "叶惠美",
            269_500,
        );
        assert!(s1.is_some() && s1.unwrap() >= 120);

        // 2. 原版搜到 Live / 伴奏 / DJ 必须一票否决
        assert!(score_strict_same_track(
            "晴天",
            "周杰伦",
            "叶惠美",
            269_000,
            "晴天 (Live)",
            "周杰伦",
            "演唱会",
            270_000,
        )
        .is_none());
        assert!(score_strict_same_track(
            "晴天",
            "周杰伦",
            "",
            269_000,
            "晴天 (伴奏)",
            "周杰伦",
            "",
            269_000,
        )
        .is_none());

        // 3. 原曲本身就是 Live 时不拒收 Live
        assert!(score_strict_same_track(
            "晴天 (Live)",
            "周杰伦",
            "",
            280_000,
            "晴天 (Live)",
            "周杰伦",
            "",
            281_000,
        )
        .is_some());

        // 4. 同名但歌手不同必须拒绝
        assert!(score_strict_same_track(
            "泡沫",
            "邓紫棋",
            "",
            258_000,
            "泡沫",
            "花粥",
            "",
            258_000,
        )
        .is_none());

        // 5. 多歌手协作交集可通过
        assert!(score_strict_same_track(
            "珊瑚海",
            "周杰伦 / 梁心颐",
            "十一月的萧邦",
            256_000,
            "珊瑚海",
            "周杰伦、Lara梁心颐",
            "十一月的萧邦",
            256_000,
        )
        .is_some());

        // 6. 时长差 > 8s（试听片断或加长混音）必须拒收
        assert!(score_strict_same_track(
            "七里香",
            "周杰伦",
            "七里香",
            299_000,
            "七里香",
            "周杰伦",
            "七里香",
            45_000,
        )
        .is_none());
    }

    #[test]
    fn classify_play_errors_accurately() {
        assert_eq!(
            classify_play_error("qq", "未登录 QQ 音乐账号，无法获取播放链接", false, false).0,
            PlayFailureReason::NotLoggedIn
        );
        assert_eq!(
            classify_play_error("netease", "网易云登录已过期，请重新登录", true, false).0,
            PlayFailureReason::SessionExpired
        );
        assert_eq!(
            classify_play_error("kugou", "该曲目需要酷狗 VIP 或付费购买", true, true).0,
            PlayFailureReason::NeedVip
        );
        assert_eq!(
            classify_play_error("netease", "该歌曲暂无版权音频（可能需要 VIP 或已下架）", false, true).0,
            PlayFailureReason::NotLoggedIn
        );
        assert_eq!(
            classify_play_error("netease", "该歌曲仅提供试听片段（需要网易云登录或 VIP 权益）", false, false).0,
            PlayFailureReason::NotLoggedIn
        );
        assert_eq!(
            classify_play_error("netease", "该歌曲仅提供试听片段（需要网易云登录或 VIP 权益）", true, false).0,
            PlayFailureReason::NeedVip
        );
        assert_eq!(
            classify_play_error("qq", "该歌曲在 QQ 音乐无版权或已下架", true, false).0,
            PlayFailureReason::NoCopyright
        );
        assert_eq!(
            classify_play_error("netease", "网络连接失败（请检查网络或代理设置后重试）", true, false).0,
            PlayFailureReason::NetworkError
        );
    }
}
