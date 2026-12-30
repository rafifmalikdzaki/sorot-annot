"""SorotServerGateway communicates strictly through scoped agent bearer tokens."""
from __future__ import annotations

from typing import Any
import httpx


class SorotServerGateway:
    def __init__(self, base_url: str, timeout: float = 10.0) -> None:
        self._base = base_url.rstrip("/")
        self._timeout = timeout

    def fetch_work_batch(self, token: str) -> dict[str, Any]:
        with httpx.Client(timeout=self._timeout) as client:
            res = client.get(f"{self._base}/api/agent/work-batch", headers={"Authorization": f"Bearer {token}"})
            res.raise_for_status()
            return res.json()

    def post_suggestion(self, token: str, payload: dict[str, Any]) -> dict[str, Any]:
        with httpx.Client(timeout=self._timeout) as client:
            res = client.post(
                f"{self._base}/api/agent/suggestions",
                headers={"Authorization": f"Bearer {token}"},
                json=payload,
            )
            res.raise_for_status()
            return res.json()

    def try_read_human_labels(self, token: str) -> httpx.Response:
        with httpx.Client(timeout=self._timeout) as client:
            return client.get(f"{self._base}/api/agent/human-labels", headers={"Authorization": f"Bearer {token}"})
