<p align="center">
  <img src="assets/app-icon.png" width="160" alt="CoShell 图标">
</p>

<h1 align="center">CoShell</h1>

<p align="center">
  <strong>在 SSH 终端，和 AI Agent 一起排障</strong>
</p>

<p align="center">
  输入 <code>/agent</code> 提问，Agent 会结合终端输出分析报错。<br>
  你可以直接编辑远程文件，也可以让 Agent 执行命令。重启等高风险操作默认需你批准。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python 3.11+">
  <img src="https://img.shields.io/badge/Platform-Windows-0078D4?logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="MIT License">
</p>

<p align="center">
  <a href="assets/demo/coshell-demo.mp4?raw=1">
    <img src="assets/demo/coshell-preview.webp" width="960" alt="CoShell 一分钟演示：切换主机查看负载，用快捷指令发现 502，结合日志让 Agent 列出修复步骤，通过 SFTP 备份并修改配置，批准重启后验证 200 OK，回看排障记录。">
  </a>
  <br>
  <a href="assets/demo/coshell-demo.mp4?raw=1">和 Agent 一起排查 502 错误 · 1 分钟演示 · 1080p / 60 fps</a>
</p>

CoShell 是一款集成 AI Agent 的桌面 SSH / SFTP 客户端，适用于个人电脑和可信网络环境。应用默认仅监听本机地址，前端资源与搜索服务均随程序分发，无需浏览器、Docker 或外部 CDN。

## 功能

| 模块 | 主要能力 |
| --- | --- |
| AI Agent | 终端报错分析、侧边栏任务清单、远程命令执行、风险审批、文件与 MCP 工具、OpenAI 兼容 API |
| SSH 终端 | 多标签会话、断开恢复、标签管理、自适应终端尺寸 |
| SFTP 文件管理 | 浏览、上传、下载、新建、移动、复制、重命名和递归删除 |
| 在线编辑 | 语法高亮、自动缩进、括号匹配和临时文件校验保存 |
| 连接与密钥 | 服务器配置、SSH 密钥复用、主机指纹校验、快捷命令与脚本 |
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

### 给侧边栏 Agent 发送附件

连接终端后，点击输入框底部的回形针选择本机文件，也可将文件拖入 Agent 面板或在输入框粘贴截图。发送前可以检查附件并用 × 移除。只附文件不输入文字时，默认请求 Agent 分析附件。

- 支持 UTF-8、带 BOM 的 UTF-16、GB18030 文本，包括代码、日志和配置文件。PDF 和 DOCX 提取正文，扫描件请使用截图。
- 支持 PNG、JPEG、WebP 和 GIF。图片按比例缩至最长边不超过 2048 像素，转换为 JPEG，动图只取首帧。模型及接口需要支持视觉输入。
- 每次最多 6 个文件，单个不超过 10 MiB，合计不超过 20 MiB。正文总计最多 10 万字符，PDF 最多 100 页。还需满足当前模型的上下文窗口限制。
- 内容会发送给配置的模型服务，同一任务的多轮工具调用可能重复发送。添加附件本身不会通过 SFTP 上传到 SSH 主机。历史和备份记录文件名、对话及工具结果，不单独保存原文件。模型回复或工具输出可能引用附件内容，请先移除敏感信息。下一次提问如需原文或图片，请重新附加。

### 侧边栏任务控制

任务运行时可点击停止按钮，单次任务最多 500 轮。进度栏仅显示处理状态和耗时。

复杂任务中，侧边栏 Agent 可以调用 `update_plan` 列出步骤，核验结果后逐项勾选。点击“任务清单”可展开或收起，清单随会话保存。停止或断线后，问号表示上次进行中的步骤需要核实。清单由模型更新，实际操作仍按原有权限规则审批。

例如，发送“先列出迁移服务的步骤，暂时不要执行”，确认后再发送“按清单逐步执行，每一步验证后再继续”。终端 `/agent` 仍用于快速排错。

### 侧边栏快捷命令

输入 `/` 打开命令菜单，继续输入可筛选。点击命令或按 Tab 将其填入输入框，上下方向键切换选项，Esc 收起菜单。命令补全后按回车执行。

在侧边栏输入 `/status` 并回车，可在输入框上方查看当前模型、会话累计 Token、上下文估算和剩余比例。按 Esc 或点击 × 收起。该命令只查询本地状态，不请求模型，不写入聊天记录，也不会发送待发附件。

累计用量来自当前会话已记录的对话请求，缺少服务商用量时单独标明本地估算。上下文估算包含系统提示、工具定义及裁剪后保留的对话。首次请求前窗口可能采用模型名称推断值或默认值。

### 会话与重连

编辑已保存的连接时，如果更改主机地址、端口或用户名，建议选择「另存为新主机」。新主机有独立的会话和工作区，留空的密码或私钥不会从原主机复制。确认仍是同一台主机且需要保留凭据和历史时，可选「更新原主机并沿用」。

侧边栏在工具执行前后保存进度。同一标签页重新连接后会尝试恢复上次已保存的会话，不会自动重跑中断的任务或命令。看到「结果未知」时，请先检查远端状态再决定下一步。若主机指纹发生变化，则新建会话。临时连接按用户名、主机地址和端口区分历史。旧版未记录归属的临时会话仍保存在数据库和备份中，不自动归入任何主机。

## 数据与安全

- 桌面服务仅监听 `127.0.0.1` 的随机端口，不应直接暴露到公网。
- 密码、私钥、私钥口令和 API 密钥使用 AES-GCM 加密，密钥由主密码经 Argon2id 派生。
- Windows 用户可启用 DPAPI 自动解锁；绑定信息仅对当前设备和用户有效。
- 首次连接需确认服务器 SHA-256 指纹；已保存的指纹发生变化时会再次提示核对，确认信任新指纹后可重新连接。
- JSON 备份导出和恢复上限均为 128 MiB。凭据仍受主密码保护，恢复后需要原主密码解锁。会话历史、命令和工具输出以明文保存，请妥善保管。需要另行备份 workspace 文件。
- 上传和在线编辑先在同目录写入临时文件，核对大小后再替换普通文件，不覆盖目录或符号链接。覆盖时保留普通读写执行权限，不保证保留文件属主、特殊权限或 ACL。服务器不支持原子替换时会先改名备份原文件，再发布新文件。此时断线可能留下同目录的隐藏临时文件或备份。
- 在线编辑保存前会检查远端文件的修改时间和内容。发现冲突时可取消覆盖，本地修改会保留在编辑器中。重新载入会丢弃本地修改。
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

构建脚本会在 ZIP 旁生成同名的 `.sha256` 校验文件。若 `dist\CoShell\data` 已存在，脚本会停止，避免覆盖个人数据。请先将整个旧程序目录移到其他位置，再重新构建。

> 发布包不得包含 `data` 目录。该目录可能保存服务器配置、加密凭据、工作文件和 WebView 数据。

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
