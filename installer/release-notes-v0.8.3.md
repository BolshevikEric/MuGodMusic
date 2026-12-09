# MuGodMusic v0.8.3

## v0.8.3 更新内容

### 外部音源脚本解析与自动切源兜底修复
- **拦截无效裸域名与假直链（修复 `403` 报错）**：当第三方音源脚本或上游解析接口返回缺少资源路径的空域名（如 `https://aqqmusic.tc.qq.com/`）、`403/404` 失效链接或返回 HTML/JSON 错误体时，自动识别并拒绝放行，避免误判成功而在后台下载阶段报错中断。
- **支持脚本音质降级与探活兜底**：外部音源脚本解析不再仅尝试单一最高音质，而是按映射后的候选音质队列自动降级试探并执行轻量级可用性探活；若当前脚本全部音质不可用，则自动衔接后续脚本或「策略 B 跨平台同曲匹配」（网易云/酷狗）继续播放。
- **修正 QQ 音乐脚本 `songmid` 字段映射**：修复传给 CeruMusic v3 音源脚本的 `songmid` 与 `strMediaMid` 混淆问题（此前误将 `media_mid` 写入 `songmid`），提升 QQ 源脚本兼容性。

### 播放与下载链路健壮性增强
- **预缓冲阶段下载失败即时恢复**：修复边下边播在预缓冲未开播阶段下载失败时因没有对应 `player://ended` 事件而未能即时触发失败上报与自动切歌的问题。
- **统一直链路径校验**：在 QQ 原源取链及引擎缓存入口同步增加资源路径合法性检查，避免异常根路径直链进入下载队列。

---

不知道该下载哪个文件？请查看：[下载文件选择指南](https://github.com/BolshevikEric/MuGodMusic/blob/main/DOWNLOAD.md) | [Download Guide (English)](https://github.com/BolshevikEric/MuGodMusic/blob/main/DOWNLOAD.en.md)
