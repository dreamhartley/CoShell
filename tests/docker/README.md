# 本地 OpenSSH 集成测试

需要 Docker Desktop 的 Linux 引擎、Docker Compose 和项目根目录的 `.venv`。首次运行要拉取 Ubuntu、Debian 和 Alpine 镜像并安装 OpenSSH。请使用本机 Docker 上下文。

在项目根目录的 PowerShell 中运行以下命令。普通的 `pytest tests/` 不会自动启动 Docker。

```powershell
$tmp = Join-Path $env:TEMP ("coshell-ssh-" + [guid]::NewGuid())
.\.venv\Scripts\python.exe -m pytest tests/docker/ssh_integration.py -v -p no:cacheprovider --basetemp=$tmp
```

测试为每次运行生成独立的 Compose 项目名、随机回环端口和内存中的临时密钥。通过 Docker 读取容器主机公钥，核对首次连接的指纹，再用 CoShell 的 SSH 客户端登录。每个发行版都验证系统识别、终端通道、中文文件名、分块上传、取消、连接关闭后重连、覆盖后的内容和权限。结束时清理测试容器、网络和该项目的本地构建镜像。基础镜像和 Docker 构建缓存可供下次使用。

每个发行版运行四项测试，共 12 项。无需模型 API 密钥。

- 上传超过 16 MiB 的文件，分块间查询远端状态，验证取消和断线不会破坏原文件。重连后从头上传并回读完整内容。
- 在线编辑时制造大小和修改时间相同的外部改动，验证冲突拦截、临时文件清理、确认覆盖和权限保留。
- 通过真实 WebSocket 连接本机服务，确认主机指纹，调整终端大小，发送命令、接收输出并重新连接。
- 用预设模型回复驱动侧边栏 Agent 列出计划并通过 SSH 写一次标记。断线恢复后检查清单和工具结果，继续只读检查并完成计划，核对标记未重复写入。

## 手动连接

如需在桌面端测试，可指定专用测试公钥后启动固定端口的容器。不要提供私钥给 Docker。以下命令假设你已经有一对专用测试密钥。

```powershell
$env:COSHELL_TEST_PUBLIC_KEY = Get-Content -Raw "$HOME\.ssh\coshell_test.pub" -ErrorAction Stop
$env:COSHELL_TEST_PUBLIC_KEY = $env:COSHELL_TEST_PUBLIC_KEY.Trim()
docker compose -f tests/docker/compose.yaml up -d --build --wait
docker compose -f tests/docker/compose.yaml exec ubuntu ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

在 CoShell 中用 `tester` 和对应的私钥连接 `127.0.0.1`。Ubuntu、Debian、Alpine 的默认端口分别为 2222、2223、2224。核对指纹时将上面命令中的服务名换成目标发行版。容器重建后主机密钥会变化。

测试结束后在同一个 PowerShell 窗口运行以下命令。容器内文件会随容器删除。

```powershell
docker compose -f tests/docker/compose.yaml down
Remove-Item Env:COSHELL_TEST_PUBLIC_KEY
```
