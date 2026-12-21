from __future__ import annotations

import base64
import errno
import hashlib
import io
import posixpath
import secrets
import socket
import stat
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterator

import paramiko
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, rsa

from .database import Database


# Bounded wait for one SFTP round trip. A stalled server should surface an
# error (and let the session be torn down) instead of hanging the file panel
# and exhausting the thread pool forever.
SFTP_OP_TIMEOUT = 60
# Long transfers (download/upload/agent) tolerate much longer stalls between
# packets: the channel timeout is a no-data detector, and firing it mid-packet
# corrupts the SFTP response stream, so slow-but-alive links must never hit it.
SFTP_STREAM_TIMEOUT = 600
# Prefetch 并发异步 READ 请求的上限，与 OpenSSH sftp-server 的内部窗口一致。
TRANSFER_PREFETCH_REQUESTS = 64


class HostKeyRequired(Exception):
    def __init__(self, host: str, port: int, key: paramiko.PKey, changed: bool = False):
        self.host, self.port, self.key, self.changed = host, port, key, changed
        digest = hashlib.sha256(key.asbytes()).digest()
        self.fingerprint = "SHA256:" + base64.b64encode(digest).decode().rstrip("=")
        super().__init__(self.fingerprint)


class VerifiedHostKeyPolicy(paramiko.MissingHostKeyPolicy):
    def __init__(self, db: Database, host: str, port: int, trusted_key: paramiko.PKey | None = None):
        self.db, self.host, self.port, self.trusted_key = db, host, port, trusted_key

    def missing_host_key(self, client: paramiko.SSHClient, hostname: str, key: paramiko.PKey) -> None:
        # A key accepted during this connection attempt is passed back in on the
        # retry. This avoids depending on a second database lookup in the narrow
        # window between the confirmation and Paramiko's new handshake.
        if self.trusted_key is not None:
            if not secrets.compare_digest(self.trusted_key.asbytes(), key.asbytes()):
                raise HostKeyRequired(self.host, self.port, key, changed=True)
            client.get_host_keys().add(hostname, key.get_name(), key)
            return
        row = self.db.fetchone("SELECT key_base64 FROM host_keys WHERE host=? AND port=?", (self.host, self.port))
        encoded = key.get_base64()
        if not row:
            raise HostKeyRequired(self.host, self.port, key)
        if not secrets.compare_digest(row["key_base64"], encoded):
            raise HostKeyRequired(self.host, self.port, key, changed=True)
        client.get_host_keys().add(hostname, key.get_name(), key)


def parse_private_key(value: str, passphrase: str | None) -> paramiko.PKey:
    errors: list[str] = []
    for cls in (paramiko.Ed25519Key, paramiko.RSAKey, paramiko.ECDSAKey, paramiko.DSSKey):
        try:
            return cls.from_private_key(io.StringIO(value), password=passphrase)
        except Exception as exc:
            errors.append(str(exc))
    raise ValueError("无法解析私钥，请检查格式或口令")


def create_ssh_key_pair(key_type: str, rsa_bits: int, passphrase: str | None, comment: str = "") -> tuple[str, str]:
    """Create an OpenSSH private/public key pair without invoking ssh-keygen."""
    if key_type == "ed25519":
        private_key = ed25519.Ed25519PrivateKey.generate()
    elif key_type == "rsa" and rsa_bits in (2048, 3072, 4096):
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=rsa_bits)
    else:
        raise ValueError("不支持的 SSH 密钥类型或长度")
    encryption = serialization.BestAvailableEncryption(passphrase.encode("utf-8")) if passphrase else serialization.NoEncryption()
    private_text = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.OpenSSH,
        encryption,
    ).decode("utf-8").rstrip("\n") + "\n"
    public_text = private_key.public_key().public_bytes(
        serialization.Encoding.OpenSSH,
        serialization.PublicFormat.OpenSSH,
    ).decode("ascii")
    if comment:
        public_text += " " + comment.replace("\r", " ").replace("\n", " ").strip()
    return private_text, public_text + "\n"


