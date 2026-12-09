//! 外部音源脚本引擎（CeruMusic v3 插件脚本兼容层与自动更新校验）。

pub mod runtime;
pub mod shim;

use std::collections::HashMap;
use std::io::Read;
use std::time::Duration;

use md5::{Digest as _, Md5};
use serde::{Deserialize, Serialize};

use runtime::Sandbox;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDecl {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub qualities: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScriptManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(default)]
    pub manifest_version: u32,
    #[serde(default)]
    pub providers: Vec<ProviderDecl>,
    #[serde(default)]
    pub config: serde_json::Value,
    #[serde(default)]
    pub config_keys: Vec<String>,
    #[serde(default)]
    pub has_share_module: bool,
    #[serde(default)]
    pub has_activate: bool,
    #[serde(default)]
    pub script_md5: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScriptUpdateInfo {
    pub version: String,
    pub url: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResolveReq {
    /// "netease" | "qq" | "kugou"（或直接传 "wy" | "tx" | "kg"）
    pub platform: String,
    pub song_id: String,
    #[serde(default)]
    pub media_mid: String,
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    /// 本项目音质档位（如 "standard" | "high" | "lossless" | "hires" | "master"）
    #[serde(default)]
    pub quality: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResolveOut {
    pub url: String,
    pub headers: HashMap<String, String>,
    pub quality: String,
    pub provider: String,
}

/// 本项目平台 -> CeruMusic 插件平台标识
pub fn to_ceru_source(platform: &str) -> &str {
    match platform {
        "netease" => "wy",
        "qq" => "tx",
        "kugou" => "kg",
        other => other,
    }
}

/// 将本项目音质偏好映射为 CeruMusic 插件音质候选队列（按匹配与降级顺序列出）
pub fn map_quality_candidates(internal_quality: &str, declared: &[String]) -> Vec<String> {
    let raw_ladder: &[&str] = match internal_quality {
        "master" | "jymaster" | "viper_tape" => &[
            "master",
            "atmos_plus",
            "atmos",
            "hires",
            "flac24bit",
            "flac",
            "320k",
            "128k",
        ],
        "atmos" | "atmos_2" | "sky" | "viper_atmos" => {
            &["atmos_plus", "atmos", "hires", "flac24bit", "flac", "320k", "128k"]
        }
        "hires" | "jyeffect" | "viper_clear" => &["hires", "flac24bit", "flac", "320k", "128k"],
        "lossless" | "sq" => &["flac", "flac24bit", "320k", "128k"],
        "high" | "exhigh" | "higher" => &["320k", "128k"],
        "standard" => &["128k"],
        other => {
            if declared.iter().any(|q| q == other) {
                return vec![other.to_string()];
            }
            &["320k", "flac", "128k"]
        }
    };
    if declared.is_empty() {
        return raw_ladder.iter().map(|s| (*s).to_string()).collect();
    }
    let filtered: Vec<String> = raw_ladder
        .iter()
        .filter(|q| declared.iter().any(|d| d == **q))
        .map(|s| (*s).to_string())
        .collect();
    if filtered.is_empty() {
        vec![declared[0].clone()]
    } else {
        filtered
    }
}

/// 计算脚本文本的 MD5（用于内容一致性与导入检测）
pub fn md5_hex(text: &str) -> String {
    let digest = Md5::digest(text.as_bytes());
    hex::encode(digest)
}

/// 解析脚本中的 `exports.manifest` 并校验基本合法性
pub fn parse_manifest(code: &str) -> Result<ScriptManifest, String> {
    let sb = Sandbox::new(Duration::from_secs(6))?;
    sb.eval_script(code, Duration::from_secs(5))?;
    let meta = sb.eval_json(
        r#"{
          manifest: (exports && exports.manifest) || (module && module.exports && module.exports.manifest) || null,
          hasShareModule: !!(exports && exports.modules && typeof exports.modules["share.resolve"] === "function"),
          hasActivate: !!(exports && typeof exports.activate === "function")
        }"#,
        Duration::from_secs(2),
    )?;

    let m = meta
        .get("manifest")
        .filter(|v| v.is_object())
        .ok_or_else(|| "脚本缺少 exports.manifest（仅支持 CeruMusic v3 插件脚本）".to_string())?;

    let id = m
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "脚本 manifest.id 不能为空".to_string())?
        .to_string();
    let name = m
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&id)
        .to_string();
    let version = m
        .get("version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("0.0.0")
        .to_string();
    let author = m
        .get("author")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let description = m
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let homepage = m
        .get("homepage")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let manifest_version = m
        .get("manifestVersion")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;

    let mut providers = Vec::new();
    if let Some(arr) = m.pointer("/provides/providers").and_then(|v| v.as_array()) {
        for p in arr {
            if let Some(pid) = p.get("id").and_then(|v| v.as_str()) {
                let pname = p.get("name").and_then(|v| v.as_str()).unwrap_or(pid).to_string();
                let qualities = p
                    .get("qualities")
                    .and_then(|v| v.as_array())
                    .map(|qs| {
                        qs.iter()
                            .filter_map(|x| x.as_str().map(ToString::to_string))
                            .collect()
                    })
                    .unwrap_or_default();
                providers.push(ProviderDecl {
                    id: pid.to_string(),
                    name: pname,
                    qualities,
                });
            }
        }
    }

    let config = m
        .get("config")
        .cloned()
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    let config_keys = m
        .pointer("/entry/share/configKeys")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default();

    let has_share_module = meta
        .get("hasShareModule")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let has_activate = meta
        .get("hasActivate")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !has_share_module && !has_activate {
        return Err("脚本未导出 exports.activate 或 share.resolve 模块".to_string());
    }

    Ok(ScriptManifest {
        id,
        name,
        version,
        author,
        description,
        homepage,
        manifest_version,
        providers,
        config,
        config_keys,
        has_share_module,
        has_activate,
        script_md5: md5_hex(code),
    })
}

