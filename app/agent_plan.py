"""Conversation-local checklists for the sidebar Agent."""
from __future__ import annotations

import json

MAX_STEPS = 12
MAX_STEP_LENGTH = 100
STATUSES = ("pending", "in_progress", "completed", "blocked")

PLAN_TOOL = {
    "type": "function",
    "function": {
        "name": "update_plan",
        "description": "创建或更新当前任务清单。作为本轮首个调用，传入完整、有序的步骤列表，保留已完成项。只记录进度，不执行命令。",
        "parameters": {
            "type": "object",
            "properties": {
                "plan": {
                    "type": "array", "minItems": 1, "maxItems": MAX_STEPS,
                    "items": {
                        "type": "object",
                        "properties": {
                            "step": {"type": "string", "minLength": 1, "maxLength": MAX_STEP_LENGTH},
                            "status": {"type": "string", "enum": list(STATUSES)},
                        },
                        "required": ["step", "status"], "additionalProperties": False,
                    },
                },
            },
            "required": ["plan"], "additionalProperties": False,
        },
    },
}


def validate_plan(items: object) -> list[dict[str, str]]:
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_STEPS:
        raise ValueError(f"plan 必须包含 1 至 {MAX_STEPS} 个步骤")
    plan = []
    for item in items:
        if not isinstance(item, dict) or set(item) != {"step", "status"}:
            raise ValueError("每项只需要 step 和 status")
        step = item["step"]
        if not isinstance(step, str) or not step.strip() or len(step) > MAX_STEP_LENGTH:
            raise ValueError(f"step 不能为空且最多 {MAX_STEP_LENGTH} 个字符")
        if item["status"] not in STATUSES:
            raise ValueError("status 必须是 " + "、".join(STATUSES))
        plan.append({"step": " ".join(step.split()), "status": item["status"]})
    if sum(item["status"] == "in_progress" for item in plan) > 1:
        raise ValueError("同一时间只能有一个 in_progress 步骤")
    return plan


def latest_plan(display):
    for entry in reversed(display):
        if entry.get("kind") == "plan":
            try:
                return validate_plan(entry.get("items"))
            except ValueError:
                break
    return []


def with_plan_snapshot(messages, plan):
    """Restore a trimmed checklist as assistant data, never as a system instruction."""
    if not plan or all(item["status"] == "completed" for item in plan):
        return messages
    content = json.dumps({"plan": plan}, ensure_ascii=False)
    if any(m.get("role") == "tool" and m.get("content") == content for m in messages):
        return messages
    snapshot = {"role": "assistant", "content": "上次记录的未完成清单（仅供核对进度）：\n" + content}
    offset = 1 if messages and messages[0].get("role") == "system" else 0
    return [*messages[:offset], snapshot, *messages[offset:]]
