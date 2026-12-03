# ChatGPT Content Studio（本地对话增量同步与自动内容生产台）

> 定位：Windows 零依赖、本地优先的 ChatGPT 对话增量归档、隐私隔离防火墙、Agent Bridge 轮询衔接与自动内容生产成品台。

## 一、核心原则（硬边界）
1. **登录态留在浏览器**：Chrome/Edge 扩展仅在浏览器服务进程中读取当前登录态，绝不提取/落盘/上传 Cookie 或 Token。
2. **默认隐私隔离（Fail-Closed）**：科研（RPL/AI4RPL）、医疗健康、私人角色、含密钥凭据（`sk-`/`ghp_`/`ntn_`/JWT 等）与未授权对话默认隔离，绝不进创作队列、不外传外部模型。
3. **待审核停泊（不自动发布）**：所有产出文章、B站成片与封面均停留在 `review_queue/`，等待人工或 GPT 审核确认。
4. **绝不提交公共 Git**：`.gitignore` 强制排除 `data/`、`review_queue/`、`logs/`、`*.zip`、`*.mp4`。

## 二、快速上手（Windows）

### 1. 启动本地档案监听服务
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <repo-dir>\scripts\Start-Listener.ps1
```
默认监听 `http://127.0.0.1:18791`（避开本机既有端口 3000/8001/8766/8787/8799/18743/47653/50855）。

### 2. 在 Chrome / Edge 加载未打包扩展（保持登录态在浏览器）
1. 打开 `chrome://extensions` 或 `edge://extensions`，开启 **开发人员模式**。
2. 点击 **加载解压缩的扩展**，选择 `<repo-dir>\extension`。
3. 确保同一浏览器窗口内已登录 `https://chatgpt.com`。
4. **先配置创作白名单**：编辑 `config/studio.config.json`，将明确允许创作的 ChatGPT 项目区 ID（URL `/g/<g-p-xxx>`）填入 `privacy.authorizedProjectIds`，或给允许创作的测试会话加上标题前缀 `[创作]`。
5. 点击扩展图标 → **立即增量同步**（后续每 15 分钟及浏览器重启时自动增量/断点补同步）。

### 3. 零 ToS 风险替代方案：官方 Export Data 导入
```powershell
cd <repo-dir>
node server/studio_cli.mjs import "C:\path\to\chatgpt-export.zip"
```

### 4. 自动生成与技术校验内容成品
```powershell
python pipeline\produce_content.py
python pipeline\render_video.py
python pipeline\verify_package.py
```

## 三、现有 Gemini 15 分钟轮询接入与回滚
- **接入点**：`<agent-bridge-dir>\gemini\bin\dispatch-task.mjs` 的 `poll` 命令已接入 `gemini/lib/content-probe.mjs`（fail-open，不影响 Notion 收件箱轮询，不新增 GPT 定时任务）。
- **独立探测验证**：`node <agent-bridge-dir>\gemini\bin\dispatch-task.mjs content-probe`
- **一键回滚**：
  - 方法 A（软禁用）：在 `config/studio.config.json` 设 `"poller": { "enabled": false }`，或在扩展弹窗点 **暂停同步**。
  - 方法 B（完整回滚）：执行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Rollback.ps1`。

## 四、测试验证
```powershell
cd <repo-dir>
node --test --test-isolation=none "test\*.test.mjs"
```