/// 校验并返回合并后的运行时配置 JSON 字符串（override 优先于 manifest.config）
fn merged_config_json(manifest: &ScriptManifest, override_json: &str) -> serde_json::Value {
    let mut base = manifest
        .config
        .as_object()
        .cloned()
        .unwrap_or_default();
    if let Ok(serde_json::Value::Object(ov)) = serde_json::from_str::<serde_json::Value>(override_json) {
        for (k, v) in ov {
            base.insert(k, v);
        }
    }
    serde_json::Value::Object(base)
}

/// 使用单个脚本解析播放直链（优先 `share.resolve`，不支持或失败时回落 `activate` + `tracks.resolve`）
pub fn resolve_url(
    code: &str,
    config_override_json: &str,
    req: &ScriptResolveReq,
) -> Result<ScriptResolveOut, String> {
    resolve_url_with_probe(code, config_override_json, req, |_| Ok(()))
}

/// 解析播放直链并对命中结果执行轻量级 HTTP 可下载性探活，
/// 防止脚本返回空路径域名或 403/404 假链接误导调度器跳过后续兜底源。
pub fn resolve_playable_url(
    code: &str,
    config_override_json: &str,
    req: &ScriptResolveReq,
) -> Result<ScriptResolveOut, String> {
    resolve_url_with_probe(code, config_override_json, req, |out| {
        crate::net::probe_media_url(&out.url, Some(&out.headers), Duration::from_secs(5))
    })
}

