//! rquickjs 隔离沙箱生命周期管理与异步任务驱动。

use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Function, Runtime};

use super::shim;

pub struct Sandbox {
    rt: Runtime,
    ctx: Context,
    deadline: Rc<Cell<Instant>>,
}

impl Sandbox {
    pub fn new(timeout: Duration) -> Result<Self, String> {
        let rt = Runtime::new().map_err(|e| format!("初始化 JS 运行时失败: {e}"))?;
        // 单实例内存与栈深度限制，防止异常脚本导致内存暴涨或递归溢出
        rt.set_memory_limit(64 * 1024 * 1024);
        rt.set_max_stack_size(512 * 1024);

        let deadline = Rc::new(Cell::new(Instant::now() + timeout));
        let dl_clone = Rc::clone(&deadline);
        rt.set_interrupt_handler(Some(Box::new(move || Instant::now() >= dl_clone.get())));

        let ctx = Context::full(&rt).map_err(|e| format!("创建 JS 上下文失败: {e}"))?;
        ctx.with(|c| -> Result<(), String> {
            let globals = c.globals();
            globals
                .set(
                    "__rustHttpRequest",
                    Function::new(c.clone(), |req: String| shim::host_http_request(&req))
                        .map_err(|e| format!("注册 HTTP 桥接失败: {e}"))?,
                )
                .map_err(|e| format!("挂载 __rustHttpRequest 失败: {e}"))?;
            globals
                .set(
                    "__rustHash",
                    Function::new(c.clone(), |alg: String, b64: String| -> rquickjs::Result<String> {
                        shim::host_hash(&alg, &b64).map_err(|_| rquickjs::Error::Unknown)
                    })
                    .map_err(|e| format!("注册 Hash 桥接失败: {e}"))?,
                )
                .map_err(|e| format!("挂载 __rustHash 失败: {e}"))?;
            globals
                .set(
                    "__rustHmac",
                    Function::new(c.clone(), |alg: String, key: String, b64: String| -> rquickjs::Result<String> {
                        shim::host_hmac(&alg, &key, &b64).map_err(|_| rquickjs::Error::Unknown)
                    })
                    .map_err(|e| format!("注册 HMAC 桥接失败: {e}"))?,
                )
                .map_err(|e| format!("挂载 __rustHmac 失败: {e}"))?;
            globals
                .set(
                    "__rustRandomBytes",
                    Function::new(c.clone(), |len: usize| shim::host_random_bytes(len))
                        .map_err(|e| format!("注册随机数桥接失败: {e}"))?,
                )
                .map_err(|e| format!("挂载 __rustRandomBytes 失败: {e}"))?;
            globals
                .set(
                    "__rustZlib",
                    Function::new(c.clone(), |mode: String, b64: String| -> rquickjs::Result<String> {
                        shim::host_zlib(&mode, &b64).map_err(|_| rquickjs::Error::Unknown)
                    })
                    .map_err(|e| format!("注册压缩桥接失败: {e}"))?,
                )
                .map_err(|e| format!("挂载 __rustZlib 失败: {e}"))?;

            c.eval::<(), _>(shim::SHIM_JS)
                .catch(&c)
                .map_err(|e| format!("加载宿主机 JS 垫片失败: {e}"))?;
            Ok(())
        })?;

        Ok(Self { rt, ctx, deadline })
    }

    /// 重置脚本单次操作截止时间
    fn reset_deadline(&self, timeout: Duration) {
        self.deadline.set(Instant::now() + timeout);
    }

    /// 同步执行一段脚本并丢弃返回值（用于加载插件模块定义）
    pub fn eval_script(&self, code: &str, timeout: Duration) -> Result<(), String> {
        self.reset_deadline(timeout);
        self.ctx.with(|c| {
            c.eval::<(), _>(code)
                .catch(&c)
                .map_err(|e| format!("脚本执行异常: {e}"))
        })
    }

