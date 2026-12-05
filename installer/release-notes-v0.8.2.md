# MuGodMusic v0.8.2

## v0.8.2 更新内容

### 网易云自动切源与换源容错修复
- **拦截网易云试听流自动切源**：未登录或无 VIP 权益播放网易云 VIP 曲目时，接口会下发带有 `freeTrialInfo` 的 30s/45s 试听流；现已精准识别并拒绝将该试听流误判为完整可播放源，自动进入「策略 B 跨平台匹配」或「音源脚本」解析播放（免费完整曲目不受影响）。
- **单曲受限不再阻断后续播放**：修正未登录条件下单曲无可用替代源时的报错分类，避免误触发整条队列停播，混有 VIP 单曲的列表可继续自动跳过并播放后续免费歌曲。
- **补充专辑 VIP 标识**：网易云搜索、榜单及歌单详情界面统一识别 `fee === 1` 与付费数字专辑 `fee === 4`。

### 应用内更新器抗限流修复与缓存优化
- **修复检查更新 `GitHub 返回状态 403`**：当 `api.github.com` 遭遇匿名/共享出口 IP 限流（403/429）时，更新器自动切换至 GitHub Release 网页重定向与 `expanded_assets` 免限流通道，并精确探测安装包字节数、SHA-256 摘要及 `.sig` Ed25519 签名链。
- **缓存键保留音质标识**：改进 `sanitize_cache_token` 字符过滤规则，确保中文音质标签（如 `"标准"` / `"极高"`）独立生成缓存键而不冲突，同时继续彻底屏蔽 Windows 非法文件名字符（避免 `os error 123`）。

---

不知道该下载哪个文件？请查看：[下载文件选择指南](https://github.com/BolshevikEric/MuGodMusic/blob/main/DOWNLOAD.md) | [Download Guide (English)](https://github.com/BolshevikEric/MuGodMusic/blob/main/DOWNLOAD.en.md)
