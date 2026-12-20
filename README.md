<p align="center">
  <img src="assets/app-icon.png" width="160" alt="CoShell 图标">
</p>

<h1 align="center">CoShell</h1>

<p align="center">
  <strong>本地优先的桌面 SSH / SFTP 工作台</strong>
</p>

<p align="center">
  在一个应用中完成远程终端、文件管理、在线编辑和 AI 辅助运维。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python 3.11+">
  <img src="https://img.shields.io/badge/Platform-Windows-0078D4?logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License">
</p>

CoShell 面向个人电脑和可信网络环境。应用默认仅监听本机地址，前端资源与搜索服务均随程序分发，无需浏览器、Docker 或外部 CDN。

<p align="center">
  <img src="assets/screenshots/coshell-main-interface.jpg" alt="CoShell 主界面">
</p>

## 功能

| 模块 | 主要能力 |
| --- | --- |
| SSH 终端 | 多标签会话、断开恢复、标签管理、自适应终端尺寸 |
| SFTP 文件管理 | 浏览、上传、下载、新建、移动、复制、重命名和递归删除 |
| 在线编辑 | 语法高亮、自动缩进、括号匹配和临时文件校验保存 |
| 连接与密钥 | 服务器配置、SSH 密钥复用、主机指纹校验、快捷命令与脚本 |
| AI Agent | OpenAI 兼容 API、远程命令执行、风险审批、文件与 MCP 工具 |
| 本地搜索 | 内置 SearXNG sidecar，支持聚合搜索与网页内容读取 |
| 数据安全 | Argon2id 密钥派生、AES-GCM 加密、可选 Windows DPAPI 自动解锁 |
| 应用更新 | 启动检查 GitHub Releases、手动检查、一键下载、安装和重启 |

## 快速开始

### 使用发行版