fn resolve_url_with_probe<F>(
    code: &str,
    config_override_json: &str,
    req: &ScriptResolveReq,
    mut validate: F,
) -> Result<ScriptResolveOut, String>
where
    F: FnMut(&ScriptResolveOut) -> Result<(), String>,
{
    let manifest = parse_manifest(code)?;
    let ceru_source = to_ceru_source(&req.platform).to_string();
    let declared_qualities = manifest
        .providers
        .iter()
        .find(|p| p.id == ceru_source)
        .map(|p| p.qualities.as_slice())
        .unwrap_or(&[]);

    if !manifest.providers.is_empty() && !manifest.providers.iter().any(|p| p.id == ceru_source) {
        return Err(format!("脚本「{}」不支持平台 {ceru_source}", manifest.name));
    }

    let mut qualities = map_quality_candidates(&req.quality, declared_qualities);
    if qualities.is_empty() {
        qualities.push("320k".to_string());
    }
    qualities.truncate(3);

    let cfg_val = merged_config_json(&manifest, config_override_json);
    let manifest_json = serde_json::json!({
        "id": manifest.id,
        "name": manifest.name,
        "version": manifest.version,
        "manifestVersion": manifest.manifest_version,
        "config": cfg_val,
        "provides": { "providers": manifest.providers }
    });

    let sb = Sandbox::new(Duration::from_secs(20))?;
    sb.eval_script(code, Duration::from_secs(5))?;

    let media_mid_val = if req.media_mid.is_empty() {
        req.song_id.as_str()
    } else {
        req.media_mid.as_str()
    };
    let hash_val = if !req.hash.is_empty() {
        req.hash.as_str()
    } else if ceru_source == "kg" {
        req.song_id.as_str()
    } else {
        ""
    };
    let music_info = serde_json::json!({
        "id": req.song_id,
        "songmid": req.song_id,
        "strMediaMid": media_mid_val,
        "mediaMid": req.media_mid,
        "hash": hash_val,
        "name": req.title,
        "singer": req.artist,
        "albumName": req.album
    });

    let mut last_err = String::new();

    // 路径 1：轻量级 share.resolve（单曲直链最快速，不初始化冗余列表/歌词/导入器逻辑）
    if manifest.has_share_module {
        for target_quality in &qualities {
            let script_body = format!(
                r#"
                if (!globalThis.__rustmusicShareResolver) {{
                  var m = {manifest_json};
                  var cfg = {cfg_val};
                  var ctx = globalThis.__buildCeruCtx(m, cfg, {{ allowUpdateCheck: false }});
                  var shareFactory = exports.modules["share.resolve"];
                  var resolver = await shareFactory(ctx);
                  if (!resolver || typeof resolver.musicUrl !== "function") {{
                    throw new Error("share.resolve 未提供 musicUrl");
                  }}
                  globalThis.__rustmusicShareResolver = resolver;
                }}
                var url = await globalThis.__rustmusicShareResolver.musicUrl({source}, {info}, {quality});
                return typeof url === "string" ? {{ url: url, headers: {{}} }} : url;
                "#,
                manifest_json = manifest_json,
                cfg_val = cfg_val,
                source = serde_json::to_string(&ceru_source).unwrap(),
                info = music_info,
                quality = serde_json::to_string(target_quality).unwrap(),
            );
            match sb.run_async_json(&script_body, Duration::from_secs(10)) {
                Ok(val) => match extract_resolved_url(&val, target_quality, &ceru_source) {
                    Ok(out) => match validate(&out) {
                        Ok(()) => return Ok(out),
                        Err(e) => last_err = e,
                    },
                    Err(e) => last_err = e,
                },
                Err(e) => last_err = e,
            }
        }
    }

    // 路径 2：完整插件激活 activate(ctx) -> provider.tracks.resolve(...)
    if manifest.has_activate {
        for target_quality in &qualities {
            let script_body = format!(
                r#"
                if (!globalThis.__rustmusicActivated) {{
                  var m = {manifest_json};
                  var cfg = {cfg_val};
                  var ctx = globalThis.__buildCeruCtx(m, cfg, {{ allowUpdateCheck: false }});
                  await exports.activate(ctx);
                  globalThis.__rustmusicActivated = true;
                }}
                var prov = globalThis.__hostProviders[{source}];
                if (!prov || !prov.tracks || typeof prov.tracks.resolve !== "function") {{
                  throw new Error("脚本未注册音源解析器: " + {source});
                }}
                var resRef = {{
                  pluginId: {plugin_id},
                  providerId: {source},
                  kind: "track",
                  id: {song_id},
                  data: {info}
                }};
                var op = {{ id: "rustmusic-resolve-" + Date.now(), userIntent: true, signal: new AbortController().signal }};
                return await prov.tracks.resolve(resRef, {quality}, op);
                "#,
                manifest_json = manifest_json,
                cfg_val = cfg_val,
                plugin_id = serde_json::to_string(&manifest.id).unwrap(),
                source = serde_json::to_string(&ceru_source).unwrap(),
                song_id = serde_json::to_string(&req.song_id).unwrap(),
                info = music_info,
                quality = serde_json::to_string(target_quality).unwrap(),
            );
            match sb.run_async_json(&script_body, Duration::from_secs(12)) {
                Ok(val) => match extract_resolved_url(&val, target_quality, &ceru_source) {
                    Ok(out) => match validate(&out) {
                        Ok(()) => return Ok(out),
                        Err(e) => last_err = e,
                    },
                    Err(e) => last_err = e,
                },
                Err(e) => last_err = e,
            }
        }
    }

    Err(if last_err.is_empty() {
        "脚本未返回有效的音频直链".to_string()
    } else {
        last_err
    })
}

