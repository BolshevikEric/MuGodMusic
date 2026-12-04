//! 酷狗概念版（platform=lite）每日签到领 VIP 与权益查询。
//!
//! 流程对齐 KuGouMusicApi：
//! 1. `POST /youth/v2/report/listen_song`（听歌上报前置）
//! 2. `POST /youth/v1/recharge/receive_vip_listen_song`（领取 1 天概念版 VIP，`receive_day` 为次日日期）
//! 3. `POST /youth/v1/listen_song/upgrade_vip_reward`（时长升级奖励，非阻断）
//! 4. `GET https://kugouvip.kugou.com/v1/get_union_vip`（查联合 VIP 状态，非阻断）

use super::*;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KgCheckinResult {
    /// success | already_claimed | need_login | failed
    pub status: String,
    pub message: String,
    pub today: String,
    pub vip_expire: Option<String>,
}

/// 解析错误码：error_code / errcode
fn extract_error_code(v: &serde_json::Value) -> Option<i64> {
    v.get("error_code")
        .or_else(|| v.get("errcode"))
        .and_then(|x| {
            x.as_i64()
                .or_else(|| x.as_str().and_then(|s| s.trim().parse().ok()))
        })
}

fn extract_message(v: &serde_json::Value) -> String {
    v.get("error_msg")
        .or_else(|| v.get("errmsg"))
        .or_else(|| v.get("msg"))
        .or_else(|| v.get("message"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 1) 概念版听歌上报前置（`module/youth_listen_song.js`）
fn report_listen_song(token: &str, userid: &str) -> Result<(), String> {
    let extra = vec![
        ("clientver".into(), "10566".into()),
        ("token".into(), token.to_string()),
        ("userid".into(), userid.to_string()),
    ];
    let body = serde_json::json!({ "mixsongid": 666075191i64 });
    let _ = gateway_request(
        "https://gateway.kugou.com",
        true,
        "/youth/v2/report/listen_song",
        "",
        &extra,
        Some(&body),
        &[(
            "User-Agent",
            "Android13-1070-10566-201-0-ReportPlaySongToServerProtocol-wifi",
        )],
    )?;
    Ok(())
}

/// 2) 领取 1 天概念版 VIP（`module/youth_day_vip.js`）
fn receive_daily_vip(token: &str, userid: &str, receive_day: &str) -> Result<serde_json::Value, String> {
    let extra = vec![
        ("source_id".into(), "90139".into()),
        ("receive_day".into(), receive_day.to_string()),
        ("token".into(), token.to_string()),
        ("userid".into(), userid.to_string()),
    ];
    gateway_request(
        "https://gateway.kugou.com",
        true,
        "/youth/v1/recharge/receive_vip_listen_song",
        "",
        &extra,
        None,
        &[("Content-Type", "application/x-www-form-urlencoded")],
    )
}

/// 3) 听歌时长升级奖励（`module/youth_day_vip_upgrade.js`）
fn upgrade_reward(token: &str, userid: &str) -> Result<(), String> {
    let uid_num = userid.trim().parse::<i64>().unwrap_or(0);
    let extra = vec![
        ("kugouid".into(), uid_num.to_string()),
        ("ad_type".into(), "1".into()),
        ("token".into(), token.to_string()),
        ("userid".into(), userid.to_string()),
    ];
    let _ = gateway_request(
        "https://gateway.kugou.com",
        true,
        "/youth/v1/listen_song/upgrade_vip_reward",
        "",
        &extra,
        None,
        &[],
    )?;
    Ok(())
}

/// 4) 查询概念版联合 VIP 到期时间（`module/user_vip_detail.js`）
fn fetch_vip_expire(token: &str, userid: &str) -> Option<String> {
    let extra = vec![
        ("busi_type".into(), "concept".into()),
        ("token".into(), token.to_string()),
        ("userid".into(), userid.to_string()),
    ];
    let v = gateway_request(
        "https://kugouvip.kugou.com",
        false,
        "/v1/get_union_vip",
        "",
        &extra,
        None,
        &[],
    )
    .ok()?;
    let ts = find_expire_ts(v.get("data").unwrap_or(&v), 0)?;
    if ts <= 0 {
        return None;
    }
    let secs = if ts > 100_000_000_000 { ts / 1000 } else { ts };
    format_unix_local(secs)
}

fn find_expire_ts(node: &serde_json::Value, depth: usize) -> Option<i64> {
    if depth > 4 {
        return None;
    }
    match node {
        serde_json::Value::Object(map) => {
            for k in ["end_time", "expire_time", "vip_end_time", "endTime", "expireTime"] {
                if let Some(val) = map.get(k) {
                    let n = val
                        .as_i64()
                        .or_else(|| val.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                        .unwrap_or(0);
                    if n > 0 {
                        return Some(n);
                    }
                }
            }
            for child in map.values() {
                if let Some(hit) = find_expire_ts(child, depth + 1) {
                    return Some(hit);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for child in arr {
                if let Some(hit) = find_expire_ts(child, depth + 1) {
                    return Some(hit);
                }
            }
            None
        }
        _ => None,
    }
}

/// 简单日期格式化（将 unix 秒转为本地时区近似展示，Windows 用 GetLocalTime 算偏移）
fn format_unix_local(secs: i64) -> Option<String> {
    // 兜底：若只是展示用，按本地当前 UTC 偏移估算
    let offset_secs = local_utc_offset_secs();
    let local = secs + offset_secs;
    if local <= 0 {
        return None;
    }
    let days = local.div_euclid(86400);
    let rem = local.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    Some(format!("{y:04}-{m:02}-{d:02} {hh:02}:{mm:02}"))
}

/// Howard Hinnant 算法：自 1970-01-01 的天数转公历 (year, month, day)
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    (y, m as u32, d as u32)
}

#[cfg(windows)]
fn local_utc_offset_secs() -> i64 {
    // SYSTEMTIME + TIME_ZONE_INFORMATION 或直接对比 GetLocalTime 与 UTC
    use windows::Win32::System::SystemInformation::GetLocalTime;
    let st = unsafe { GetLocalTime() };
    let local_days = days_from_civil(st.wYear as i64, st.wMonth as u32, st.wDay as u32);
    let local_secs =
        local_days * 86400 + (st.wHour as i64) * 3600 + (st.wMinute as i64) * 60 + st.wSecond as i64;
    let utc_secs = now_secs() as i64;
    local_secs - utc_secs
}

#[cfg(not(windows))]
fn local_utc_offset_secs() -> i64 {
    8 * 3600
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = m as u64;
    let d = d as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

/// 兜底计算本地今日/次日日期（`yyyy-MM-dd`）
pub fn default_today_tomorrow() -> (String, String) {
    let offset = local_utc_offset_secs();
    let local_secs = (now_secs() as i64) + offset;
    let today_days = local_secs.div_euclid(86400);
    let (ty, tm, td) = civil_from_days(today_days);
    let (ny, nm, nd) = civil_from_days(today_days + 1);
    (
        format!("{ty:04}-{tm:02}-{td:02}"),
        format!("{ny:04}-{nm:02}-{nd:02}"),
    )
}

/// 执行概念版每日签到领 VIP（需处于 Lite 模式且已登录）。
pub fn claim_daily_vip(
    token: &str,
    userid: &str,
    today: Option<String>,
    tomorrow: Option<String>,
) -> Result<KgCheckinResult, String> {
    let (def_today, def_tomorrow) = default_today_tomorrow();
    let today = today.filter(|s| !s.trim().is_empty()).unwrap_or(def_today);
    let receive_day = tomorrow
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(def_tomorrow);

    if current_mode() != KgMode::Lite {
        return Ok(KgCheckinResult {
            status: "failed".into(),
            message: crate::i18n::pick(
                "每日签到仅支持酷狗概念版模式",
                "Daily check-in is only available in KuGou Lite mode",
            )
            .into(),
            today,
            vip_expire: None,
        });
    }

    if token.is_empty() || userid.is_empty() {
        return Ok(KgCheckinResult {
            status: "need_login".into(),
            message: crate::i18n::pick(
                "请先扫码登录酷狗概念版账号",
                "Please scan QR code to sign in to KuGou Lite first",
            )
            .into(),
            today,
            vip_expire: None,
        });
    }

    // 1) 听歌前置上报（失败不阻断后续领取）
    if let Err(e) = report_listen_song(token, userid) {
        eprintln!("[kugou-lite] 听歌上报前置失败（继续尝试领取）: {e}");
    }

    // 2) 领取每日 VIP
    let resp = match receive_daily_vip(token, userid, &receive_day) {
        Ok(v) => v,
        Err(e) => {
            return Ok(KgCheckinResult {
                status: "failed".into(),
                message: crate::i18n::pick(
                    format!("签到请求失败：{e}"),
                    format!("Check-in request failed: {e}"),
                ),
                today,
                vip_expire: None,
            });
        }
    };

    let err_code = extract_error_code(&resp);
    let status_flag = resp.get("status").and_then(|s| s.as_i64()).unwrap_or(-1);
    let raw_msg = extract_message(&resp);
    let lower = raw_msg.to_lowercase();

    let status = if raw_msg.contains("已领取")
        || raw_msg.contains("已经领取")
        || raw_msg.contains("重复领取")
        || lower.contains("already")
        || err_code == Some(131001)
    {
        "already_claimed"
    } else if raw_msg.contains("登录") || lower.contains("token") || err_code == Some(31001) {
        "need_login"
    } else if let Some(code) = err_code {
        if code == 0 { "success" } else { "failed" }
    } else if status_flag == 1 {
        "success"
    } else {
        "failed"
    };

    // 3) 升级奖励（仅成功或已领过时尝试，非阻断）
    if status == "success" || status == "already_claimed" {
        if let Err(e) = upgrade_reward(token, userid) {
            eprintln!("[kugou-lite] 升级奖励跳过: {e}");
        }
    }

    let vip_expire = if status == "success" || status == "already_claimed" {
        fetch_vip_expire(token, userid)
    } else {
        None
    };

    let message = match status {
        "success" => crate::i18n::pick(
            "已领取 1 天概念版 VIP（次日生效）",
            "Claimed 1-day KuGou Lite VIP (effective tomorrow)",
        )
        .into(),
        "already_claimed" => crate::i18n::pick(
            "今天已经签到领过了",
            "Already checked in today",
        )
        .into(),
        "need_login" => crate::i18n::pick(
            "酷狗概念版登录态已失效，请重新扫码登录",
            "KuGou Lite session expired; please sign in again",
        )
        .into(),
        _ => {
            if err_code == Some(304003) {
                crate::i18n::pick(
                    "领取日期不合法（服务端要求次日日期）",
                    "Invalid receive date (server requires tomorrow's date)",
                )
                .into()
            } else if !raw_msg.is_empty() {
                raw_msg
            } else if let Some(code) = err_code {
                crate::i18n::pick(
                    format!("签到失败（错误码 {code}）"),
                    format!("Check-in failed (code {code})"),
                )
            } else {
                crate::i18n::pick("签到失败，接口未返回原因", "Check-in failed").into()
            }
        }
    };

    Ok(KgCheckinResult {
        status: status.into(),
        message,
        today,
        vip_expire,
    })
}