def save_ssh_key_pair(directory: Path, file_name: str, private_key: str, public_key: str) -> tuple[Path, Path]:
    """Save both files exclusively so an existing key is never overwritten."""
    directory.mkdir(parents=True, exist_ok=True)
    private_path = directory / file_name
    public_path = directory / f"{file_name}.pub"
    if private_path.exists() or public_path.exists():
        raise FileExistsError("同名密钥文件已存在")
    try:
        with private_path.open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(private_key)
        try:
            private_path.chmod(0o600)
        except OSError:
            pass
        with public_path.open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(public_key)
    except Exception:
        private_path.unlink(missing_ok=True)
        public_path.unlink(missing_ok=True)
        raise
    return private_path, public_path


def clean_remote_path(path: str) -> str:
    if not path or "\x00" in path:
        raise ValueError("无效的远程路径")
    normalized = posixpath.normpath(path.replace("\\", "/"))
    return normalized if normalized.startswith("/") else normalized


@dataclass
class SSHSession:
    id: str
    client: paramiko.SSHClient
    channel: paramiko.Channel
    sftp: paramiko.SFTPClient
    host: str
    port: int
    username: str
    server_id: int | None = None
    # Paramiko's SFTPClient is not thread-safe: two concurrent synchronous
    # requests on one channel can consume each other's responses and hang
    # forever. Every SFTP operation on this session must run under this lock.
    sftp_lock: threading.RLock = field(default_factory=threading.RLock)

    def close(self) -> None:
        for item in (self.sftp, self.channel, self.client):
            try:
                item.close()
            except Exception:
                pass


OS_ALIASES = {
    "ubuntu": "ubuntu", "debian": "debian", "raspbian": "debian", "kali": "kali",
    "fedora": "fedora", "centos": "centos", "rhel": "rhel", "redhat": "rhel",
    "rocky": "rocky", "almalinux": "alma", "alma": "alma", "ol": "oracle",
    "arch": "arch", "manjaro": "arch", "endeavouros": "arch",
    "alpine": "alpine", "opensuse": "opensuse", "sles": "opensuse", "suse": "opensuse",
    "gentoo": "gentoo", "void": "void", "linuxmint": "mint", "mint": "mint",
    "amzn": "amazon", "amazon": "amazon", "freebsd": "freebsd", "darwin": "macos",
    "windows": "windows",
}


def normalize_remote_os(output: str) -> str:
    """Turn /etc/os-release (or uname fallback) into a stable icon identifier."""
    values: dict[str, str] = {}
    for raw_line in output[:32768].splitlines():
        if "=" not in raw_line:
            continue
        key, value = raw_line.split("=", 1)
        values[key.strip().upper()] = value.strip().strip("'\"").lower()
    candidates = [values.get("ID", ""), *values.get("ID_LIKE", "").replace(",", " ").split()]
    for candidate in candidates:
        canonical = OS_ALIASES.get(candidate)
        if canonical:
            return canonical
    lowered = output.lower()
    for candidate, canonical in OS_ALIASES.items():
        if candidate in lowered:
            return canonical
    return "linux" if "linux" in lowered or values else "default"


def detect_remote_os(session: SSHSession) -> str:
    command = "LC_ALL=C sh -c 'if [ -r /etc/os-release ]; then cat /etc/os-release; else echo ID=$(uname -s 2>/dev/null); fi'"
    _, stdout, stderr = session.client.exec_command(command, timeout=3)
    output = stdout.read(32768).decode("utf-8", "replace")
    if not output:
        error = stderr.read(4096).decode("utf-8", "replace").strip()
        # Windows OpenSSH normally starts cmd.exe instead of a POSIX shell.
        _, windows_stdout, _ = session.client.exec_command("cmd /c ver", timeout=3)
        output = windows_stdout.read(4096).decode("utf-8", "replace")
        if not output and error:
            raise OSError(error)
    return normalize_remote_os(output)


