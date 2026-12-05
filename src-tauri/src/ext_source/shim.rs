//! JS 沙箱宿主机桥接原语与 CeruMusic v3 最小运行垫片。

use std::collections::HashMap;
use std::io::{Read, Write};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use flate2::read::{DeflateDecoder, GzDecoder, ZlibDecoder};
use flate2::write::{DeflateEncoder, GzEncoder, ZlibEncoder};
use flate2::Compression;
use md5::{Digest as _, Md5};
use rand::RngCore;
use sha1::Sha1;
use sha2::{Sha256, Sha512};

/// 由 Rust 执行同步 HTTP(S) 请求并返回序列化后的 JSON 响应给 JS 沙箱
pub fn host_http_request(req_json: &str) -> String {
    match host_http_request_inner(req_json) {
        Ok(v) => v,
        Err(e) => serde_json::json!({
            "ok": false,
            "status": 0,
            "error": e,
            "headers": {},
            "bodyText": "",
        })
        .to_string(),
    }
}

fn host_http_request_inner(req_json: &str) -> Result<String, String> {
    let val: serde_json::Value =
        serde_json::from_str(req_json).map_err(|e| format!("无效请求参数: {e}"))?;
    let url = val
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "缺少请求 URL".to_string())?;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("仅允许 http:// 或 https:// 请求".to_string());
    }
    let method = val
        .get("method")
        .and_then(|v| v.as_str())
        .unwrap_or("GET")
        .to_ascii_uppercase();
    let timeout_ms = val
        .get("timeoutMs")
        .and_then(|v| v.as_u64())
        .unwrap_or(10_000)
        .clamp(1_000, 20_000);
    let headers_map: HashMap<String, String> = val
        .get("headers")
        .and_then(|v| v.as_object())
        .map(|obj| {
            obj.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                .collect()
        })
        .unwrap_or_default();
    let body_text = val.get("body").and_then(|v| v.as_str()).map(|s| s.to_string());

    let resp_res = crate::net::with_retry_raw(|| {
        let mut req = crate::net::shared_agent()
            .request(&method, url)
            .timeout(Duration::from_millis(timeout_ms));
        for (k, v) in &headers_map {
            // 禁止覆盖 Host/Content-Length 导致协议错乱
            if !k.eq_ignore_ascii_case("content-length") {
                req = req.set(k, v);
            }
        }
        if let Some(ref b) = body_text {
            req.send_string(b)
        } else {
            req.call()
        }
    });

    let resp = match resp_res {
        Ok(r) => r,
        Err(ureq::Error::Status(_code, r)) => r,
        Err(e) => return Err(crate::net::sanitize_err(&e)),
    };

    let status = resp.status();
    let mut resp_headers = serde_json::Map::new();
    for name in resp.headers_names() {
        if let Some(hv) = resp.header(&name) {
            resp_headers.insert(name.to_ascii_lowercase(), serde_json::Value::String(hv.to_string()));
        }
    }
    // 限制单次插件 API 响应最多读取 4 MiB，防恶意大包 OOM
    let mut reader = resp.into_reader().take(4 * 1024 * 1024);
    let mut raw = Vec::new();
    reader
        .read_to_end(&mut raw)
        .map_err(|e| format!("读取响应体失败: {e}"))?;
    let body_str = String::from_utf8_lossy(&raw).into_owned();

    Ok(serde_json::json!({
        "ok": (200..300).contains(&status),
        "status": status,
        "headers": resp_headers,
        "bodyText": body_str,
    })
    .to_string())
}

pub fn host_hash(alg: &str, data_b64: &str) -> Result<String, String> {
    let data = B64.decode(data_b64).map_err(|e| format!("base64 error: {e}"))?;
    let out: Vec<u8> = match alg.to_ascii_lowercase().as_str() {
        "md5" => Md5::digest(&data).to_vec(),
        "sha1" => Sha1::digest(&data).to_vec(),
        "sha256" => Sha256::digest(&data).to_vec(),
        "sha512" => Sha512::digest(&data).to_vec(),
        other => return Err(format!("不支持的哈希算法: {other}")),
    };
    Ok(B64.encode(out))
}