可直接从 [GitHub Releases](https://github.com/dreamhartley/CoShell/releases) 下载已经构建好的 Windows x64 便携程序包，无需自行构建。完整解压后运行 `CoShell.exe`，程序无需安装 Python；请勿单独移动 EXE 或直接在压缩包内运行。

首次启动需要创建至少 8 位的保险库主密码。主密码不会写入磁盘，遗失后无法恢复。

Windows 发行版每次启动会在后台检查一次 GitHub 正式发行版。发现新版本后，可在“设置 → 更新”中确认下载；程序会校验并解压 ZIP、保留 `data` 目录、替换应用文件后自动重启。源码运行模式不会执行自动安装。

### 从源码运行

需要 Python 3.11 或更高版本。在 Windows 上双击 `start-gui.bat`，或运行：

```powershell
.\start.ps1
```

也可以手动创建环境并启动：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py
```

Linux 和 macOS 请使用 `.venv/bin/python`。开发时可运行 `python run.py --web`，然后访问 <http://127.0.0.1:8765>。

## Agent

在“设置 → Agent”中配置 OpenAI 兼容 API 地址、API 密钥和模型。API 密钥会与 SSH 凭据一同加密保存。

连接服务器后，可通过两种方式使用 Agent：

- **侧边栏 Agent**：适合部署、配置、联网查询和多轮任务，可使用 workspace、SFTP 与 MCP 工具。每台服务器有独立 workspace；向 Agent 发送“初始化主机”可在其中创建或刷新 `AGENTS.md`，自动记录主机、服务、容器和端口信息，同时保留用户补充的用途与运维约定。该文件会自动加入此主机后续 Agent 会话的系统提示。用户明确要求时，Agent 也可申请访问 workspace 的上一级共享根目录，用于复用脚本或持久保存不随服务器删除的文件。
- **终端 `/agent`**：适合解释和处理当前终端中的报错，默认附带选中内容或上一条命令输出。

常用终端命令：

```text
/agent 帮我解决这个报错
/agent --explain 解释错误原因
/agent --no-context 检查 nginx 状态
/agent 继续
/agent mode
/agent clear
```

Agent 默认使用“请求批准”模式，执行删除、格式化、重启等高风险操作前会等待确认；“完全访问”模式将跳过审批。Agent 具备直接操作远程服务器的能力，使用高权限账号时请谨慎授权。

### 侧边栏任务控制

点击「预算」可为当前标签页的下一次发送设置模型轮数、运行分钟数和累计 Token 上限。默认最多 500 轮，时间和 Token 填 0 表示不限。请求次数包含重试。服务商返回用量时使用其总数，缺失时单独显示本地估算。统计针对任务中的对话请求，不含标题生成、模型探测及失败请求可能产生的费用。

点击「暂停」后，Agent 在下一次模型请求或工具调用前等待。点击「继续」沿用当前连接和执行位置。运行时间预算不计已暂停的时间。时间和 Token 预算在调用之间检查，不强制打断已发出的请求或正在执行的命令，实际消耗可能超出上限。达到上限后会停止本次任务并报告进展，需要继续时可发送新的指令。

### 会话与重连

侧边栏在工具执行前后保存进度。同一标签页重新连接后会尝试恢复上次已保存的会话，不会自动重跑中断的任务或命令。看到「结果未知」时，请先检查远端状态再决定下一步。若主机指纹发生变化，则新建会话。临时连接按用户名、主机地址和端口区分历史。旧版未记录归属的临时会话仍保存在数据库和备份中，不自动归入任何主机。

## 数据与安全

- 桌面服务仅监听 `127.0.0.1` 的随机端口，不应直接暴露到公网。
- 密码、私钥、私钥口令和 API 密钥使用 AES-GCM 加密，密钥由主密码经 Argon2id 派生。
- Windows 用户可启用 DPAPI 自动解锁；绑定信息仅对当前设备和用户有效。
- 首次连接需确认服务器 SHA-256 指纹；已保存的指纹发生变化时会再次提示核对，确认信任新指纹后可重新连接。
- JSON 备份导出和恢复上限均为 128 MiB。凭据仍受主密码保护，恢复后需要原主密码解锁。会话历史、命令和工具输出以明文保存，请妥善保管。需要另行备份 workspace 文件。
- 上传和在线编辑先在同目录写入临时文件，核对大小后再替换普通文件，不覆盖目录或符号链接。覆盖时保留普通读写执行权限，不保证保留文件属主、特殊权限或 ACL。服务器不支持原子替换时会先改名备份原文件，再发布新文件。此时断线可能留下同目录的隐藏临时文件或备份。
- 打包版数据位于程序目录下的 `data`，升级时应保留该目录。

源码运行时，数据库与 Agent 工作区分别位于 `data/webssh.db` 和 `data/workspace`。服务器独立目录位于 `data/workspace/server-{id}`；其中的 `AGENTS.md` 可由用户直接编辑，自动初始化只会替换 `coshell:host-info` 标记之间的内容。共享文件可直接存放在 `data/workspace` 下，Agent 每次任务访问共享根目录前都需要用户明确批准，且“完全访问”模式不会跳过这项授权。本项目按单用户本地应用设计；如需远程开放访问，必须另行配置 HTTPS、身份认证、访问控制和审计。

## 技术栈

- **桌面与后端**：pywebview、FastAPI、Uvicorn
- **SSH / SFTP**：Paramiko
- **前端**：HTML、CSS、Vanilla JavaScript、xterm.js、CodeMirror
- **Agent 与搜索**：OpenAI-compatible API、MCP、SearXNG

## 构建

在 Windows PowerShell 中运行：

```powershell
.\build.ps1
```

构建结果位于 `dist\CoShell`，同时会生成可直接上传到 GitHub Release 的 `dist\CoShell-v<版本>-windows-x64-portable.zip`。这是 PyInstaller 目录版，发布时必须将 `CoShell.exe` 与 `_internal` 整体打包；自动更新会从 Release assets 中选择 Windows ZIP 包。

> 发布包不得包含 `data` 目录。该目录可能保存服务器配置、加密凭据、工作文件和 WebView 数据。建议重新构建后，在首次启动程序之前制作发布压缩包。

## 测试

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest
```

## 第三方组件

- `static/vendor` 包含 xterm.js、FitAddon 和 CodeMirror，以及对应的 MIT 许可证。
- `third_party/searxng` 包含固定版本的 SearXNG 运行时与对应源码；版本和修改说明见 [BUNDLED_VERSION.txt](third_party/searxng/BUNDLED_VERSION.txt)。

## 许可证

CoShell 主程序采用 [MIT License](LICENSE)。随附的 SearXNG sidecar 采用 [AGPL-3.0-or-later](third_party/searxng/LICENSE)。

友链：[LINUX DO](https://linux.do/)
