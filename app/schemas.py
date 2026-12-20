from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class PasswordBody(BaseModel):
    password: str = Field(min_length=8, max_length=512)


class ServerBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(min_length=1, max_length=255)
    auth_type: Literal["password", "private_key"] = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    ssh_key_id: int | None = Field(default=None, ge=1)
    note: str = Field(default="", max_length=1000)


class ShortcutBody(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    command: str = Field(min_length=1, max_length=100000)
    sort_order: int = 0


class TabBody(BaseModel):
    id: str = Field(min_length=8, max_length=100)
    title: str = Field(min_length=1, max_length=100)
    server_id: int | None = None
    position: int = 0
    last_path: str = "."


class PathBody(BaseModel):
    session_id: str
    path: str


class ChmodBody(BaseModel):
    session_id: str
    path: str
    mode: int = Field(ge=0, le=0o7777)


class TransferBody(BaseModel):
    session_id: str
    source: str
    destination: str
    overwrite: bool = False


class TrustBody(BaseModel):
    host: str
    port: int
    algorithm: str
    fingerprint: str
    key_base64: str


class UploadInitBody(BaseModel):
    session_id: str
    path: str
    filename: str = Field(min_length=1, max_length=1024)
    size: int = Field(ge=0)
    overwrite: bool = False


class EditorSaveBody(BaseModel):
    session_id: str
    path: str
    content: str = Field(max_length=6 * 1024 * 1024)
    expected_mtime: int | None = None
    force: bool = False


class AgentSettingsBody(BaseModel):
    api_url: str = Field(min_length=1, max_length=2000)
    api_key: str | None = Field(default=None, max_length=4000)
    model: str = Field(default="", max_length=500)
    builtin_web_search: bool = True
    context_1m: bool = False


class SSHKeyBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    private_key: str = Field(min_length=32, max_length=200000)
    passphrase: str | None = Field(default=None, max_length=4000)


class SSHKeyUpdateBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=1000)


class SSHKeyGenerateBody(BaseModel):
    name: str = Field(default="", max_length=100)
    file_name: str = Field(default="", max_length=100, pattern=r"^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,99})?$")
    key_type: Literal["ed25519", "rsa"] = "ed25519"
    rsa_bits: Literal[2048, 3072, 4096] = 3072
    passphrase: str | None = Field(default=None, max_length=4000)
    auto_import: bool = True


class MCPServerBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    url: str = Field(min_length=8, max_length=2000)
    auth_token: str | None = Field(default=None, max_length=8000)


class MCPEnabledBody(BaseModel):
    enabled: bool


class AgentModelsBody(BaseModel):
    api_url: str = Field(min_length=1, max_length=2000)
    api_key: str | None = Field(default=None, max_length=4000)


class AgentTaskControl(BaseModel):
    session_id: str
    task_id: str = Field(min_length=8, max_length=64)
    pause: bool


class AgentChatBody(BaseModel):
    task_id: str | None = Field(default=None, min_length=8, max_length=64)
    chat_id: str | None = Field(default=None, min_length=8, max_length=64)
    max_rounds: int = Field(default=500, ge=1, le=500)
    max_seconds: int = Field(default=0, ge=0, le=86400)
    max_tokens: int = Field(default=0, ge=0, le=100_000_000)
    session_id: str
    message: str = Field(min_length=1, max_length=20000)
    terminal_context: str | None = Field(default=None, max_length=30000)
    permission_mode: Literal["request_approval", "full_access"] = "request_approval"


class TerminalAgentBody(BaseModel):
    session_id: str
    message: str = Field(min_length=1, max_length=20000)
    terminal_context: str | None = Field(default=None, max_length=20000)
    continue_incident: bool = False
    explain_only: bool = False
    permission_mode: Literal["request_approval", "full_access"] = "request_approval"


class AgentSessionBody(BaseModel):
    session_id: str


class AgentChatSaveBody(BaseModel):
    chat_id: str = Field(min_length=8, max_length=64)
    session_id: str
    server_id: int = 0
    display: list[dict[str, Any]] = Field(default_factory=list, max_length=2000)


class AgentChatRestoreBody(BaseModel):
    session_id: str


class AgentApprovalBody(BaseModel):
    session_id: str
    approval_id: str = Field(min_length=16, max_length=64)
    approved: bool
