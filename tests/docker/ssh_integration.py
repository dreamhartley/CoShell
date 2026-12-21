"""Opt-in tests against disposable local OpenSSH containers."""
import base64
import json
import os
import secrets
import stat
import subprocess
import threading
import time
from pathlib import Path

import pytest

from app.database import Database
from app.ssh import HostKeyRequired, SessionRegistry, UploadRegistry, create_ssh_key_pair, detect_remote_os


@pytest.fixture(scope="module")
def lab():
    private, public = create_ssh_key_pair("ed25519", 0, None)
    env = dict(os.environ, COSHELL_TEST_PUBLIC_KEY=public.strip())
    for distro in ("UBUNTU", "DEBIAN", "ALPINE"):
        env[f"COSHELL_{distro}_PORT"] = "0"
    project = "coshell-test-" + secrets.token_hex(6)

    def compose(*args):
        return subprocess.check_output(
            ["docker", "compose", "-p", project, "-f", "compose.yaml", *args],
            cwd=Path(__file__).parent, env=env, timeout=300, text=True,
        ).strip()

    try:
        compose("up", "--build", "--detach", "--wait", "--wait-timeout", "40")
        yield compose, private
    finally:
        compose("down", "--rmi", "local", "--timeout", "3")


@pytest.fixture(params=["ubuntu", "debian", "alpine"])
def target(request, lab, tmp_path):
    compose, private = lab
    name = request.param
    address = compose("port", name, "22")
    assert address.startswith("127.0.0.1:")
    public = compose("exec", "-T", name, "cat", "/etc/ssh/ssh_host_ed25519_key.pub")
    db = Database(tmp_path / "test.db")
    sessions = SessionRegistry(db)
    config = dict(host="127.0.0.1", port=int(address.split(":")[1]), username="tester", private_key=private)
    try:
        with pytest.raises(HostKeyRequired) as prompt:
            sessions.connect(config)
        assert prompt.value.key.get_base64() == public.split()[1]
        config["trusted_host_key"] = prompt.value.key
        yield sessions, config, name
    finally:
        sessions.close_all()
        db.close()


def test_ssh_and_sftp(target):
    sessions, config, name = target
    session = sessions.connect(config)
    assert detect_remote_os(session) == name
    assert session.channel.active
    sftp = session.sftp
    path = "配置 file.txt"
    original = b"existing configuration"
    with sftp.open(path, "wb") as remote:
        remote.write(original)
    sftp.chmod(path, 0o640)
    uploads = UploadRegistry()
    payload = os.urandom(16 * 1024 * 1024 + 17)
    mid = len(payload) // 2
    for action in ("cancel", "disconnect", "finish"):
        upload = uploads.create(session.id, sftp, path, len(payload), True)
        chunk = 1024 * 1024
        for offset in range(0, mid, chunk):
            uploads.write(upload.id, offset, payload[offset:min(offset + chunk, mid)])
        # Another SFTP operation on the same channel must not steal pending
        # write replies and cause the remainder of the upload to hang.
        assert sftp.stat(upload.staged.temporary).st_size == mid
        if action == "finish":
            for offset in range(mid, len(payload), chunk):
                uploads.write(upload.id, offset, payload[offset:offset + chunk])
            uploads.finish(upload.id)
        elif action == "cancel":
            uploads.abort(upload.id)
        else:
            sessions.close(session.id)
            uploads.close_for_session(session.id)
            session = sessions.connect(config)
            sftp = session.sftp
        with sftp.open(path, "rb") as remote:
            remote.prefetch(sftp.stat(path).st_size, 32)
            assert remote.read() == (payload if action == "finish" else original)
        assert stat.S_IMODE(sftp.stat(path).st_mode) == 0o640
        if action != "disconnect":
            assert upload.staged.temporary not in sftp.listdir(".")


def test_online_editor_conflict_and_save(target, monkeypatch, tmp_path):
    monkeypatch.setenv("WEBSSH_DATA_DIR", str(tmp_path / "app"))
    from fastapi.testclient import TestClient
    from app import main

    sessions, config, _ = target
    session = sessions.connect(config)
    monkeypatch.setattr(main, "sessions", sessions)
    client = TestClient(main.app)
    sftp = session.sftp
    path = "编辑.txt"
    url = "/api/sftp/editor"
    params = {"session_id": session.id, "path": path}
    with sftp.open(path, "wb") as remote:
        remote.write(b"before")
    sftp.chmod(path, 0o640)
    opened = client.get(url, params=params).json()
    edit = dict(**params, content="本地修改", expected_mtime=opened["mtime"], expected_sha256=opened["sha256"])
    with sftp.open(path, "wb") as remote:
        remote.write(b"remote")
    sftp.utime(path, (opened["mtime"], opened["mtime"]))
    files = set(sftp.listdir("."))
    assert client.put(url, json=edit).status_code == 409
    assert set(sftp.listdir(".")) == files
    assert client.get(url, params=params).json()["content"] == "remote"
    result = client.put(url, json={**edit, "force": True})
    saved = client.get(url, params=params).json()
    assert saved["content"] == edit["content"] and saved["sha256"] == result.json()["sha256"]
    assert stat.S_IMODE(sftp.stat(path).st_mode) == 0o640


