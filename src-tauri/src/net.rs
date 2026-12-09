//! 网络层公共辅助（issue#8-2）：传输级错误识别、用户可读文案与一次自动重试。
//!
//! 背景：系统代理 / 网络切换后，取链整链报错（原 issue 报告为 "API请求错误"）。
//! ureq 的传输级错误（DNS / 连接 / TLS 失败）多为瞬态——等待片刻重试一次
//! 即可自愈；连接池类 agent（QQ）在传输错误时由调用方重建后重试。

use std::collections::HashMap;
use std::io::Read;
use std::time::Duration;

use parking_lot::RwLock;

static SHARED_AGENT: RwLock<Option<ureq::Agent>> = RwLock::new(None);

fn build_shared_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(20))
        .build()
}

/// 进程级共享 HTTP 连接池（复用 TCP/TLS Keep-Alive，传输异常时自动重建）
pub fn shared_agent() -> ureq::Agent {
    if let Some(a) = SHARED_AGENT.read().as_ref() {
        return a.clone();
    }
    let mut w = SHARED_AGENT.write();
    w.get_or_insert_with(build_shared_agent).clone()
}

/// 丢弃旧连接池（网络/代理切换后下次请求重建）
pub fn rebuild_shared_agent() {
    *SHARED_AGENT.write() = None;
}

/// 是否传输级（网络层）错误——非 HTTP 状态码错误，重试有意义
pub fn is_transport_err(e: &ureq::Error) -> bool {
    matches!(e, ureq::Error::Transport(_))
}

/// 传输错误的用户可读文案（替代裸 ureq 英文文本）
pub fn transport_text() -> &'static str {
    crate::i18n::pick(
        "网络连接失败（请检查网络或代理设置后重试）",
        "Network connection failed (check network or proxy settings and retry)",
    )
}

/// 剥离错误信息里的 URL query 敏感参数（防止 Subsonic t/s/u、酷狗 token 泄露到日志/界面）
pub fn sanitize_err(e: &ureq::Error) -> String {
    let raw = e.to_string();
    if let Some(q) = raw.find('?') {
        let rest = &raw[q + 1..];
        if let Some(end) = rest.find(|c: char| c.is_whitespace() || c == ':' || c == ')' || c == '"') {
            return format!("{}?<redacted>{}", &raw[..q], &rest[end..]);
        }
        return format!("{}?<redacted>", &raw[..q]);
    }
    raw
}

/// 带一次传输级重试：`f` 每次调用须新建请求（不复用可疑连接）。
/// 首次传输错误 → 重建连接池并等 600ms 重试一次；仍失败返回友好文案。
pub fn with_retry<T>(mut f: impl FnMut() -> Result<T, ureq::Error>) -> Result<T, String> {
    match f() {
        Ok(v) => Ok(v),
        Err(e) if is_transport_err(&e) => {
            rebuild_shared_agent();
            std::thread::sleep(Duration::from_millis(600));
            f().map_err(|e2| {
                if is_transport_err(&e2) {
                    transport_text().to_string()
                } else {
                    sanitize_err(&e2)
                }
            })
        }
        Err(e) => Err(sanitize_err(&e)),
    }
}

/// 带一次传输级重试（保留原始 ureq::Error——HTTP 状态码错误携带的
/// 响应体需要被调用方读取时使用，如酷狗网关把错误 body 交给上层解析）
pub fn with_retry_raw<T>(mut f: impl FnMut() -> Result<T, ureq::Error>) -> Result<T, ureq::Error> {
    match f() {
        Ok(v) => Ok(v),
        Err(e) if is_transport_err(&e) => {
            rebuild_shared_agent();
            std::thread::sleep(Duration::from_millis(600));
            f()
        }
        Err(e) => Err(e),
    }
}

/// 校验音频直链是否包含有效的 HTTP(S) 协议头、主机名与非空资源路径。
/// 用于拦截上游解析异常拼出的裸域名（如 `https://aqqmusic.tc.qq.com/`）导致 CDN 403。
pub fn is_valid_media_url(url: &str) -> bool {
    let trimmed = url.trim();
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"));
    let Some(after_scheme) = rest else {
        return false;
    };
    let split_idx = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..split_idx];
    if authority.is_empty() || authority.chars().any(char::is_whitespace) {
        return false;
    }
    let tail = &after_scheme[split_idx..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = &tail[..path_end];
    !path.trim_matches('/').is_empty() && !trimmed.chars().any(char::is_whitespace)
}

