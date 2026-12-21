"""Track sidebar tasks, usage and cancellation across SSH sessions."""
from __future__ import annotations

import threading


class TaskStopped(Exception):
    """A safe boundary was reached. Do not retry a model or tool call."""


class AgentTask:
    def __init__(self, emit, cancel, validate, *, save=None):
        self.emit, self.cancel, self.validate = emit, cancel, validate
        self.save = save
        self.rounds = self.requests = self.reported = self.estimated = 0
        self.completed = self.failed = 0
        self.tool = ""
        self.plan = None  # Only the latest update made during this turn.
        self.include_usage = True

    def progress(self):
        self.emit(dict(type="task_progress", rounds=self.rounds, requests=self.requests,
                       reported=self.reported, estimated=self.estimated, completed=self.completed,
                       failed=self.failed, tool=self.tool))

    def boundary(self):
        if self.cancel.is_set():
            raise TaskStopped("任务已停止")
        self.validate()

    def account(self, usage, estimate):
        count = usage.get("total_tokens") if isinstance(usage, dict) else None
        if isinstance(count, int) and count > 0:
            self.reported += count
        else:
            self.estimated += estimate
        self.progress()

    def summary(self, reason):
        return f"{reason}。请核对结果后决定是否继续。"


class TaskRegistry:
    def __init__(self):
        self._lock = threading.Lock()
        self._runs = {}

    def start(self, session_id, task):
        with self._lock:
            if session_id in self._runs:
                return False
            self._runs[session_id] = task
            return True

    def finish(self, session_id, task):
        with self._lock:
            if self._runs.get(session_id) is task:
                del self._runs[session_id]

    def disconnect(self, session_id):
        with self._lock:
            current = self._runs.pop(session_id, None)
            if current:
                current.cancel.set()
