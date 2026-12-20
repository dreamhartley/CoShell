import json
import threading
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import agent, main
from app.agent_tasks import AgentTask, TaskRegistry, TaskStopped
from app.database import Database


def calls(*commands):
    return {"tool_calls": [
        {"id": f"id-{i}", "type": "function", "function": {
            "name": "execute_command", "arguments": json.dumps({"command": command})}}
        for i, command in enumerate(commands)
    ]}


def run(registry, task, execute, **options):
    return registry.chat("s", "check", "https://example.test", "", "model", execute, task=task, **options)


def test_sequential_tools_and_usage(monkeypatch):
    events, executed = [], []
    task = AgentTask(events.append, threading.Event(), lambda: None)
    replies = iter([calls("first", "second"), {"content": "done"}])
    monkeypatch.setattr(agent, "openai_request", lambda *a, **kw: {
        "choices": [{"message": next(replies)}], "usage": {"total_tokens": 135}})

    def execute(cmd, timeout):
        executed.append(cmd)
        return {"exit_code": 0}

    assert run(agent.AgentRegistry(), task, execute)["message"] == "done"
    assert executed == ["first", "second"]
    assert events[-1]["reported"] == 270 and events[-1]["estimated"] == 0
    assert events[-1]["completed"] == events[-1]["requests"] == 2
    assert all("paused" not in event for event in events)


def test_only_one_task_per_session_and_disconnect_cancels():
    tasks = TaskRegistry()
    task = AgentTask(lambda _: None, threading.Event(), lambda: None)
    other = AgentTask(lambda _: None, threading.Event(), lambda: None)
    assert tasks.start("s", task)
    assert not tasks.start("s", other)
    tasks.finish("s", other)
    assert not tasks.start("s", other)
    tasks.disconnect("s")
    with pytest.raises(TaskStopped, match="停止"):
        task.boundary()


def test_sidebar_has_no_custom_budget_and_keeps_internal_round_guard(monkeypatch):
    assert "/api/agent/task/control" not in {route.path for route in main.app.routes}
    assert {"task_id", "max_seconds", "max_tokens", "max_rounds"}.isdisjoint(main.AgentChatBody.model_fields)
    task = AgentTask(lambda _: None, threading.Event(), lambda: None)
    registry = agent.AgentRegistry()
    executed = []
    def request(*a, **kw):
        return {"choices": [{"message": calls("once")}], "usage": {"total_tokens": 100000}}
    monkeypatch.setattr(agent, "openai_request", request)

    def execute(cmd, timeout):
        executed.append(cmd)
        return {"exit_code": 0}
    with pytest.raises(TaskStopped, match="上限"):
        run(registry, task, execute, max_rounds=1)
    assert task.requests == 1 and task.reported == 100000
    assert executed == ["once"]


def test_stream_unsupported_gateway(monkeypatch):
    def stream(base, key, path, payload, **kwargs):
        if "stream_options" in payload:
            raise agent.AgentError("unsupported stream_options", 400)
        yield {"choices": [{"delta": {"content": "ok"}, "finish_reason": "stop"}]}
    monkeypatch.setattr(agent, "openai_stream_request", stream)
    task = AgentTask(lambda _: None, threading.Event(), lambda: None)
    run(agent.AgentRegistry(), task, None, stream_response=True, on_event=lambda _: None)
    assert task.requests == 2 and task.estimated > 0 and task.reported == 0