    /// 执行同步表达式并序列化为 JSON
    pub fn eval_json(&self, expr: &str, timeout: Duration) -> Result<serde_json::Value, String> {
        self.reset_deadline(timeout);
        let wrapped = format!("JSON.stringify((function() {{ return ({expr}); }})())");
        let text: String = self.ctx.with(|c| {
            c.eval::<String, _>(wrapped)
                .catch(&c)
                .map_err(|e| format!("求值失败: {e}"))
        })?;
        serde_json::from_str(&text).map_err(|e| format!("JSON 反序列化失败: {e}"))
    }

    /// 执行返回 Promise 或普通值的异步代码块，驱动事件循环与定时器直至结束或超时
    pub fn run_async_json(&self, async_body: &str, timeout: Duration) -> Result<serde_json::Value, String> {
        self.reset_deadline(timeout);
        let start = Instant::now();
        let wrapper = format!(
            r#"
            globalThis.__hostTaskState = {{ done: false, ok: false, value: null, error: "" }};
            Promise.resolve((async function() {{
                {async_body}
            }})()).then(
                function(v) {{
                    globalThis.__hostTaskState = {{ done: true, ok: true, value: v === undefined ? null : v, error: "" }};
                }},
                function(err) {{
                    var msg = (err && (err.message || String(err))) || "脚本执行失败";
                    globalThis.__hostTaskState = {{ done: true, ok: false, value: null, error: msg }};
                }}
            );
            "#
        );

        self.ctx.with(|c| {
            c.eval::<(), _>(wrapper)
                .catch(&c)
                .map_err(|e| format!("启动异步脚本任务失败: {e}"))
        })?;

        loop {
            let state_json: String = self.ctx.with(|c| {
                let _ = c.drain_jobs();
                c.eval::<String, _>(
                    r#"
                    (function() {
                      var t = globalThis.__hostDrainTimers();
                      var s = globalThis.__hostTaskState;
                      return JSON.stringify({
                        done: !!(s && s.done),
                        ok: !!(s && s.ok),
                        value: s ? s.value : null,
                        error: s ? s.error : "",
                        remainingTimers: t ? t.remaining : 0
                      });
                    })()
                    "#,
                )
                .catch(&c)
                .map_err(|e| format!("读取异步状态失败: {e}"))
            })?;

            let st: serde_json::Value =
                serde_json::from_str(&state_json).map_err(|e| format!("状态解析异常: {e}"))?;
            if st.get("done").and_then(|b| b.as_bool()).unwrap_or(false) {
                if st.get("ok").and_then(|b| b.as_bool()).unwrap_or(false) {
                    return Ok(st.get("value").cloned().unwrap_or(serde_json::Value::Null));
                }
                let err_msg = st
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("脚本返回错误");
                return Err(err_msg.to_string());
            }

            if start.elapsed() >= timeout {
                return Err("音源脚本响应超时".to_string());
            }
            if !self.rt.is_job_pending() {
                let rem = st
                    .get("remainingTimers")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                if rem == 0 {
                    return Err("音源脚本异步任务意外悬停".to_string());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }

    /// 排空沙箱内剩余短异步任务（例如 activate 中非 await 启动的 checkUpdate）
    pub fn drain_background(&self, timeout: Duration, stop_expr: &str) {
        self.reset_deadline(timeout);
        let start = Instant::now();
        while start.elapsed() < timeout {
            let status = self.ctx.with(|c| {
                let _ = c.drain_jobs();
                let code = format!(
                    r#"
                    (function() {{
                      var t = globalThis.__hostDrainTimers();
                      var hit = !!({stop_expr});
                      return JSON.stringify({{ hit: hit, rem: t ? t.remaining : 0 }});
                    }})()
                    "#
                );
                c.eval::<String, _>(code).ok()
            });
            let Some(json_str) = status else { return };
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) else {
                return;
            };
            if v.get("hit").and_then(|x| x.as_bool()).unwrap_or(false) {
                return;
            }
            if !self.rt.is_job_pending()
                && v.get("rem").and_then(|x| x.as_u64()).unwrap_or(0) == 0
            {
                return;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }
}