fn extract_resolved_url(
    val: &serde_json::Value,
    quality: &str,
    provider: &str,
) -> Result<ScriptResolveOut, String> {
    if val.get("ok").and_then(|b| b.as_bool()) == Some(false) {
        let msg = val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("脚本未能返回有效播放链接");
        return Err(msg.to_string());
    }
    let raw_url = val
        .as_str()
        .or_else(|| val.get("url").and_then(|u| u.as_str()))
        .or_else(|| val.pointer("/data/url").and_then(|u| u.as_str()))
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .ok_or_else(|| {
            val.get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("脚本未能返回有效播放链接")
                .to_string()
        })?;
    if !crate::net::is_valid_media_url(raw_url) {
        return Err(crate::i18n::pick(
            "脚本返回的音频直链无效（缺少资源路径）",
            "Script returned an invalid audio URL (missing resource path)",
        )
        .to_string());
    }
    let url = raw_url.to_string();

    let mut headers = HashMap::new();
    if let Some(obj) = val.get("headers").and_then(|h| h.as_object()) {
        for (k, v) in obj {
            if let Some(sv) = v.as_str() {
                headers.insert(k.clone(), sv.to_string());
            }
        }
    }
    let actual_q = val
        .get("quality")
        .and_then(|q| q.as_str())
        .unwrap_or(quality)
        .to_string();
    Ok(ScriptResolveOut {
        url,
        headers,
        quality: actual_q,
        provider: provider.to_string(),
    })
}

/// 触发脚本内置的更新检查（监听 `ctx.ui.pluginUpdate.request`）
pub fn check_builtin_update(
    code: &str,
    config_override_json: &str,
) -> Result<Option<ScriptUpdateInfo>, String> {
    let manifest = parse_manifest(code)?;
    if !manifest.has_activate {
        return Ok(None);
    }
    let cfg_val = merged_config_json(&manifest, config_override_json);
    let manifest_json = serde_json::json!({
        "id": manifest.id,
        "name": manifest.name,
        "version": manifest.version,
        "manifestVersion": manifest.manifest_version,
        "config": cfg_val,
        "provides": { "providers": manifest.providers }
    });

    let sb = Sandbox::new(Duration::from_secs(12))?;
    sb.eval_script(code, Duration::from_secs(5))?;
    let body = format!(
        r#"
        var ctx = globalThis.__buildCeruCtx({manifest_json}, {cfg_val}, {{ allowUpdateCheck: true }});
        await exports.activate(ctx);
        return true;
        "#
    );
    sb.run_async_json(&body, Duration::from_secs(8))?;
    // 等待非 await 启动的后台 checkUpdate 完成（参考脚本中使用 `void checkUpdate(ctx, config)`）
    sb.drain_background(
        Duration::from_secs(6),
        "globalThis.__hostCapturedUpdate !== null",
    );

    let captured = sb.eval_json("globalThis.__hostCapturedUpdate", Duration::from_secs(1))?;
    if captured.is_object() {
        let info: ScriptUpdateInfo =
            serde_json::from_value(captured).map_err(|e| format!("解析更新载荷失败: {e}"))?;
        if !info.url.is_empty() && !info.version.is_empty() {
            return Ok(Some(info));
        }
    }
    Ok(None)
}