def test_long_conversation_switch_model_and_restore(monkeypatch):
    registry = agent.AgentRegistry()
    seen = []
    def request(*a, **kw):
        payload = kw["payload"]
        messages = payload["messages"]
        assert sum(m["role"] == "system" for m in messages) == 1
        assert f"version {len(seen) // 2}" in messages[0]["content"]
        if len(seen) >= 2:
            assert f"version {len(seen) // 2 - 1}\n" not in messages[0]["content"]
        pending = []
        for m in messages:
            if m["role"] == "tool":
                assert m["tool_call_id"] == pending.pop(0)
            else:
                assert not pending
                pending = [c["id"] for c in m.get("tool_calls", [])]
        assert not pending
        seen.append((len(messages), payload["model"]))
        answer = calls("check") if messages[-1]["role"] == "user" else {"content": "done"}
        return {"choices": [{"message": answer}]}
    monkeypatch.setattr(agent, "openai_request", request)
    for i in range(55):
        if i == 25:
            previous = registry.messages("s")
            registry = agent.AgentRegistry()
            registry.restore("s", previous)
        registry.chat("s", f"goal {i}", "https://example.test", "", "a" if i < 25 else "b",
                      lambda *_: {"stdout": "x" * 1000, "exit_code": 0},
                      workspace_instructions=f"version {i}", context_window=8192)
    assert len(seen) == 110 and max(n for n, _ in seen) < 100
    assert {model for _, model in seen} == {"a", "b"}


def test_stream_checkpoint_reconnect_does_not_replay(monkeypatch, tmp_path):
    db = Database(tmp_path / "history.db")
    session = SimpleNamespace(server_id=5)
    monkeypatch.setattr(main, "db", db)
    monkeypatch.setattr(main, "agents", agent.AgentRegistry())
    monkeypatch.setattr(main.sessions, "get", lambda _: session)
    monkeypatch.setattr(main, "agent_setting_row", lambda: {"api_url": "https://example.test", "model": "m"})
    monkeypatch.setattr(main, "agent_api_key", lambda: "")
    monkeypatch.setattr(main, "detect_context_window", lambda *a, **kw: 32000)
    monkeypatch.setattr(main.agent_workspace, "agent_instructions", lambda _: None)
    monkeypatch.setattr(main, "_schedule_agent_chat_title", lambda _: None)
    def stream(*a, **kw):
        yield {"choices": [{"delta": calls("first", "next"), "finish_reason": "tool_calls"}]}
        yield {"choices": [], "usage": {"total_tokens": 700}}
    monkeypatch.setattr(agent, "openai_stream_request", stream)
    executed = []
    def command(sid, cmd, *args):
        executed.append(cmd)
        raise agent.AgentCancelled("connection lost")
    monkeypatch.setattr(main, "execute_agent_command", command)
    client = TestClient(main.app)
    response = client.post("/api/agent/chat/stream", json={
        "session_id": "old", "chat_id": "chat-1234", "message": "inspect"})
    events = [json.loads(line) for line in response.text.splitlines()]
    assert any(e.get("reported") == 700 for e in events)
    assert events[-2]["type"] == "cancelled"
    response = client.post("/api/agent/chats/chat-1234/restore", json={"session_id": "new"})
    assert response.status_code == 200
    history = main.agents.messages("new")
    results = [m["content"] for m in history if m["role"] == "tool"]
    assert "结果未知" in results[0] and results[1] == "未执行"
    assert executed == ["first"]
    db.close()


def test_stream_usage_follows_finish(monkeypatch):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def __iter__(self):
            yield b'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n'
            yield b'data: {"choices":[],"usage":{"total_tokens":801}}\n'
            yield b'data: [DONE]\n'

    monkeypatch.setattr(agent.urllib.request, "urlopen", lambda *a, **kw: Response())
    task = AgentTask(lambda _: None, threading.Event(), lambda: None)
    run(agent.AgentRegistry(), task, None, stream_response=True, on_event=lambda _: None)
    assert task.reported == 801 and task.estimated == 0