class SessionRegistry:
    def __init__(self, db: Database):
        self.db = db
        self._items: dict[str, SSHSession] = {}
        self._lock = threading.RLock()

    def connect(self, data: dict[str, Any]) -> SSHSession:
        host = str(data["host"]).strip()
        port = int(data.get("port", 22))
        username = str(data["username"]).strip()
        if not host or not username or not 1 <= port <= 65535:
            raise ValueError("连接参数无效")
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(VerifiedHostKeyPolicy(self.db, host, port, data.get("trusted_host_key")))
        kwargs: dict[str, Any] = dict(
            hostname=host, port=port, username=username, timeout=12,
            banner_timeout=12, auth_timeout=15, allow_agent=False, look_for_keys=False,
        )
        if data.get("private_key"):
            kwargs["pkey"] = parse_private_key(data["private_key"], data.get("passphrase"))
        else:
            kwargs["password"] = data.get("password")
        try:
            client.connect(**kwargs)
            transport = client.get_transport()
            if not transport:
                raise ConnectionError("SSH 传输未建立")
            transport.set_keepalive(30)
            channel = client.invoke_shell(term="xterm-256color", width=int(data.get("cols", 100)), height=int(data.get("rows", 30)))
            sftp = client.open_sftp()
            sftp.sock.settimeout(SFTP_OP_TIMEOUT)
            server_id = int(data["server_id"]) if data.get("server_id") is not None else None
            session = SSHSession(secrets.token_urlsafe(24), client, channel, sftp, host, port, username, server_id)
            with self._lock:
                self._items[session.id] = session
            return session
        except Exception:
            client.close()
            raise

    def get(self, session_id: str) -> SSHSession:
        with self._lock:
            item = self._items.get(session_id)
        if not item:
            raise KeyError("会话不存在或已断开")
        transport = item.client.get_transport()
        if not transport or not transport.is_active():
            self.close(session_id)
            raise KeyError("会话不存在或已断开")
        return item

    def close(self, session_id: str) -> None:
        with self._lock:
            item = self._items.pop(session_id, None)
        if item:
            item.close()

    def close_all(self) -> None:
        with self._lock:
            items, self._items = list(self._items.values()), {}
        for item in items:
            item.close()


@contextmanager
def sftp_timeout(session: SSHSession, timeout: float | None) -> Iterator[None]:
    """Temporarily bound socket reads on the session's SFTP channel.

    The channel timeout is a no-data detector; firing it in the middle of a
    packet corrupts the SFTP response stream, so long transfers run with a much
    longer bound than quick control-plane ops. Must be used under the session's
    sftp_lock (it mutates shared channel state).
    """
    channel = session.sftp.sock
    previous = channel.gettimeout()
    if timeout != previous:
        channel.settimeout(timeout)
    try:
        yield
    finally:
        if timeout != previous:
            channel.settimeout(previous)


def with_sftp_lock(session: SSHSession, fn: Callable[..., Any], *args: Any, timeout: float | None = SFTP_OP_TIMEOUT, **kwargs: Any) -> Any:
    """Run a callable under the session's SFTP lock (for asyncio.to_thread)."""
    with session.sftp_lock, sftp_timeout(session, timeout):
        return fn(*args, **kwargs)


@contextmanager
def open_transfer_client(session: SSHSession) -> Iterator[paramiko.SFTPClient | None]:
    """Open a dedicated SFTP channel for one long transfer.

    独立通道的请求窗口与共享 sftp 会话互不影响：大文件传输不必长期持有
    sftp_lock（文件面板保持可用），也可以安全配合 prefetch 并发读取。
    服务器拒绝额外会话（如 MaxSessions 用尽）时让调用方回退共享会话。
    """
    try:
        sftp = session.client.open_sftp()
    except Exception:
        yield None
        return
    try:
        sftp.sock.settimeout(SFTP_STREAM_TIMEOUT)
        yield sftp
    finally:
        try:
            sftp.close()
        except Exception:
            pass