/// 从 URL 下载音源脚本文本（限制最大 16 MiB），返回源码文本
pub fn fetch_script_text(url: &str) -> Result<String, String> {
    let u = url.trim();
    if !u.starts_with("http://") && !u.starts_with("https://") {
        return Err("脚本地址必须以 http:// 或 https:// 开头".to_string());
    }
    let resp = crate::net::with_retry(|| {
        crate::net::shared_agent()
            .get(u)
            .set("User-Agent", "MuGodMusic/0.8")
            .timeout(Duration::from_secs(20))
            .call()
    })
    .map_err(|e| format!("下载脚本失败: {e}"))?;

    let mut raw = Vec::new();
    resp.into_reader()
        .take(16 * 1024 * 1024)
        .read_to_end(&mut raw)
        .map_err(|e| format!("读取脚本内容失败: {e}"))?;
    String::from_utf8(raw).map_err(|e| format!("脚本非 UTF-8 编码: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOCK_CERU_SCRIPT: &str = r#"
    exports.manifest = {
      manifestVersion: 3,
      id: "test.mock-source",
      name: "测试音源",
      version: "1.0.0",
      author: "tester",
      config: {
        apiUrl: "https://example.com/api",
        apiKey: "demo-key"
      },
      provides: {
        providers: [
          { id: "wy", name: "网易云", qualities: ["128k", "320k", "flac"] },
          { id: "tx", name: "QQ音乐", qualities: ["128k", "320k"] }
        ]
      }
    };
    exports.package = { formatVersion: 2, syntax: "js", signature: null };
    exports.activate = async function(ctx) {
      const crypto = globalThis.__ceruRequire("@ceru/crypto");
      const comp = globalThis.__ceruRequire("@ceru/compression");
      const hash = crypto.createHash("md5").update("hello").digest("hex");
      const compressed = comp.deflateSync("rustmusic");
      const back = new TextDecoder().decode(comp.inflateSync(compressed));
      if (hash.length !== 32 || back !== "rustmusic") {
        throw new Error("crypto/compression failed");
      }
      ctx.providers.register("wy", {
        tracks: {
          resolve: async (ref, quality) => ({
            ok: true,
            url: "https://cdn.example.com/" + ref.id + "/" + quality + ".mp3",
            headers: { "X-Test": ctx.config.apiKey }
          })
        }
      });
      await ctx.ui.pluginUpdate.request({
        version: "1.1.0",
        url: "https://example.com/update.js",
        notes: "bug fixes"
      });
    };
    exports.modules = {
      "share.resolve": async function(ctx) {
        return {
          async musicUrl(source, info, quality) {
            return "https://share.example.com/" + source + "/" + info.id + "/" + quality + ".flac";
          }
        };
      }
    };
    "#;

    #[test]
    fn parse_and_resolve_mock_ceru_v3() {
        let m = parse_manifest(MOCK_CERU_SCRIPT).expect("parse manifest");
        assert_eq!(m.id, "test.mock-source");
        assert_eq!(m.version, "1.0.0");
        assert!(m.has_share_module);
        assert!(m.has_activate);
        assert_eq!(m.providers.len(), 2);

        let res = resolve_url(
            MOCK_CERU_SCRIPT,
            r#"{"apiKey":"custom-k"}"#,
            &ScriptResolveReq {
                platform: "netease".into(),
                song_id: "12345".into(),
                media_mid: String::new(),
                hash: String::new(),
                title: "Test".into(),
                artist: "Artist".into(),
                album: String::new(),
                quality: "lossless".into(),
            },
        )
        .expect("resolve via share.resolve");
        assert_eq!(res.url, "https://share.example.com/wy/12345/flac.flac");

        // 移除 share.resolve 时自动走 activate + @ceru/crypto/@ceru/compression + tracks.resolve
        let act_only = MOCK_CERU_SCRIPT.replace("exports.modules", "exports._ignoredModules");
        let res2 = resolve_url(
            &act_only,
            r#"{"apiKey":"override-key"}"#,
            &ScriptResolveReq {
                platform: "netease".into(),
                song_id: "9988".into(),
                media_mid: String::new(),
                hash: String::new(),
                title: "Test".into(),
                artist: "Artist".into(),
                album: String::new(),
                quality: "high".into(),
            },
        )
        .expect("resolve via activate");
        assert_eq!(res2.url, "https://cdn.example.com/9988/320k.mp3");
        assert_eq!(res2.headers.get("X-Test").map(String::as_str), Some("override-key"));

        let upd = check_builtin_update(MOCK_CERU_SCRIPT, "{}")
            .expect("check update")
            .expect("should capture update");
        assert_eq!(upd.version, "1.1.0");
        assert_eq!(upd.url, "https://example.com/update.js");
    }

    #[test]
    fn rejects_bare_host_url_and_falls_back_quality_and_maps_qq_songmid() {
        let script = r#"
        exports.manifest = {
          manifestVersion: 3,
          id: "test.fallback-quality",
          name: "降级测试",
          version: "1.0.0",
          provides: {
            providers: [{ id: "tx", name: "QQ音乐", qualities: ["320k", "128k"] }]
          }
        };
        exports.modules = {
          "share.resolve": async function() {
            return {
              async musicUrl(source, info, quality) {
                if (info.songmid !== "003WBGyS2xXbY5" || info.strMediaMid !== "002RA7SW3cz7EK") {
                  throw new Error("bad mapping: " + JSON.stringify(info));
                }
                if (quality === "320k") {
                  return "https://aqqmusic.tc.qq.com/";
                }
                return "https://aqqmusic.tc.qq.com/M500" + info.songmid + ".mp3?vkey=ok";
              }
            };
          }
        };
        "#;

        let out = resolve_url(
            script,
            "{}",
            &ScriptResolveReq {
                platform: "qq".into(),
                song_id: "003WBGyS2xXbY5".into(),
                media_mid: "002RA7SW3cz7EK".into(),
                hash: String::new(),
                title: "异梦".into(),
                artist: "陈奕迅".into(),
                album: String::new(),
                quality: "high".into(),
            },
        )
        .expect("should fall back from bare host 320k to valid 128k");
        assert_eq!(out.quality, "128k");
        assert!(out.url.contains("/M500003WBGyS2xXbY5.mp3"));

        // 全部档位均返回裸域名时必须拒绝
        let always_bare = script.replace(
            r#"return "https://aqqmusic.tc.qq.com/M500" + info.songmid + ".mp3?vkey=ok";"#,
            r#"return "https://aqqmusic.tc.qq.com/";"#,
        );
        let err = resolve_url(
            &always_bare,
            "{}",
            &ScriptResolveReq {
                platform: "qq".into(),
                song_id: "003WBGyS2xXbY5".into(),
                media_mid: "002RA7SW3cz7EK".into(),
                hash: String::new(),
                title: "异梦".into(),
                artist: "陈奕迅".into(),
                album: String::new(),
                quality: "high".into(),
            },
        )
        .expect_err("bare host URL must be rejected");
        assert!(err.contains("直链无效") || err.contains("invalid audio URL"), "unexpected err: {err}");
    }

    #[test]
    fn parse_real_user_script_if_present() {
        let p = r"C:\Users\admin\.gemini\antigravity\brain\7cdfff2a-d1ab-4223-9039-f0327e05daf2\.user_uploaded\media_1796456026093_375d0d10.js";
        if let Ok(code) = std::fs::read_to_string(p) {
            let m = parse_manifest(&code).expect("parse real script manifest");
            assert_eq!(m.id, "local.linglan-source");
            assert!(m.has_share_module);
            assert!(m.has_activate);
            assert!(m.providers.iter().any(|x| x.id == "wy"));
            assert!(m.providers.iter().any(|x| x.id == "tx"));
            assert!(m.providers.iter().any(|x| x.id == "kg"));
        }
    }
}
