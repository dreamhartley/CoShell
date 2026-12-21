import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import agent, main
from app.agent_plan import latest_plan, validate_plan
from app.database import Database


def plan(first="in_progress", second="pending"):
    return [{"step": "检查服务", "status": first}, {"step": "验证结果", "status": second}]


def call(name, **arguments):
    return {"tool_calls": [{"id": name, "type": "function", "function": {
        "name": name, "arguments": json.dumps(arguments, ensure_ascii=False),
    }}]}


def chat(registry, execute, **kwargs):
    return registry.chat("s", "检查并验证服务", "https://example.test", "", "m", execute, **kwargs)


def mock_replies(monkeypatch, *replies):
    pending = iter(replies)
    requests = []

    def reply(*args, payload, **kwargs):
        requests.append({**payload, "messages": list(payload["messages"])})
        return {"choices": [{"message": next(pending)}]}

    monkeypatch.setattr(agent, "openai_request", reply)
    return requests


def test_checklist_advances_between_commands_without_granting_approval(monkeypatch):
    states = [plan(), plan("completed", "in_progress"), plan("completed", "blocked")]
    requests = mock_replies(
        monkeypatch, call("update_plan", plan=states[0]), call("execute_command", command="inspect"),
        call("update_plan", plan=states[1]), call("execute_command", command="verify"),
        call("update_plan", plan=states[2]), {"content": "验证被拒绝"},
    )
    events, executed, approvals = [], [], []

    def approve(command):
        approvals.append(command)
        return command == "inspect"

    def execute(command, timeout):
        executed.append(command)
        return {"exit_code": 0}

    result = chat(agent.AgentRegistry(), execute, on_event=events.append, command_approver=approve)
    assert approvals == ["inspect", "verify"] and executed == ["inspect"]
    assert [event["items"] for event in events if event["type"] == "plan_update"] == states
    assert [step["plan"] for step in result["steps"] if "plan" in step] == states
    assert "update_plan" in requests[0]["messages"][0]["content"]
    assert "update_plan" in {t["function"]["name"] for t in requests[0]["tools"]}
    for request, expected in zip(requests[1::2], states):
        assert json.loads(request["messages"][-1]["content"]) == {"plan": expected}
        assert request["messages"][-1]["tool_call_id"] == "update_plan"


@pytest.mark.parametrize("items", [
    [], None, "todo", [{}], [{"step": "  ", "status": "completed"}],
    [{"step": "x" * 101, "status": "pending"}], plan() * 7,
    plan("in_progress", "in_progress"), plan("unknown"), plan(["pending"]),
])
def test_invalid_plan(items):
    with pytest.raises(ValueError):
        validate_plan(items)
    assert latest_plan([{"kind": "plan", "items": items}]) == []


def test_invalid_update_does_not_replace_or_execute_plan(monkeypatch):
    requests = mock_replies(
        monkeypatch, call("update_plan", plan=plan()), call("update_plan", plan=[]), {"content": "ok"},
    )
    events = []
    chat(agent.AgentRegistry(), lambda *_: pytest.fail("unexpected command"), on_event=events.append)
    assert "error" in json.loads(requests[-1]["messages"][-1]["content"])
    assert events == [{"type": "plan_update", "items": plan()}]


def test_model_must_see_command_result_before_checking_off_step(monkeypatch):
    batch = call("execute_command", command="verify")
    batch["tool_calls"].extend(call("update_plan", plan=plan("completed", "completed"))["tool_calls"])
    requests = mock_replies(monkeypatch, batch, {"content": "failed"})
    events = []
    chat(agent.AgentRegistry(), lambda *_: {"exit_code": 1}, on_event=events.append)
    assert not any(event["type"] == "plan_update" for event in events)
    assert "核对" in json.loads(requests[-1]["messages"][-1]["content"])["error"]