pub fn host_hmac(alg: &str, key_b64: &str, data_b64: &str) -> Result<String, String> {
    let key = B64.decode(key_b64).map_err(|e| format!("key base64 error: {e}"))?;
    let data = B64.decode(data_b64).map_err(|e| format!("data base64 error: {e}"))?;
    let block_size = 64usize;
    let hash_bytes = |input: &[u8]| -> Result<Vec<u8>, String> {
        match alg.to_ascii_lowercase().as_str() {
            "md5" => Ok(Md5::digest(input).to_vec()),
            "sha1" => Ok(Sha1::digest(input).to_vec()),
            "sha256" => Ok(Sha256::digest(input).to_vec()),
            other => Err(format!("不支持的 HMAC 算法: {other}")),
        }
    };
    let mut norm_key = if key.len() > block_size {
        hash_bytes(&key)?
    } else {
        key
    };
    norm_key.resize(block_size, 0);
    let mut o_pad = vec![0x5cu8; block_size];
    let mut i_pad = vec![0x36u8; block_size];
    for i in 0..block_size {
        o_pad[i] ^= norm_key[i];
        i_pad[i] ^= norm_key[i];
    }
    i_pad.extend_from_slice(&data);
    let inner = hash_bytes(&i_pad)?;
    o_pad.extend_from_slice(&inner);
    let outer = hash_bytes(&o_pad)?;
    Ok(B64.encode(outer))
}

pub fn host_random_bytes(len: usize) -> String {
    let len = len.clamp(0, 65536);
    let mut buf = vec![0u8; len];
    rand::thread_rng().fill_bytes(&mut buf);
    B64.encode(buf)
}

pub fn host_zlib(mode: &str, data_b64: &str) -> Result<String, String> {
    let data = B64.decode(data_b64).map_err(|e| format!("base64 error: {e}"))?;
    let mut out = Vec::new();
    match mode {
        "inflate" => {
            // Node zlib.inflate 接收 zlib-wrapped 流；若失败兼容 raw deflate
            let mut d = ZlibDecoder::new(&data[..]);
            if d.read_to_end(&mut out).is_err() {
                out.clear();
                let mut d2 = DeflateDecoder::new(&data[..]);
                d2.read_to_end(&mut out).map_err(|e| format!("inflate error: {e}"))?;
            }
        }
        "inflateRaw" => {
            let mut d = DeflateDecoder::new(&data[..]);
            d.read_to_end(&mut out).map_err(|e| format!("inflateRaw error: {e}"))?;
        }
        "gunzip" => {
            let mut d = GzDecoder::new(&data[..]);
            d.read_to_end(&mut out).map_err(|e| format!("gunzip error: {e}"))?;
        }
        "deflate" => {
            let mut enc = ZlibEncoder::new(&mut out, Compression::default());
            enc.write_all(&data).map_err(|e| format!("deflate write: {e}"))?;
            enc.finish().map_err(|e| format!("deflate finish: {e}"))?;
        }
        "deflateRaw" => {
            let mut enc = DeflateEncoder::new(&mut out, Compression::default());
            enc.write_all(&data).map_err(|e| format!("deflateRaw write: {e}"))?;
            enc.finish().map_err(|e| format!("deflateRaw finish: {e}"))?;
        }
        "gzip" => {
            let mut enc = GzEncoder::new(&mut out, Compression::default());
            enc.write_all(&data).map_err(|e| format!("gzip write: {e}"))?;
            enc.finish().map_err(|e| format!("gzip finish: {e}"))?;
        }
        other => return Err(format!("不支持的压缩模式: {other}")),
    }
    Ok(B64.encode(out))
}