fn send_probe_request(
    url: &str,
    headers: Option<&HashMap<String, String>>,
    timeout: Duration,
    with_range: bool,
) -> Result<ureq::Response, ureq::Error> {
    with_retry_raw(|| {
        let mut req = shared_agent().get(url).timeout(timeout);
        if with_range {
            req = req.set("Range", "bytes=0-63");
        }
        if let Some(hdrs) = headers {
            for (k, v) in hdrs {
                if !k.eq_ignore_ascii_case("content-length")
                    && !k.eq_ignore_ascii_case("host")
                    && (!with_range || !k.eq_ignore_ascii_case("range"))
                {
                    req = req.set(k, v);
                }
            }
        }
        req.call()
    })
}

/// 轻量级音频直链探活：校验路径合法性、确认无 403/404 等错误状态码，
/// 并拦截返回 HTML/JSON 错误体的假 200 响应。
pub fn probe_media_url(
    url: &str,
    headers: Option<&HashMap<String, String>>,
    timeout: Duration,
) -> Result<(), String> {
    if !is_valid_media_url(url) {
        return Err(crate::i18n::pick(
            "无效的音频直链（缺少文件路径）",
            "Invalid audio URL (missing resource path)",
        )
        .to_string());
    }

    let resp = match send_probe_request(url, headers, timeout, true) {
        Ok(r) => r,
        // 少数流媒体服务器不支持 Range 头而返回 405/416，降级为无 Range 请求读取响应头
        Err(ureq::Error::Status(405 | 416, _)) => {
            send_probe_request(url, headers, timeout, false).map_err(|e| {
                if is_transport_err(&e) {
                    transport_text().to_string()
                } else {
                    sanitize_err(&e)
                }
            })?
        }
        Err(e) => {
            return Err(if is_transport_err(&e) {
                transport_text().to_string()
            } else {
                sanitize_err(&e)
            });
        }
    };

    if let Some(ct) = resp.header("content-type") {
        let low = ct.to_ascii_lowercase();
        if low.contains("text/html")
            || low.contains("application/json")
            || low.contains("text/plain")
            || low.contains("application/xml")
            || low.contains("text/xml")
        {
            return Err(crate::i18n::pick(
                format!("音频链接返回非音频内容 ({ct})"),
                format!("Audio URL returned non-audio content ({ct})"),
            ));
        }
    }

    let mut head = [0u8; 64];
    let n = resp.into_reader().read(&mut head).unwrap_or(0);
    if n > 0 {
        let prefix = String::from_utf8_lossy(&head[..n]).trim_start().to_ascii_lowercase();
        if prefix.starts_with("<!doctype")
            || prefix.starts_with("<html")
            || prefix.starts_with("<head")
            || prefix.starts_with("{\"code\"")
            || prefix.starts_with("{\"err")
            || prefix.starts_with("{\"status\"")
        {
            return Err(crate::i18n::pick(
                "音频链接返回无效网页或错误响应",
                "Audio URL returned an invalid HTML or error payload",
            )
            .to_string());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_media_url_rejects_bare_hosts_and_accepts_media_paths() {
        assert!(!is_valid_media_url(""));
        assert!(!is_valid_media_url("https://aqqmusic.tc.qq.com/"));
        assert!(!is_valid_media_url("https://aqqmusic.tc.qq.com"));
        assert!(!is_valid_media_url("http://ws.stream.qqmusic.qq.com/?vkey=123"));
        assert!(!is_valid_media_url("ftp://example.com/song.mp3"));
        assert!(!is_valid_media_url("https:///song.mp3"));

        assert!(is_valid_media_url(
            "https://aqqmusic.tc.qq.com/M5000039MnYb0qxYhV.mp3?guid=1&vkey=abc"
        ));
        assert!(is_valid_media_url("https://example.com/stream?id=42"));
    }
}