def test_quick_fix_does_not_offer_or_execute_plan(monkeypatch):
    requests = mock_replies(monkeypatch, call("update_plan", plan=plan()), {"content": "ok"})
    events = []
    chat(agent.AgentRegistry(), None, system_prompt=agent.QUICK_FIX_SYSTEM_PROMPT, on_event=events.append)
    assert "update_plan" not in {tool["function"]["name"] for tool in requests[0]["tools"]}
    assert "error" in json.loads(requests[1]["messages"][-1]["content"])
    assert not events


def test_plan_survives_trim_and_reset_clears_it(monkeypatch):
    registry = agent.AgentRegistry()
    requests = mock_replies(
        monkeypatch, call("update_plan", plan=plan()), call("execute_command", command="inspect"),
        {"content": "请确认"}, {"content": "new"},
    )
    chat(registry, lambda *_: {"stdout": "大" * 30000}, context_window=4096)
    messages = requests[2]["messages"]
    assert not any(m["role"] == "tool" for m in messages)
    assert any(m["role"] == "assistant" and "检查服务" in m["content"] for m in messages)
    assert sum(m["role"] == "system" for m in messages) == 1
    registry.clear("s")
    chat(registry, None)
    assert len(requests[-1]["messages"]) == 2


def test_stream_checkpoint_restores_latest_plan_without_replay(monkeypatch, tmp_path):
    db = Database(tmp_path / "plan.db")
    session = SimpleNamespace(server_id=9)
    monkeypatch.setattr(main, "db", db)
    monkeypatch.setattr(main, "agents", agent.AgentRegistry())
    monkeypatch.setattr(main.sessions, "get", lambda _: session)
    monkeypatch.setattr(main, "agent_setting_row", lambda: {"api_url": "https://example.test", "model": "m"})
    monkeypatch.setattr(main, "agent_api_key", lambda: "")
    monkeypatch.setattr(main, "detect_context_window", lambda *a, **kw: 32000)
    monkeypatch.setattr(main.agent_workspace, "agent_instructions", lambda _: "")
    monkeypatch.setattr(main, "_schedule_agent_chat_title", lambda _: None)
    latest = plan("completed", "in_progress")
    replies = iter([call("update_plan", plan=plan()), call("update_plan", plan=latest),
                    call("execute_command", command="verify")])

    def stream(*args, **kwargs):
        yield {"choices": [{"delta": next(replies), "finish_reason": "tool_calls"}]}

    executed = []

    def disconnect(sid, cmd, *args):
        executed.append(cmd)
        raise agent.AgentCancelled("connection lost")

    monkeypatch.setattr(agent, "openai_stream_request", stream)
    monkeypatch.setattr(main, "execute_agent_command", disconnect)
    client = TestClient(main.app)
    response = client.post("/api/agent/chat/stream", json={
        "session_id": "old", "chat_id": "chat-plan", "message": "check"})
    events = [json.loads(line) for line in response.text.splitlines()]
    assert [e["items"] for e in events if e["type"] == "plan_update"] == [plan(), latest]
    assert events[-2]["type"] == "cancelled"
    # Simulate an older, trimmed context. The display snapshot is still available.
    db.execute("UPDATE agent_chats SET context='[]' WHERE id='chat-plan'")
    restored = client.post("/api/agent/chats/chat-plan/restore", json={"session_id": "s"}).json()
    assert [e["items"] for e in restored["display"] if e["kind"] == "plan"] == [latest]
    assert main.agents.messages("s") == []
    snapshot = main.agents.messages("s", include_plan=True)
    assert len(snapshot) == 1 and snapshot[0]["role"] == "assistant"
    baseline = client.get("/api/agent/status?session_id=empty").json()
    status = client.get("/api/agent/status?session_id=s").json()
    assert status["used"] == baseline["used"] + agent._message_tokens(snapshot[0])
    requests = mock_replies(monkeypatch, {"content": "ok"})
    chat(main.agents, None)
    assert any("验证结果" in m["content"] and "completed" in m["content"]
               for m in requests[0]["messages"] if m["role"] == "assistant")
    assert executed == ["verify"]
    db.close()
