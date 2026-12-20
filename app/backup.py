from __future__ import annotations

import base64
import binascii
import json
from datetime import datetime, timezone
from typing import Any

from .database import Database, clean_chat_context


FORMAT = "light-ssh-terminal-backup"
VERSION = 1
MAX_BACKUP_BYTES = 128 * 1024 * 1024

# Order is significant: parent tables precede tables that reference them.
TABLES: dict[str, tuple[str, ...]] = {
    "vault": ("id", "salt", "verifier", "created_at"),
    "ssh_keys": ("id", "name", "key_type", "fingerprint", "private_key_enc", "passphrase_enc", "note", "created_at"),
    "servers": ("id", "name", "host", "port", "username", "auth_type", "password_enc", "private_key_enc", "passphrase_enc", "note", "os_type", "last_connected_at", "created_at", "updated_at", "ssh_key_id"),
    "shortcuts": ("id", "name", "command", "group_name", "sort_order", "created_at", "updated_at"),
    "host_keys": ("host", "port", "algorithm", "fingerprint", "key_base64", "trusted_at"),
    "terminal_tabs": ("id", "title", "server_id", "position", "last_path"),
    "settings": ("key", "value"),
    "agent_settings": ("id", "api_url", "api_key_enc", "model", "updated_at", "builtin_web_search", "context_1m"),
    "mcp_servers": ("id", "name", "url", "auth_token_enc", "enabled", "tools_json", "created_at", "updated_at"),
    "agent_chats": ("id", "server_id", "title", "display", "context", "created_at", "updated_at"),
}


class BackupError(ValueError):
    pass


def _encode(value: Any) -> Any:
    if isinstance(value, bytes):
        return {"$bytes": base64.b64encode(value).decode("ascii")}
    return value


def _decode(value: Any) -> Any:
    if isinstance(value, dict) and set(value) == {"$bytes"} and isinstance(value["$bytes"], str):
        try:
            return base64.b64decode(value["$bytes"], validate=True)
        except (ValueError, binascii.Error) as exc:
            raise BackupError("备份文件包含无效的二进制数据") from exc
    if isinstance(value, (dict, list)):
        raise BackupError("备份文件包含不支持的嵌套数据")
    return value


def create_backup(db: Database) -> bytes:
    tables = db.snapshot(TABLES)
    # Auto-unlock is protected by Windows DPAPI and must remain device-local.
    tables["settings"] = [row for row in tables["settings"] if row["key"] != "desktop_auto_unlock"]
    document = {
        "format": FORMAT,
        "version": VERSION,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "tables": {
            table: [{column: _encode(row[column]) for column in columns} for row in tables[table]]
            for table, columns in TABLES.items()
        },
    }
    content = json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    check_backup_size(len(content))
    return content


def check_backup_size(size: int) -> None:
    if size > MAX_BACKUP_BYTES:
        raise BackupError(f"备份文件不能超过 {MAX_BACKUP_BYTES // (1024 * 1024)} MiB")


def parse_backup(content: bytes) -> dict[str, list[dict[str, Any]]]:
    if not content:
        raise BackupError("备份文件为空")
    check_backup_size(len(content))
    try:
        document = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BackupError("请选择有效的 CoShell JSON 备份文件") from exc
    if not isinstance(document, dict) or document.get("format") != FORMAT or document.get("version") != VERSION:
        raise BackupError("备份文件格式或版本不受支持")
    raw_tables = document.get("tables")
    if not isinstance(raw_tables, dict) or set(raw_tables) != set(TABLES):
        raise BackupError("备份文件的数据表不完整")
    result: dict[str, list[dict[str, Any]]] = {}
    for table, columns in TABLES.items():
        raw_rows = raw_tables[table]
        if not isinstance(raw_rows, list):
            raise BackupError(f"备份文件中的 {table} 数据无效")
        decoded: list[dict[str, Any]] = []
        for row in raw_rows:
            if table == "ssh_keys" and isinstance(row, dict) and set(row) == set(columns) - {"note"}:
                row = {**row, "note": ""}
            if table == "servers" and isinstance(row, dict) and set(row) == set(columns) - {"os_type"}:
                row = {**row, "os_type": "default"}
            # Backups made before the 1M-context toggle existed have no context_1m field.
            if table == "agent_settings" and isinstance(row, dict) and set(row) == set(columns) - {"context_1m"}:
                row = {**row, "context_1m": 0}
            # Backups made when chats recorded their model carry a legacy field.
            if table == "agent_chats" and isinstance(row, dict) and set(row) == set(columns) | {"model"}:
                row = {column: row[column] for column in columns}
            if not isinstance(row, dict) or set(row) != set(columns):
                raise BackupError(f"备份文件中的 {table} 字段不匹配")
            item = {column: _decode(row[column]) for column in columns}
            if table == "agent_chats":
                item["context"] = clean_chat_context(item["context"])
            decoded.append(item)
        result[table] = decoded
    result["settings"] = [row for row in result["settings"] if row["key"] != "desktop_auto_unlock"]
    return result


def restore_backup(db: Database, content: bytes) -> dict[str, int]:
    return restore_tables(db, parse_backup(content))


def restore_tables(db: Database, rows: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
    try:
        db.replace_snapshot(TABLES, rows)
    except Exception as exc:
        raise BackupError("备份数据无法写入，当前数据未被更改") from exc
    return {table: len(items) for table, items in rows.items()}