class RemoteWrite:
    """Stage a file in the target directory. The caller holds the session SFTP lock."""

    def __init__(self, sftp: paramiko.SFTPClient, path: str, overwrite: bool):
        self.sftp = sftp
        self.path = path
        self.overwrite = overwrite
        self.temporary = posixpath.join(posixpath.dirname(path), f".coshell-{secrets.token_hex(12)}.tmp")
        current = self._target()
        self.file = sftp.open(self.temporary, "wx")
        try:
            if current is not None:
                self.sftp.chmod(self.temporary, 0o600)
            self.file.set_pipelined(True)
        except Exception:
            self.abort()
            raise

    def _target(self):
        try:
            current = self.sftp.lstat(self.path)
        except FileNotFoundError:
            return None
        if not self.overwrite:
            raise FileExistsError("目标文件已存在")
        if not stat.S_ISREG(current.st_mode):
            raise ValueError("只能覆盖普通文件，请检查目标是否为目录或符号链接")
        return current

    def abort(self):
        try:
            self.file.close()
        except Exception:
            pass
        try:
            self.sftp.remove(self.temporary)
        except Exception:
            pass

    def write_chunk(self, data: bytes):
        if not data:
            return
        # Paramiko flush() only flushes local buffering. A stat/list on this
        # channel between chunks can consume replies still queued by SFTPFile.
        # The final synchronous packet drains them before we release the lock.
        tail = paramiko.SFTPFile.MAX_REQUEST_SIZE
        if len(data) > tail:
            self.file.write(data[:-tail])
        self.file.set_pipelined(False)
        try:
            self.file.write(data[-tail:])
            self.file.flush()
        finally:
            self.file.set_pipelined(True)

    def commit(self, size: int, check_target: Callable | None = None):
        self.file.close()
        if self.sftp.stat(self.temporary).st_size != size:
            raise ValueError("远端文件大小校验失败")
        current = self._target()
        if check_target is not None:
            check_target(current)
        if current is None:
            # Standard SFTP rename rejects a destination created concurrently.
            self.sftp.rename(self.temporary, self.path)
            return
        self.sftp.chmod(self.temporary, current.st_mode & 0o777)
        replace = getattr(self.sftp, "posix_rename", None)
        if replace:
            try:
                replace(self.temporary, self.path)
                return
            except OSError as exc:
                # Never retry an ambiguous network/permission failure as a replacement.
                reason = str(exc).lower()
                if exc.errno != getattr(errno, "ENOTSUP", -1) and "unsupported" not in reason and "not supported" not in reason:
                    raise
        backup = self.temporary + ".bak"
        self.sftp.rename(self.path, backup)
        try:
            self.sftp.rename(self.temporary, self.path)
        except Exception:
            try:
                self.sftp.rename(backup, self.path)
            except Exception as exc:
                raise OSError(f"覆盖失败且无法自动恢复，原文件备份位于 {backup}") from exc
            raise
        try:
            self.sftp.remove(backup)
        except OSError:
            pass


def write_remote_file(sftp: paramiko.SFTPClient, path: str, overwrite: bool, source, size: int | None = None,
                      *, check_target: Callable | None = None):
    staged = RemoteWrite(sftp, path, overwrite)
    written = 0
    try:
        while chunk := source.read(256 * 1024):
            staged.file.write(chunk)
            written += len(chunk)
        staged.commit(written if size is None else size, check_target)
    except Exception:
        staged.abort()
        raise


@dataclass
class UploadSession:
    id: str
    ssh_session_id: str
    path: str
    expected_size: int
    staged: RemoteWrite
    written: int = 0
    updated_at: float = 0


class UploadRegistry:
    """Tracks direct-to-SFTP chunk uploads and their acknowledged remote progress."""

    def __init__(self):
        self._items: dict[str, UploadSession] = {}
        self._lock = threading.RLock()

    def create(self, ssh_session_id: str, sftp: paramiko.SFTPClient, path: str, size: int, overwrite: bool) -> UploadSession:
        staged = RemoteWrite(sftp, path, overwrite)
        item = UploadSession(secrets.token_urlsafe(20), ssh_session_id, path, size, staged, updated_at=time.time())
        with self._lock:
            self._items[item.id] = item
        return item

    def write(self, upload_id: str, offset: int, chunk: bytes) -> UploadSession:
        with self._lock:
            item = self._items.get(upload_id)
            if not item:
                raise KeyError("上传任务不存在或已过期")
            if offset != item.written:
                raise ValueError(f"上传偏移不匹配，期望 {item.written}")
            if offset + len(chunk) > item.expected_size:
                raise ValueError("上传内容超过声明大小")
            item.staged.write_chunk(chunk)
            item.written += len(chunk)
            item.updated_at = time.time()
            return item

    def finish(self, upload_id: str) -> UploadSession:
        with self._lock:
            item = self._items.pop(upload_id, None)
        if not item:
            raise KeyError("上传任务不存在或已过期")
        try:
            if item.written != item.expected_size:
                raise ValueError("上传大小校验失败")
            item.staged.commit(item.expected_size)
        except Exception:
            item.staged.abort()
            raise
        return item

    def abort(self, upload_id: str) -> None:
        with self._lock:
            item = self._items.pop(upload_id, None)
        if item:
            item.staged.abort()

    def session_id_of(self, upload_id: str) -> str:
        """Map an upload id back to its SSH session (404 for expired tasks)."""
        with self._lock:
            item = self._items.get(upload_id)
        if not item:
            raise KeyError("上传任务不存在或已过期")
        return item.ssh_session_id

    def close_for_session(self, ssh_session_id: str) -> None:
        with self._lock:
            ids = [key for key, item in self._items.items() if item.ssh_session_id == ssh_session_id]
        for upload_id in ids:
            self.abort(upload_id)