def test_terminal_websocket_input_output_and_reconnect(target, monkeypatch, tmp_path):
    import uvicorn
    from websockets.sync.client import connect

    monkeypatch.setenv("WEBSSH_DATA_DIR", str(tmp_path / "app"))
    from app import main

    sessions, config, _ = target
    config.pop("trusted_host_key")  # Exercise the WebSocket trust prompt instead.
    monkeypatch.setattr(main, "sessions", sessions)
    monkeypatch.setattr(main, "db", sessions.db)
    options = uvicorn.Config(main.app, host="127.0.0.1", port=0, ws="websockets-sansio",
                             lifespan="off", log_level="warning")
    server = uvicorn.Server(options)
    sock = options.bind_socket()
    worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    worker.start()
    try:
        deadline = time.monotonic() + 10
        while not server.started:
            assert worker.is_alive() and time.monotonic() < deadline
            time.sleep(.02)
        ids = set()
        for attempt in range(2):
            with connect(f"ws://127.0.0.1:{sock.getsockname()[1]}/ws/terminal", proxy=None) as ws:
                ws.send(json.dumps({"type": "connect", **config}))
                event = json.loads(ws.recv(timeout=10))
                if not attempt:
                    assert event["type"] == "host_key" and not event["changed"]
                    ws.send(json.dumps({"type": "trust_host", "accept": True}))
                    event = json.loads(ws.recv(timeout=10))
                assert event["type"] == "connected"
                ids.add(event["session_id"])
                ws.send(json.dumps({"type": "resize", "cols": 96, "rows": 28}))
                command = b"printf 'CoShell-%s\\n' ready\r"
                ws.send(json.dumps({"type": "input", "encoding": "base64", "data": base64.b64encode(command).decode()}))
                output = b""
                while b"CoShell-ready" not in output:
                    frame = json.loads(ws.recv(timeout=10))
                    assert frame["type"] == "output"
                    output += base64.b64decode(frame["data"])
                ws.send(json.dumps({"type": "close"}))
        assert len(ids) == 2
    finally:
        server.should_exit = True
        worker.join(timeout=10)
        sock.close()
        assert not worker.is_alive()


def test_sidebar_reconnect_after_command(target, monkeypatch, tmp_path):
    """Real SSH transport and execution, deterministic replies instead of an API key."""
    monkeypatch.setenv("WEBSSH_DATA_DIR", str(tmp_path / "app"))
    from fastapi.testclient import TestClient
    from app import agent, main
    from app.agent_workspace import AgentWorkspace

    sessions, config, name = target
    session = sessions.connect(config)
    monkeypatch.setattr(main, "db", sessions.db)
    monkeypatch.setattr(main, "sessions", sessions)
    monkeypatch.setattr(main, "agents", agent.AgentRegistry())
    monkeypatch.setattr(main, "agent_workspace", AgentWorkspace(tmp_path / "workspace", sessions.get))
    monkeypatch.setattr(main, "agent_setting_row", lambda: {"api_url": "https://example.test", "model": "test"})
    monkeypatch.setattr(main, "agent_api_key", lambda: "")
    monkeypatch.setattr(main, "detect_context_window", lambda *a, **kw: 32000)
    monkeypatch.setattr(main, "_schedule_agent_chat_title", lambda _: None)
    marker = "marker-" + secrets.token_hex(6)
    requests = []
    initial = [{"step": "Write marker", "status": "in_progress"},
               {"step": "Verify marker", "status": "pending"}]
    finished = [{**item, "status": "completed"} for item in initial]

    def tool(name, **arguments):
        call = {"id": f"call-{len(requests)}", "type": "function", "function": {
            "name": name, "arguments": json.dumps(arguments)}}
        return {"choices": [{"delta": {"tool_calls": [call]}}]}

    def stream(base, key, path, payload, **kwargs):
        requests.append(list(payload["messages"]))
        if len(requests) == 1:
            assert any(t["function"]["name"] == "update_plan" for t in payload["tools"])
            yield tool("update_plan", plan=initial)
        elif len(requests) == 2:
            yield tool("execute_command", command=f"printf x >> {marker} && cat {marker}")
        elif len(requests) == 3:
            sessions.close(session.id)
            main.agents.clear(session.id)
            raise agent.AgentCancelled("disconnected")
        elif len(requests) == 4:
            yield tool("execute_command", command=f"cat {marker}")
        elif len(requests) == 5:
            assert json.loads(requests[-1][-1]["content"])["stdout"] == "x"
            yield tool("update_plan", plan=finished)
        else:
            yield {"choices": [{"delta": {"content": "Recovered"}}]}

    monkeypatch.setattr(agent, "openai_stream_request", stream)
    client = TestClient(main.app)
    body = {"session_id": session.id, "chat_id": "history-" + name, "message": "write once"}
    first = client.post("/api/agent/chat/stream", json=body)
    assert '"cancelled"' in first.text
    new = sessions.connect(config)
    restored = client.post(f"/api/agent/chats/{body['chat_id']}/restore", json={"session_id": new.id})
    assert restored.status_code == 200
    assert [e["items"] for e in restored.json()["display"] if e["kind"] == "plan"] == [initial]
    body.update(session_id=new.id, message="continue")
    events = [json.loads(line) for line in client.post("/api/agent/chat/stream", json=body).text.splitlines()]
    assert any(e.get("message") == "Recovered" for e in events)
    assert [e["items"] for e in events if e["type"] == "plan_update"] == [finished]
    assert any(m["role"] == "tool" and json.loads(m["content"]).get("stdout") == "x" for m in requests[3])
    with new.sftp.open(marker, "rb") as remote:
        assert remote.read() == b"x"