/// 注入沙箱内的完整 JS 垫片：Web 基础 API、CeruHost 内置模块与 `ctx` 工厂
pub const SHIM_JS: &str = r##"
(function(global) {
  "use strict";
  global.exports = {};
  global.module = { exports: global.exports };
  if (typeof global.console === "undefined") {
    global.console = {
      log: function() {},
      info: function() {},
      warn: function() {},
      error: function() {},
      debug: function() {}
    };
  }

  // ---------- 轻量定时器队列（由 Rust 事件循环推进） ----------
  let __timerSeq = 1;
  const __timers = new Map();
  global.setTimeout = function(fn, delay) {
    const id = __timerSeq++;
    const args = Array.prototype.slice.call(arguments, 2);
    __timers.set(id, {
      fn: typeof fn === "function" ? fn : function() {},
      args: args,
      due: Date.now() + Math.max(0, Number(delay) || 0)
    });
    return id;
  };
  global.clearTimeout = function(id) {
    __timers.delete(id);
  };
  global.setInterval = function(fn, delay) {
    // 最小化兼容：只调度单次避免常驻死循环，足够支持超时/防抖逻辑
    return global.setTimeout(fn, delay);
  };
  global.clearInterval = global.clearTimeout;
  global.__hostDrainTimers = function() {
    const now = Date.now();
    let fired = 0;
    const dueIds = [];
    for (const [id, t] of __timers.entries()) {
      if (t.due <= now) dueIds.push(id);
    }
    for (const id of dueIds) {
      const t = __timers.get(id);
      if (!t) continue;
      __timers.delete(id);
      try { t.fn.apply(null, t.args); } catch (_) {}
      fired++;
    }
    return { fired: fired, remaining: __timers.size };
  };

  // ---------- UTF-8 TextEncoder / TextDecoder & Base64 ----------
  class TextEncoderPoly {
    encode(str) {
      str = String(str ?? "");
      const out = [];
      for (let i = 0; i < str.length; i++) {
        let code = str.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < str.length) {
          const next = str.charCodeAt(i + 1);
          if (next >= 0xDC00 && next <= 0xDFFF) {
            code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00);
            i++;
          }
        }
        if (code < 0x80) out.push(code);
        else if (code < 0x800) out.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
        else if (code < 0x10000) out.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
        else out.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
      }
      return new Uint8Array(out);
    }
  }
  class TextDecoderPoly {
    decode(input) {
      if (!input) return "";
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input.buffer || input);
      let res = "";
      for (let i = 0; i < bytes.length;) {
        const b0 = bytes[i++];
        if (b0 < 0x80) { res += String.fromCharCode(b0); }
        else if ((b0 & 0xE0) === 0xC0 && i < bytes.length) {
          const b1 = bytes[i++];
          res += String.fromCharCode(((b0 & 0x1F) << 6) | (b1 & 0x3F));
        } else if ((b0 & 0xF0) === 0xE0 && i + 1 < bytes.length) {
          const b1 = bytes[i++], b2 = bytes[i++];
          res += String.fromCharCode(((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F));
        } else if ((b0 & 0xF8) === 0xF0 && i + 2 < bytes.length) {
          const b1 = bytes[i++], b2 = bytes[i++], b3 = bytes[i++];
          let cp = ((b0 & 0x07) << 18) | ((b1 & 0x3F) << 12) | ((b2 & 0x3F) << 6) | (b3 & 0x3F);
          cp -= 0x10000;
          res += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
        } else {
          res += "\uFFFD";
        }
      }
      return res;
    }
  }
  if (typeof global.TextEncoder === "undefined") global.TextEncoder = TextEncoderPoly;
  if (typeof global.TextDecoder === "undefined") global.TextDecoder = TextDecoderPoly;

  const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function bytesToBase64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63] +
             (i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : "=") +
             (i + 2 < bytes.length ? B64_CHARS[n & 63] : "=");
    }
    return out;
  }
  function base64ToBytes(str) {
    str = String(str || "").replace(/[\r\n\s]/g, "").replace(/-/g, "+").replace(/_/g, "/");
    while (str.length % 4 !== 0) str += "=";
    const out = [];
    for (let i = 0; i < str.length; i += 4) {
      const c1 = B64_CHARS.indexOf(str[i]), c2 = B64_CHARS.indexOf(str[i + 1]);
      const p3 = str[i + 2], p4 = str[i + 3];
      const c3 = p3 === "=" ? 0 : B64_CHARS.indexOf(p3);
      const c4 = p4 === "=" ? 0 : B64_CHARS.indexOf(p4);
      const n = (c1 << 18) | (c2 << 12) | (c3 << 6) | c4;
      out.push((n >> 16) & 255);
      if (p3 !== "=") out.push((n >> 8) & 255);
      if (p4 !== "=") out.push(n & 255);
    }
    return new Uint8Array(out);
  }
  function bytesToHex(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return s;
  }
  function toUint8Array(data, enc) {
    if (data == null) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (Array.isArray(data)) return new Uint8Array(data);
    const s = String(data);
    const e = String(enc || "utf8").toLowerCase();
    if (e === "base64") return base64ToBytes(s);
    if (e === "hex") {
      const arr = [];
      for (let i = 0; i + 1 < s.length; i += 2) arr.push(parseInt(s.slice(i, i + 2), 16) || 0);
      return new Uint8Array(arr);
    }
    return new TextEncoderPoly().encode(s);
  }
  function encodeBytesToOutput(bytes, enc) {
    if (!enc) return bytes;
    const e = String(enc).toLowerCase();
    if (e === "hex") return bytesToHex(bytes);
    if (e === "base64") return bytesToBase64(bytes);
    if (e === "utf8" || e === "utf-8") return new TextDecoderPoly().decode(bytes);
    return bytesToHex(bytes);
  }

  // ---------- URLSearchParams & URL ----------
  class URLSearchParamsPoly {
    constructor(init) {
      this._pairs = [];
      if (typeof init === "string") {
        const s = init.startsWith("?") ? init.slice(1) : init;
        if (s) {
          for (const part of s.split("&")) {
            if (!part) continue;
            const eq = part.indexOf("=");
            const k = decodeURIComponent((eq >= 0 ? part.slice(0, eq) : part).replace(/\+/g, " "));
            const v = eq >= 0 ? decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")) : "";
            this._pairs.push([k, v]);
          }
        }
      } else if (init && typeof init === "object") {
        if (Array.isArray(init)) {
          for (const [k, v] of init) this._pairs.push([String(k), String(v)]);
        } else if (typeof init.entries === "function") {
          for (const [k, v] of init.entries()) this._pairs.push([String(k), String(v)]);
        } else {
          for (const k of Object.keys(init)) {
            if (init[k] !== undefined) this._pairs.push([k, String(init[k])]);
          }
        }
      }
    }
    append(k, v) { this._pairs.push([String(k), String(v)]); }
    delete(k) { k = String(k); this._pairs = this._pairs.filter((p) => p[0] !== k); }
    get(k) { k = String(k); const p = this._pairs.find((x) => x[0] === k); return p ? p[1] : null; }
    getAll(k) { k = String(k); return this._pairs.filter((x) => x[0] === k).map((x) => x[1]); }
    has(k) { k = String(k); return this._pairs.some((x) => x[0] === k); }
    set(k, v) {
      k = String(k); v = String(v);
      let replaced = false;
      const next = [];
      for (const p of this._pairs) {
        if (p[0] === k) {
          if (!replaced) { next.push([k, v]); replaced = true; }
        } else next.push(p);
      }
      if (!replaced) next.push([k, v]);
      this._pairs = next;
    }
    entries() { return this._pairs[Symbol.iterator](); }
    [Symbol.iterator]() { return this._pairs[Symbol.iterator](); }
    toString() {
      return this._pairs.map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
    }
  }
  class URLPoly {
    constructor(input, base) {
      let raw = String(input || "").trim();
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) && base) {
        const b = new URLPoly(base);
        if (raw.startsWith("//")) raw = b.protocol + raw;
        else if (raw.startsWith("/")) raw = b.origin + raw;
        else {
          const dir = b.pathname.replace(/[^/]*$/, "");
          raw = b.origin + dir + raw;
        }
      }
      const m = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/(?:([^:@\/?#]+)(?::([^@\/?#]*))?@)?(\[[^\]]+\]|[^:\/?#]+)(?::(\d+))?([^?#]*)(\?[^#]*)?(#.*)?$/);
      if (!m) throw new TypeError("Invalid URL: " + input);
      this.protocol = m[1].toLowerCase();
      this.username = m[2] || "";
      this.password = m[3] || "";
      this.hostname = m[4];
      this.port = m[5] || "";
      this.host = this.port ? (this.hostname + ":" + this.port) : this.hostname;
      this.origin = this.protocol + "//" + this.host;
      this.pathname = m[6] || "/";
      this._hash = m[8] || "";
      this.searchParams = new URLSearchParamsPoly(m[7] || "");
    }
    get search() {
      const s = this.searchParams.toString();
      return s ? ("?" + s) : "";
    }
    set search(v) { this.searchParams = new URLSearchParamsPoly(v); }
    get hash() { return this._hash; }
    set hash(v) { this._hash = v ? (String(v).startsWith("#") ? String(v) : "#" + v) : ""; }
    get href() {
      const auth = this.username ? (this.username + (this.password ? ":" + this.password : "") + "@") : "";
      return this.protocol + "//" + auth + this.host + this.pathname + this.search + this._hash;
    }
    toString() { return this.href; }
  }
  if (typeof global.URLSearchParams === "undefined") global.URLSearchParams = URLSearchParamsPoly;
  if (typeof global.URL === "undefined") global.URL = URLPoly;

  // ---------- AbortController ----------
  class AbortSignalPoly {
    constructor() { this.aborted = false; this.reason = undefined; this._listeners = []; }
    addEventListener(type, fn) { if (type === "abort" && typeof fn === "function") this._listeners.push(fn); }
    removeEventListener(type, fn) { if (type === "abort") this._listeners = this._listeners.filter((x) => x !== fn); }
    throwIfAborted() { if (this.aborted) throw (this.reason || new Error("Aborted")); }
  }
  class AbortControllerPoly {
    constructor() { this.signal = new AbortSignalPoly(); }
    abort(reason) {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      this.signal.reason = reason || new Error("Aborted");
      for (const fn of this.signal._listeners.slice()) {
        try { fn(); } catch (_) {}
      }
    }
  }
  if (typeof global.AbortController === "undefined") global.AbortController = AbortControllerPoly;
  if (typeof global.AbortSignal === "undefined") global.AbortSignal = AbortSignalPoly;

  // ---------- @ceru/crypto, @ceru/compression, @ceru/encoding ----------
  function makeHashObj(alg, keyBytes) {
    let chunks = [];
    const api = {
      update(data, enc) {
        chunks.push(toUint8Array(data, enc));
        return api;
      },
      digest(outEnc) {
        let total = 0;
        for (const c of chunks) total += c.length;
        const merged = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { merged.set(c, off); off += c.length; }
        const dataB64 = bytesToBase64(merged);
        const resB64 = keyBytes
          ? global.__rustHmac(alg, bytesToBase64(keyBytes), dataB64)
          : global.__rustHash(alg, dataB64);
        return encodeBytesToOutput(base64ToBytes(resB64), outEnc);
      }
    };
    return api;
  }

  const ceruCrypto = {
    createHash: (alg) => makeHashObj(alg, null),
    createHmac: (alg, key, keyEnc) => makeHashObj(alg, toUint8Array(key, keyEnc)),
    randomBytes: (n) => base64ToBytes(global.__rustRandomBytes(Number(n) || 0)),
  };

  function runZlib(mode, data, cb) {
    try {
      const b64 = bytesToBase64(toUint8Array(data));
      const out = base64ToBytes(global.__rustZlib(mode, b64));
      if (typeof cb === "function") cb(null, out);
      return out;
    } catch (err) {
      if (typeof cb === "function") { cb(err); return; }
      throw err;
    }
  }
  const ceruCompression = {
    inflate: (d, cb) => runZlib("inflate", d, cb),
    inflateSync: (d) => runZlib("inflate", d),
    inflateRaw: (d, cb) => runZlib("inflateRaw", d, cb),
    inflateRawSync: (d) => runZlib("inflateRaw", d),
    gunzip: (d, cb) => runZlib("gunzip", d, cb),
    gunzipSync: (d) => runZlib("gunzip", d),
    deflate: (d, cb) => runZlib("deflate", d, cb),
    deflateSync: (d) => runZlib("deflate", d),
    deflateRaw: (d, cb) => runZlib("deflateRaw", d, cb),
    deflateRawSync: (d) => runZlib("deflateRaw", d),
    gzip: (d, cb) => runZlib("gzip", d, cb),
    gzipSync: (d) => runZlib("gzip", d),
  };

  const ceruEncoding = {
    encode: (data, enc) => encodeBytesToOutput(toUint8Array(data), enc || "utf8"),
    decode: (data, enc) => toUint8Array(data, enc || "utf8"),
    utf8ToBytes: (s) => new TextEncoderPoly().encode(s),
    bytesToUtf8: (b) => new TextDecoderPoly().decode(toUint8Array(b)),
    base64Encode: (d) => bytesToBase64(toUint8Array(d)),
    base64Decode: (s) => base64ToBytes(s),
    hexEncode: (d) => bytesToHex(toUint8Array(d)),
    hexDecode: (s) => toUint8Array(s, "hex"),
  };

  global.__ceruRequire = function(id) {
    if (id === "@ceru/crypto") return ceruCrypto;
    if (id === "@ceru/compression") return ceruCompression;
    if (id === "@ceru/encoding") return ceruEncoding;
    throw new Error("Unsupported host module: " + id);
  };

  // ---------- Host HTTP & Context 工厂 ----------
  global.__hostProviders = Object.create(null);
  global.__hostCapturedUpdate = null;

  function doHostHttp(req, blockUpdates) {
    const url = String(req.url || "");
    if (blockUpdates && /checkUpdate=/i.test(url)) {
      return { ok: false, status: 204, statusCode: 204, headers: {}, body: null };
    }
    const payload = JSON.stringify({
      url: url,
      method: req.method || "GET",
      headers: req.headers || {},
      body: req.body !== undefined ? String(req.body) : undefined,
      timeoutMs: req.timeoutMs || req.timeout || 10000
    });
    const raw = JSON.parse(global.__rustHttpRequest(payload));
    if (raw.error && !raw.status) {
      throw new Error(raw.error);
    }
    let parsed = raw.bodyText;
    if (req.responseType !== "text" && typeof raw.bodyText === "string") {
      try {
        parsed = JSON.parse(raw.bodyText);
      } catch (_) {}
    }
    return {
      ok: !!raw.ok,
      status: raw.status || 0,
      statusCode: raw.status || 0,
      headers: raw.headers || {},
      body: parsed
    };
  }

  global.__buildCeruCtx = function(manifestObj, configObj, options) {
    const opts = options || {};
    const cfg = Object.assign({}, (manifestObj && manifestObj.config) || {}, configObj || {});
    const blockUpdates = !opts.allowUpdateCheck;

    const httpRequest = async function(req) {
      return doHostHttp(req || {}, blockUpdates);
    };
    const httpCreate = function(baseOpts) {
      const bOpts = baseOpts || {};
      const request = async function(address, input) {
        const inp = input || {};
        const u = new URLPoly(address, bOpts.baseURL);
        if (inp.query) {
          for (const k of Object.keys(inp.query)) {
            const v = inp.query[k];
            u.searchParams.delete(k);
            const list = Array.isArray(v) ? v : [v];
            for (const item of list) {
              if (item != null) u.searchParams.append(k, String(item));
            }
          }
        }
        const hdrs = Object.assign({}, bOpts.headers || {}, inp.headers || {});
        let body = inp.body;
        if (inp.json !== undefined) {
          body = JSON.stringify(inp.json);
          if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
            hdrs["Content-Type"] = "application/json";
          }
        } else if (inp.form) {
          body = new URLSearchParamsPoly(inp.form).toString();
          if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
            hdrs["Content-Type"] = "application/x-www-form-urlencoded";
          }
        }
        const res = await httpRequest({
          url: u.href,
          method: (inp.method || "GET").toUpperCase(),
          headers: hdrs,
          body: body,
          responseType: inp.responseType,
          timeoutMs: inp.timeoutMs
        });
        const response = { status: res.status, headers: res.headers, data: res.body };
        if (inp.throwHttpErrors !== false && (res.status < 200 || res.status >= 300)) {
          const err = new Error(u.origin + " returned HTTP " + res.status);
          err.status = res.status;
          err.response = response;
          throw err;
        }
        return response;
      };
      return {
        request: request,
        authorize: async function() {},
        get: async function(a, i) { return (await request(a, Object.assign({}, i, { method: "GET" }))).data; },
        post: async function(a, i) { return (await request(a, Object.assign({}, i, { method: "POST" }))).data; }
      };
    };

    const configProxy = Object.assign({}, cfg, {
      get: async function() { return Object.assign({}, cfg); },
      onChange: function() { return function() {}; }
    });

    const noop = function() { return function() {}; };
    return {
      plugin: {
        id: (manifestObj && manifestObj.id) || "",
        version: (manifestObj && manifestObj.version) || "0.0.0",
        manifest: manifestObj || {}
      },
      config: configProxy,
      request: async function(url, reqOpts) {
        const ro = reqOpts || {};
        return doHostHttp({
          url: url,
          method: ro.method || "GET",
          headers: ro.headers || {},
          body: ro.body,
          timeoutMs: ro.timeout || ro.timeoutMs || 10000
        }, blockUpdates);
      },
      http: {
        request: httpRequest,
        create: httpCreate
      },
      permissions: {
        query: async function() { return { status: "granted" }; },
        request: async function() { return { status: "granted" }; }
      },
      providers: {
        register: function(id, impl) {
          global.__hostProviders[id] = impl;
          return function() { delete global.__hostProviders[id]; };
        }
      },
      actions: { register: function() { return noop; } },
      lyricConverters: { register: function() { return noop; } },
      playlistImporters: { register: function() { return noop; } },
      effects: { add: function() {} },
      lifecycle: {
        onIdle: noop, onLocaleChange: noop, onThemeChange: noop,
        onUpdate: noop, onConfigChange: noop, onPermissionChange: noop
      },
      playback: {
        failure: function(info) {
          return Object.assign({ ok: false }, info || {});
        }
      },
      ui: {
        toast: async function() {},
        playlistImport: { open: async function() {} },
        pluginUpdate: {
          request: async function(u) {
            if (!blockUpdates && u && u.version && u.url) {
              global.__hostCapturedUpdate = {
                version: String(u.version),
                url: String(u.url),
                notes: u.notes ? String(u.notes) : ""
              };
            }
          }
        }
      },
      log: {
        debug: function() {},
        info: function() {},
        warn: function() {},
        error: function() {}
      }
    };
  };
})(globalThis);
"##;
