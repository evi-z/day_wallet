from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from typing import Any

from app.errors import CoreError
from app.settings import settings


class CoreWorker:
    """Long-lived internal Node process with a minimal JSON-lines IPC contract."""

    def __init__(self, script_path=None, node_bin: str | None = None, timeout: float = 10):
        self.timeout = timeout
        self.script_path = script_path or settings.core_worker_path
        self.node_bin = node_bin or settings.node_bin
        self._process: subprocess.Popen[str] | None = None
        self._lock = threading.Lock()
        self._counter = 0

    def start(self) -> None:
        with self._lock:
            self._start_unlocked()

    def _start_unlocked(self) -> None:
        if self._process and self._process.poll() is None:
            return
        try:
            self._process = subprocess.Popen(
                [self.node_bin, str(self.script_path)],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=sys.stderr,
                env={k: os.environ[k] for k in ("PATH", "TZ", "SystemRoot") if k in os.environ},
                encoding="utf-8",
                bufsize=1,
            )
        except OSError as exc:
            raise CoreError(f"Не удалось запустить Node-ядро: {exc}") from exc
        try:
            health = self._call_unlocked("health", {})
        except Exception:
            self._stop_unlocked()
            raise
        if not isinstance(health, dict) or health.get("contractVersion") != settings.core_contract_version:
            self._stop_unlocked()
            raise CoreError(
                "Несовместимая версия контракта ядра",
                code="contract_version_mismatch",
            )

    def _call_unlocked(self, op: str, payload: dict[str, Any]) -> Any:
        assert self._process and self._process.stdin and self._process.stdout
        self._counter += 1
        request_id = self._counter
        request = {
            "id": request_id,
            "version": settings.core_contract_version,
            "op": op,
            "payload": payload,
        }
        # Bound both pipe writes and reads, including the startup handshake.
        timer = threading.Timer(self.timeout, self._process.kill)
        timer.start()
        try:
            self._process.stdin.write(json.dumps(request, ensure_ascii=False) + "\n")
            self._process.stdin.flush()
            line = self._process.stdout.readline()
        except (BrokenPipeError, OSError) as exc:
            raise CoreError(f"Node-ядро недоступно: {exc}", code="core_unavailable", status_code=503) from exc
        finally:
            timer.cancel()
            timer.join()
        if not line:
            raise CoreError("Node-ядро закрыло соединение", code="core_unavailable", status_code=503)
        try:
            response = json.loads(line)
        except json.JSONDecodeError as exc:
            raise CoreError(f"Некорректный ответ Node-ядра: {exc}") from exc
        if not isinstance(response, dict) or response.get("id") != request_id:
            raise CoreError("Нарушен порядок ответов Node-ядра", code="core_protocol_error")
        if "error" in response:
            error = response["error"]
            code = error.get("code", "core_error")
            status = 503 if code in {"core_unavailable", "contract_version_mismatch"} else 500
            raise CoreError(error.get("message", "Ошибка расчёта ядра"), code=code, status_code=status)
        return response.get("result")

    def call(self, op: str, payload: dict[str, Any]) -> Any:
        with self._lock:
            self._start_unlocked()
            try:
                return self._call_unlocked(op, payload)
            except CoreError:
                self._stop_unlocked()
                raise

    def _stop_unlocked(self) -> None:
        process, self._process = self._process, None
        if process:
            with process:
                if process.poll() is None:
                    process.kill()

    def close(self) -> None:
        with self._lock:
            self._stop_unlocked()


worker = CoreWorker()
