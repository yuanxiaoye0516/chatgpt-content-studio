# 候选工具审计、架构选型、覆盖边界与平台条款风险说明

> 审计日期：2026-12-01（独立验证：通过 GitHub API / raw 源码直读核实存在性、许可证、最近提交、权限与核心源码）

---

## 一、ChatGPT 对话同步与导出候选工具审计

| 候选项目 | 存在性与维护（实测） | 许可证 | 技术原理与权限边界 | 优势 | 不可直接套用的缺口 |
|---|---|---|---|---|---|
| **`benthamite/chatgpt-sync`** | ✅ 存在（2026-10 建仓，2026-11-15 更新，`master` 16 文件） | **MIT** | MV3 Chrome 扩展 + 本地 Python 监听 (`127.0.0.1:8765`) + 本地 Git。通过浏览器内 `fetch('/api/auth/session')` 获取短时 bearer，Cookie 留在浏览器 | 增量比对 `update_time`、覆盖普通+归档+项目区 (`gizmos/snorlax`)、批量 checkpoint (`BATCH=5`)、429 `wakefulSleep`、支持官方导出 `import` | 仅面向 macOS/Linux (`~/.config` / plist / 无 `.py` 后缀)；自动 `git add -A` 有误提交风险；无隐私隔离/密钥脱敏；未接入 Agent Bridge 轮询 |
| **`pinguarmy/ai-chat-exporter`** | ✅ 存在（2026-06 建仓，2026-12-01 更新，540 文件，33★） | **MIT** | TypeScript + WXT + React 扩展，支持 5 平台；包含 `recent-chatgpt` 定时导出与 `resolveChatGptActiveBranch` 分支校验 | 分支防环/缺父校验严谨、`share-redaction.ts` 脱敏清晰、不落盘 token | 依赖重（WXT/React/30+ devDeps，需 `npm ci` 构建）；定时任务走 `chrome.downloads` 单散文件，缺本地档案库与项目区列表抓取；无法直接联动本地内容管线 |
| **`thekester/chatgpt-export`** | ✅ 存在（2026-09 建仓，2026-10-24 更新，116 文件，51★） | **MIT** | 无依赖 JS 扩展 + Python `build.py`；支持 Markdown/HTML/JEX/ZIP | 极佳的 `ChatGPT-Account-ID` 多工作区回退与项目区 DOM+API 双重收集 | 纯手动弹窗导出，无后台定时增量/重启补同步；内置**删除远端对话**能力（`DELETE` / `PATCH is_visible:false`）及 `<all_urls>` 可选权限，不适合无人值守自动化 |
| **ChatGPT 官方导出 (`Settings -> Data controls -> Export data`)** | ✅ 官方正式渠道 | OpenAI 条款允许 | 人工触发，数小时至数日发送 24 小时有效的 ZIP 下载链接，含 `conversations*.json` | **零 ToS 封禁风险**；包含部分生成图/上传附件 | 无法增量或定时自动触发；全量打包不可筛选；Team/Enterprise 关闭自助导出；临时对话与已删对话不含；语音原始流通常不完整 |

### 选型结论（Windows 低维护优先）
采用 **「`benthamite` 本地监听 + 浏览器原生增量同步架构」+「`pinguarmy` 活跃分支校验与脱敏」+「`thekester` 多工作区/项目区容错」+「官方导出 ZIP 零风险离线回填与去重」** 的零依赖 Windows Node 24 ESM + Unpacked MV3 扩展方案，并新增**强制隐私防火墙与显式创作授权闸门**。

---

## 二、内容制作 Skills 仓库独立审计

| 仓库 | 存在性与维护（实测） | 许可证 | 安全审计结论 | 复用方式 |
|---|---|---|---|---|
| **`social-media-skills/skills`** | ✅ 存在（468★，2026-10-15 更新，685 文件） | **MIT** | 纯 Markdown 技能文档 + `.sh` 打包脚本，无运行时依赖与凭据采集；`SECURITY.md` 明确禁止未经确认自动发布与编造数据 | 借鉴其 `atomize → adapt` 跨平台原生改写方法（禁止机械搬运，不启用其海外 WoopSocial 对接） |
| **`bozhouDev/video-skills-toolkit`** | ✅ 存在（172★，2026-07-27 更新，316 文件） | **MIT**（附带字体 OFL-1.1） | ⚠️ **安全注意**：`audio-to-subtitles/scripts/main.ts` 与 `r2.ts` 会向 **Cloudflare R2** 上传媒体并调用外部付费 API（火山引擎 AUC / MiniMax / ElevenLabs）。`content-remix/SKILL.md` 为安全纯文本规则 | **绝不运行其外部上传与付费脚本**；仅本地采用其 `content-remix` 原创边界与事实核验门禁 |
| **`SterlingChin/video-production-skills`** | ✅ 存在（7★，2026-09-20 更新，52 文件） | **MIT** | ✅ **本地安全**：纯 Python 3.9+ 与 `ffmpeg/ffprobe` 校验，不上传、不安装渲染器、不自动发布 | 重点吸收其 `video-scriptwriter` / `package.py` 的 **payoff + truth audit**、时长实测、SRT 边界与分辨率校验机制（落地为 `pipeline/verify_package.py`） |

