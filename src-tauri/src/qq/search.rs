//! 搜索（匿名可用）。

use super::*;

// ---------- 搜索（匿名可用） ----------

/// 从搜索条目解析 QqSong（新旧通道字段兼容：
/// 新=mid/name/singer/album.mid、旧=songmid/songname/albummid）
fn song_from_search_json(s: &serde_json::Value) -> Option<QqSong> {
    let id = s
        .get("mid")
        .or_else(|| s.get("songmid"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if id.is_empty() {
        return None;
    }
    let singer = s
        .get("singer")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .unwrap_or_default();
    Some(QqSong {
        id: id.to_string(),
        song_id: s
            .get("songid")
            .or_else(|| s.get("id"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        name: s
            .get("name")
            .or_else(|| s.get("songname"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        singer,
        album: s
            .pointer("/album/name")
            .or_else(|| s.get("albumname"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        album_mid: s
            .pointer("/album/mid")
            .or_else(|| s.get("albummid"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        media_mid: s
            .get("media_mid")
            .or_else(|| s.get("strMediaMid"))
            .or_else(|| s.pointer("/file/mediaMid"))
            .or_else(|| s.pointer("/file/media_mid"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        duration_ms: s
            .get("interval")
            .and_then(|v| v.as_i64())
            .unwrap_or(0)
            .max(0) as u64
            * 1000,
        vip: s
            .pointer("/pay/pay_play")
            .or_else(|| s.pointer("/pay/payplay"))
            .and_then(|v| v.as_i64())
            .map(|v| v != 0)
            .unwrap_or(false),
    })
}

pub fn search(keyword: &str, limit: i64, page: i64) -> Result<Vec<QqSong>, String> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Ok(vec![]);
    }
    // 主通道：soso 明文接口 search_for_qq_cp（匿名 GET 可用）。
    // 同族 client_search_cp 已 500，签名版 SearchCgiService 对部分网络
    // 返回 500003（拒绝匿名请求），故以明文 soso 为主。
    let url = format!(
        "https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp?w={}&format=json&n={}&p={}&g_tk=5381",
        form_encode(keyword),
        limit,
        page
    );
    let mut last_err: String = match plain_get(&url, "https://y.qq.com/") {
        Err(e) => e,
        Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
            Err(e) => crate::i18n::pick(
                format!("soso 通道解析失败: {e}"),
                format!("soso channel parse failed: {e}"),
            ),
            Ok(resp) => {
                if resp.get("code").and_then(|c| c.as_i64()) == Some(0) {
                    if let Some(list) = resp.pointer("/data/song/list").and_then(|v| v.as_array()) {
                        let out: Vec<QqSong> = list.iter().filter_map(song_from_search_json).collect();
                        // code == 0 且返回了合法数组（含 0 条/已过末页）直接返回，不误报搜索失败
                        return Ok(out);
                    }
                }
                let c = resp.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
                crate::i18n::pick(
                    format!("soso 通道无数据（code {c}）"),
                    format!("soso channel returned no data (code {c})"),
                )
            }
        },
    };

    // 备用通道：musicu 的 SearchCgiService（网页版现行搜索，部分网络可用）
    let payload = serde_json::json!({
        "comm": {"ct": 19, "cv": 1859},
        "req_1": {
            "module": "music.adsense.SearchCgiService",
            "method": "DoSearchForQmicMusic",
            "param": {
                "search_type": 0,
                "query": keyword,
                "page_num": page,
                "num_per_page": limit
            }
        }
    });
    if let Ok(resp) = musicu_signed(&payload, None) {
        let code = resp
            .pointer("/req_1/code")
            .and_then(|c| c.as_i64())
            .unwrap_or(-1);
        if code == 0 {
            if let Some(list) = resp
                .pointer("/req_1/data/body/song/list")
                .and_then(|v| v.as_array())
            {
                let out: Vec<QqSong> = list.iter().filter_map(song_from_search_json).collect();
                if !out.is_empty() {
                    return Ok(out);
                }
            }
            last_err = crate::i18n::pick(
                format!("{last_err}，签名通道无歌曲数据"),
                format!("{last_err}, signed channel returned no songs"),
            );
        } else {
            last_err = crate::i18n::pick(
                format!("{last_err}，签名通道 code {code}"),
                format!("{last_err}, signed channel code {code}"),
            );
        }
    } else {
        last_err = crate::i18n::pick(
            format!("{last_err}，签名通道请求失败"),
            format!("{last_err}, signed channel request failed"),
        );
    }
    Err(crate::i18n::pick(
        format!("QQ 音乐搜索失败: {last_err}"),
        format!("QQ Music search failed: {last_err}"),
    ))
}

// ---------- 歌单搜索 & 链接解析（匿名可用） ----------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct QqPlaylistItem {
    pub id: i64,
    pub name: String,
    pub cover: String,
    pub song_count: i64,
    pub listen_num: i64,
    pub creator: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct QqPlaylistSearchResult {
    pub total: i64,
    pub playlists: Vec<QqPlaylistItem>,
}

/// 剥离 QQ 搜索返回的 <em> 高亮标签并解码常见 HTML 实体
fn clean_qq_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn parse_qq_playlist_item(p: &serde_json::Value) -> Option<QqPlaylistItem> {
    let id = p
        .get("dissid")
        .or_else(|| p.get("tid"))
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
        })
        .unwrap_or(0);
    let raw_name = p
        .get("dissname")
        .or_else(|| p.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let name = clean_qq_text(raw_name);
    if id <= 0 || name.is_empty() {
        return None;
    }
    let cover = p
        .get("imgurl")
        .or_else(|| p.get("picurl"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let song_count = p
        .get("song_count")
        .or_else(|| p.get("songnum"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let listen_num = p
        .get("listennum")
        .or_else(|| p.get("accessnum"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let creator = clean_qq_text(
        p.pointer("/creator/name")
            .or_else(|| p.get("creator_name"))
            .or_else(|| p.get("nick"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    );
    Some(QqPlaylistItem {
        id,
        name,
        cover,
        song_count,
        listen_num,
        creator,
    })
}

pub fn search_playlists(
    keyword: &str,
    limit: i64,
    page: i64,
) -> Result<QqPlaylistSearchResult, String> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Ok(QqPlaylistSearchResult {
            total: 0,
            playlists: vec![],
        });
    }
    let page_no = (page - 1).max(0);
    let url = format!(
        "https://c.y.qq.com/soso/fcgi-bin/client_music_search_songlist?page_no={page_no}&num_per_page={limit}&format=json&query={}&remoteplace=txt.yqq.playlist&inCharset=utf8&outCharset=utf-8",
        form_encode(keyword)
    );
    let mut last_err = match plain_get(&url, "https://y.qq.com/portal/search.html") {
        Err(e) => e,
        Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
            Err(e) => crate::i18n::pick(
                format!("歌单搜索解析失败: {e}"),
                format!("Playlist search parse failed: {e}"),
            ),
            Ok(resp) => {
                if resp.get("code").and_then(|c| c.as_i64()) == Some(0) {
                    let list = resp
                        .pointer("/data/list")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let total = resp
                        .pointer("/data/sum")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(list.len() as i64);
                    let playlists = list.iter().filter_map(parse_qq_playlist_item).collect();
                    return Ok(QqPlaylistSearchResult { total, playlists });
                }
                let c = resp.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
                crate::i18n::pick(
                    format!("歌单搜索无数据（code {c}）"),
                    format!("Playlist search returned no data (code {c})"),
                )
            }
        },
    };

    // 备用通道：签名 SearchCgiService（search_type = 3 对应歌单）
    let payload = serde_json::json!({
        "comm": {"ct": 19, "cv": 1859},
        "req_1": {
            "module": "music.adsense.SearchCgiService",
            "method": "DoSearchForQmicMusic",
            "param": {
                "search_type": 3,
                "query": keyword,
                "page_num": page.max(1),
                "num_per_page": limit
            }
        }
    });
    if let Ok(resp) = musicu_signed(&payload, None) {
        let code = resp
            .pointer("/req_1/code")
            .and_then(|c| c.as_i64())
            .unwrap_or(-1);
        if code == 0 {
            let list = resp
                .pointer("/req_1/data/body/songlist/list")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let total = resp
                .pointer("/req_1/data/meta/sum")
                .and_then(|v| v.as_i64())
                .unwrap_or(list.len() as i64);
            let playlists: Vec<QqPlaylistItem> =
                list.iter().filter_map(parse_qq_playlist_item).collect();
            if !playlists.is_empty() || total == 0 {
                return Ok(QqPlaylistSearchResult { total, playlists });
            }
            last_err = crate::i18n::pick(
                format!("{last_err}，签名通道无歌单数据"),
                format!("{last_err}, signed channel returned no playlists"),
            );
        } else {
            last_err = crate::i18n::pick(
                format!("{last_err}，签名通道 code {code}"),
                format!("{last_err}, signed channel code {code}"),
            );
        }
    }
    Err(crate::i18n::pick(
        format!("QQ 音乐歌单搜索失败: {last_err}"),
        format!("QQ Music playlist search failed: {last_err}"),
    ))
}

fn extract_playlist_id_from_url(url: &str) -> Option<i64> {
    let re_path = regex::Regex::new(r"(?i)y\.qq\.com/[^\s]*?/playlist/(\d{4,})").ok()?;
    if let Some(cap) = re_path.captures(url) {
        return cap.get(1)?.as_str().parse::<i64>().ok().filter(|&id| id > 0);
    }
    let re_param =
        regex::Regex::new(r"(?i)y\.qq\.com[^\s]*?[?&#](?:id|tid|disstid)=(\d{4,})").ok()?;
    if let Some(cap) = re_param.captures(url) {
        return cap.get(1)?.as_str().parse::<i64>().ok().filter(|&id| id > 0);
    }
    None
}

/// 解析 QQ 音乐歌单链接/分享短链（如 y.qq.com/n/ryqq/playlist/xxx、taoge.html?id=xxx、c6.y.qq.com/base/fcgi-bin/u?__=xxx）
pub fn resolve_playlist_id(input: &str) -> Result<Option<i64>, String> {
    let s = input.trim();
    if s.is_empty() {
        return Ok(None);
    }
    if let Some(id) = extract_playlist_id_from_url(s) {
        return Ok(Some(id));
    }
    if let Ok(re_short) = regex::Regex::new(
        r#"(?i)(?:https?://)?(?:c6\.)?y\.qq\.com/[^\s"'<>()（）【】《》「」。，,]+"#,
    ) {
        if let Some(m) = re_short.find(s) {
            let raw = m.as_str();
            let short_url = if raw.to_ascii_lowercase().starts_with("http") {
                raw.to_string()
            } else {
                format!("https://{raw}")
            };
            let resp = http_agent()
                .get(&short_url)
                .set("User-Agent", UA)
                .set("Referer", "https://y.qq.com/")
                .timeout(TIMEOUT)
                .call()
                .map_err(|e| {
                    format!(
                        "{}: {e}",
                        crate::i18n::pick("QQ 歌单短链解析失败", "Failed to resolve QQ playlist link")
                    )
                })?;
            let final_url = resp.get_url().to_string();
            if let Some(id) = extract_playlist_id_from_url(&final_url) {
                return Ok(Some(id));
            }
            if let Ok(body) = resp.into_string() {
                if let Some(id) = extract_playlist_id_from_url(&body) {
                    return Ok(Some(id));
                }
            }
            return Err(crate::i18n::pick(
                "未在该 QQ 音乐链接中找到歌单 ID",
                "No playlist ID found in this QQ Music link",
            )
            .to_string());
        }
    }
    Ok(None)
}

#[cfg(test)]
mod playlist_search_tests {
    use super::*;

    #[test]
    fn clean_qq_text_strips_highlight_tags_and_entities() {
        assert_eq!(
            clean_qq_text("<em>周杰伦</em> &amp; 方文山 &#39;精选&#39; "),
            "周杰伦 & 方文山 '精选'"
        );
    }

    #[test]
    fn resolve_playlist_id_extracts_standard_qq_urls() {
        assert_eq!(
            resolve_playlist_id("https://y.qq.com/n/ryqq/playlist/883456789").unwrap(),
            Some(883456789)
        );
        assert_eq!(
            resolve_playlist_id(
                "推荐给你：https://i.y.qq.com/n2/m/share/details/taoge.html?platform=11&id=74561234"
            )
            .unwrap(),
            Some(74561234)
        );
        assert_eq!(resolve_playlist_id("纯音乐 助眠").unwrap(), None);
    }

    #[test]
    fn live_search_playlists_and_detail() {
        let res = search_playlists("周杰伦", 10, 1).expect("qq search_playlists failed");
        assert!(!res.playlists.is_empty(), "expected non-empty qq playlists");
        let first = &res.playlists[0];
        let detail = super::public_playlist_tracks(first.id).expect("qq public_playlist_tracks failed");
        assert!(!detail.name.is_empty());
        assert!(!detail.songs.is_empty(), "expected songs in qq playlist {}", first.id);

        // 8019417290 首屏因失效曲只返回 99 条，验证仍能正确继续翻页拉全（>150 首）
        let big = super::public_playlist_tracks(8019417290)
            .expect("qq big public_playlist_tracks failed");
        assert!(
            big.songs.len() > 150,
            "expected >150 songs even when page 1 returns 99 items, got {}",
            big.songs.len()
        );
    }
}