@dataclass
class DownloadTask:
    id: str
    session_id: str
    path: str
    name: str
    size: int | None
    sent: int = 0
    status: str = "active"  # active | done | error
    error: str | None = None
    updated_at: float = 0.0


class DownloadRegistry:
    """Tracks in-flight /api/sftp/download streams for the download center.

    Only browser downloads register here: agent transfers run on their own
    channel and report through the agent workflow instead.
    """

    def __init__(self, keep_finished: float = 60.0, max_items: int = 50):
        self.keep_finished = keep_finished
        self.max_items = max_items
        self._items: dict[str, DownloadTask] = {}
        self._lock = threading.Lock()

    def create(self, session_id: str, path: str, size: int | None) -> DownloadTask:
        item = DownloadTask(
            id=secrets.token_urlsafe(12), session_id=session_id, path=path,
            name=posixpath.basename(path), size=size, updated_at=time.time(),
        )
        with self._lock:
            self._prune()
            self._items[item.id] = item
        return item

    def advance(self, item: DownloadTask, count: int) -> None:
        with self._lock:
            item.sent += count
            item.updated_at = time.time()

    def finish(self, item: DownloadTask, error: str | None = None) -> None:
        with self._lock:
            if item.status != "active":
                return
            item.status = "error" if error else "done"
            item.error = error
            item.updated_at = time.time()

    def list(self, session_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            self._prune()
            return [
                {
                    "id": item.id, "session_id": item.session_id, "path": item.path,
                    "name": item.name, "size": item.size, "sent": item.sent,
                    "status": item.status, "error": item.error,
                }
                for item in self._items.values()
                if session_id is None or item.session_id == session_id
            ]

    def _prune(self) -> None:
        now = time.time()
        for key in [k for k, v in self._items.items() if v.status != "active" and now - v.updated_at >= self.keep_finished]:
            del self._items[key]
        overflow = len(self._items) - self.max_items
        if overflow > 0:
            for key in [k for k, v in sorted(self._items.items(), key=lambda kv: kv[1].updated_at) if v.status != "active"][:overflow]:
                del self._items[key]


def file_info(attr: paramiko.SFTPAttributes) -> dict[str, Any]:
    return {
        "name": attr.filename,
        "size": attr.st_size,
        "mtime": attr.st_mtime,
        "mode": attr.st_mode,
        "is_dir": stat.S_ISDIR(attr.st_mode),
        "is_link": stat.S_ISLNK(attr.st_mode),
    }


def remove_recursive(sftp: paramiko.SFTPClient, path: str) -> None:
    info = sftp.lstat(path)
    if stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode):
        for child in sftp.listdir_attr(path):
            remove_recursive(sftp, posixpath.join(path, child.filename))
        sftp.rmdir(path)
    else:
        sftp.remove(path)


def copy_recursive(sftp: paramiko.SFTPClient, source: str, destination: str) -> None:
    info = sftp.lstat(source)
    if stat.S_ISDIR(info.st_mode):
        sftp.mkdir(destination)
        for child in sftp.listdir_attr(source):
            copy_recursive(sftp, posixpath.join(source, child.filename), posixpath.join(destination, child.filename))
    else:
        with sftp.open(source, "rb") as src, sftp.open(destination, "wb") as dst:
            while chunk := src.read(1024 * 256):
                dst.write(chunk)