---

## 三、7 项能力验证状态、无法覆盖范围与平台条款风险

### 1. 7 项能力核验矩阵
- **合成数据 + 真实本地 HTTP 进程验收（已实测全绿）**：
  1. **Windows 增量同步**：基于本地 `GET /api/state` `updateTime` 差值与 `contentSha256` 摘要，未变更会话跳过详情拉取。
  2. **手机对话同步**：Android/iOS 对话在服务端落库并进入 `/backend-api/conversations?order=updated`，并识别 `client_type` / `audio_transcription` 语音转写字段。
  3. **重启补同步**：扩展 `chrome.runtime.onStartup` + 15 分钟 `chrome.alarms` + 页面加载触发 + 本地 `checkpoints.json` `pendingResumeIds` 协同恢复。
  4. **长对话**：验证 36 轮 / >18k 字符深层 `mapping` 树，校验 `current_node` 主链、过滤废弃重生成分支并生成分块元数据。
  5. **项目区（Projects）**：遍历 `/backend-api/gizmos/snorlax/sidebar` 与 `/backend-api/gizmos/<gid>/conversations` 并保留 `gizmo_id` / `project_title`。
  6. **去重**：跨运行去重、标题重命名清理旧 Markdown 文件、以及扩展同步与官方 Export ZIP 跨来源去重。
  7. **断点续传**：每批 5 条实时落盘；遭遇 `429 Retry-After` 执行 `wakefulSleep`；遭遇 `502` 或中途中断后将未完成 ID 留存在 `checkpoints.json` 供下轮续传。
- **真实个人 ChatGPT 账号实机同步（未越权代测）**：
  - 遵循硬边界「登录态留在浏览器，不提取或共享 cookie/token，不绕过访问限制」与「真实对话仅限用户明确授权的创作素材」，本独立会话未读取用户真实浏览器配置，待用户加载未打包扩展并授权非隐私测试会话后按指南完成 1 轮实测。

### 2. 明确无法覆盖的范围
1. **临时对话（Temporary Chat）与已在服务端删除的对话**：ChatGPT 服务端不保留/不返回。
2. **浏览器完全关闭且无官方导出 ZIP 时的后台实时拉取**：因为禁止脱离浏览器提取持久化 Cookie/Token，必须依赖扩展所在 Chrome/Edge 运行（关闭期间产生的手机对话会在下次开机启动浏览器时由 `onStartup` 补齐）。
3. **Cloudflare Turnstile / 人机挑战拦截**：遇到挑战时扩展停止并提示用户手动在标签页完成登录验证，绝不尝试绕过。
4. **Canvas 独立历史正文与 Voice 原始语音流**：普通对话 JSON 仅包含工具调用或文字转写，不包含原始音频波形。
5. **未在白名单/含隐私命中的对话**：科研（RPL/AI4RPL）、医疗健康、私人/真影角色、含密钥对话默认被 `privacy_filter.mjs` 拦截，绝不进入内容生产管线。

### 3. OpenAI 平台条款（ToS）风险声明（工程判断，非法律意见）
- OpenAI Terms of Use 明确禁止未经 API 许可使用自动化或程序化方法对消费者网页服务（`chatgpt.com` / `/backend-api/*`）进行数据抓取、采集或提取（automated/programmatic data extraction）。
- **风险后果**：内部未公开接口可能随时改版失效；高频或异常请求可能触发 Cloudflare 429/Turnstile 或账号功能受限风险。
- **缓解与安全替代**：① 本扩展严格仅读用户本人已登录会话、单批 5 条、请求间隔 2000ms、遵守 `Retry-After`；② **如用户不愿承担非公开网页接口条款风险，可随时停用扩展增量同步，仅使用官方 `Settings -> Data controls -> Export data` ZIP 导入器（`node server/studio_cli.mjs import <export.zip>`），完全零 ToS 风险。**
