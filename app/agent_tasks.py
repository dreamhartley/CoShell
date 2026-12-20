"""Per-run controls for the sidebar. A paused run retains its worker and SSH session."""
from __future__ import annotations

import threading
import time


class TaskStopped(Exception):
    """A safe boundary was reached. Do not retry a model or tool call."""


class AgentTask:
    def __init__(self, emit, cancel, validate, *, seconds=0, tokens=0, save=None):
        self.emit, self.cancel, self.validate = emit, cancel, validate
        self.save = save
        self.seconds, self.tokens = seconds, tokens
        self.started = time.monotonic()
        self.ready = threading.Event()
        self.ready.set()
        self.rounds = self.requests = self.reported = self.estimated = 0
        self.completed = self.failed = 0
        self.tool = ""
        self.paused = False
        self.include_usage = True

    def progress(self):
        self.emit(dict(type="task_progress", rounds=self.rounds, requests=self.requests,
                       reported=self.reported, estimated=self.estimated, completed=self.completed,
                       failed=self.failed, tool=self.tool, paused=self.paused))

    def boundary(self, expected=0):
        if not self.ready.is_set():
            self.paused = True
            self.progress()
            start = time.monotonic()
            while not self.ready.wait(0.1):
                if self.cancel.is_set():
                    raise TaskStopped("任务已停止")
            self.started += time.monotonic() - start
            self.paused = False
            self.progress()
        if self.cancel.is_set():
            raise TaskStopped("任务已停止")
        self.validate()
        if self.seconds and time.monotonic() - self.started >= self.seconds:
            raise TaskStopped("已达到任务时间上限")
        if self.tokens and self.reported + self.estimated + expected >= self.tokens:
            raise TaskStopped("已达到 Token 上限或剩余预算不足以发送下一次请求")

    def account(self, usage, estimate):
        count = usage.get("total_tokens") if isinstance(usage, dict) else None
        if isinstance(count, int) and count > 0:
            self.reported += count
        else:
            self.estimated += estimate
        self.progress()

    def summary(self, reason):
        return f"{reason}。已完成 {self.completed} 步，失败或被拒绝 {self.failed} 步。请核对结果后决定是否继续。"


class TaskRegistry:
    def __init__(self):
        self._lock = threading.Lock()
        self._runs = {}

    def start(self, session_id, task_id, task):
        with self._lock:
            if session_id in self._runs:
                return False
            self._runs[session_id] = (task_id, task)
            return True

    def control(self, session_id, task_id, pause):
        with self._lock:
            current = self._runs.get(session_id)
            if not current or current[0] != task_id:
                return False
            task = current[1]
            if pause:
                task.ready.clear()
            else:
                task.ready.set()
            return True

    def finish(self, session_id, task):
        with self._lock:
            if self._runs.get(session_id, (None, None))[1] is task:
                del self._runs[session_id]

    def disconnect(self, session_id):
        with self._lock:
            current = self._runs.pop(session_id, None)
            if current:
                current[1].cancel.set()
                current[1].ready.set()