def test_large_backup_download_and_restore_api(tmp_path, monkeypatch):
    source = Database(tmp_path / "source.db")
    source.execute("INSERT INTO servers(name,host,username) VALUES('local','example.test','tester')")
    source.execute("INSERT INTO ssh_keys(name,key_type,fingerprint,private_key_enc,note) VALUES('a','k','f',?,'备注')", (b'key',))
    for i in range(17):
        source.execute("INSERT INTO agent_chats(id,display,context,created_at,updated_at) VALUES(?,?,?,'1','2')",
                       (str(i), json.dumps([{"text": "x" * 1024**2}]), json.dumps([{"role": "tool", "content": "done"}])))
    monkeypatch.setattr(main, "db", source)
    client = TestClient(main.app)
    backup = client.get("/api/backup")
    assert len(backup.content) > 16 * 1024**2 and "attachment" in backup.headers["content-disposition"]
    source.close()
    target = Database(tmp_path / "target.db")
    monkeypatch.setattr(main, "db", target)
    monkeypatch.setattr(main, "sessions", main.SessionRegistry(target))
    monkeypatch.setattr(main, "vault", main.Vault(target))
    response = client.post("/api/restore", files={"file": ("data.json", backup.content)})
    assert response.json()["counts"]["agent_chats"] == 17
    assert target.fetchone("SELECT note FROM ssh_keys")["note"] == "备注"
    assert target.fetchone("SELECT host FROM servers")["host"] == "example.test"
    assert json.loads(target.fetchone("SELECT context FROM agent_chats")["context"])[0]["content"] == "done"
    target.close()


def test_long_tool_result_retains_goal_and_previous_conclusion(monkeypatch):
    registry = agent.AgentRegistry()
    registry.restore("s", [{"role": "user", "content": "old"}, {"role": "assistant", "content": "conclusion"}])
    requests = []
    def request(*args, **kwargs):
        requests.append(list(kwargs["payload"]["messages"]))
        reply = calls("check") if len(requests) == 1 else {"content": "done"}
        return {"choices": [{"message": reply}]}
    monkeypatch.setattr(agent, "openai_request", request)
    goal = "g" * 2500 + " keep the final constraint"
    registry.chat("s", goal, "https://example.test", "", "model",
                  lambda *_: {"stdout": "x" * 22000, "exit_code": 0}, context_window=4096)
    assert any(m.get("content") == goal for m in requests[1])
    assert any(m.get("content") == "conclusion" for m in requests[1])
    assert any("最近工具返回摘要" in m.get("content", "") for m in requests[1])


def test_cancelled_request_never_retries(monkeypatch):
    def cancel(*args, **kwargs):
        raise agent.AgentCancelled("cancel")
    monkeypatch.setattr(agent, "openai_request", cancel)
    task = AgentTask(lambda _: None, threading.Event(), lambda: None)
    with pytest.raises(agent.AgentCancelled):
        run(agent.AgentRegistry(), task, None)
    assert task.requests == 1


def test_context_status_uses_local_model_and_retained_history(monkeypatch):
    config = {"model": "my-model", "api_url": "https://example.test", "api_key_enc": b"private"}
    registry = agent.AgentRegistry()
    monkeypatch.setattr(main, "agents", registry)
    monkeypatch.setattr(main.sessions, "get", lambda _: object())
    monkeypatch.setattr(main, "agent_setting_row", lambda: config)
    monkeypatch.setattr(main, "enabled_mcp_tools", lambda: [])
    monkeypatch.setattr(main.agent_workspace, "agent_instructions", lambda _: "private workspace text")
    monkeypatch.setattr(agent, "_context_window_cache", {})
    monkeypatch.setattr(agent, "openai_request", lambda *a, **kw: pytest.fail("unexpected model request"))
    client = TestClient(main.app)
    baseline = client.get("/api/agent/status?session_id=s1").json()
    assert baseline["provisional"] and baseline["used"] > 0
    agent._context_window_cache[("https://example.test", "my-model")] = 65536
    message = {"role": "user", "content": "private user text"}
    registry.restore("s1", [message])
    current = client.get("/api/agent/status?session_id=s1").json()
    assert current["window"] == 65536 and not current["provisional"]
    assert current["used"] == baseline["used"] + agent._message_tokens(message)
    assert "private" not in str(current) and registry.messages("s1") == [message]
    config["context_1m"] = True
    other = client.get("/api/agent/status?session_id=s2").json()
    assert other["window"] == agent.FORCED_CONTEXT_WINDOW and other["used"] == baseline["used"]
