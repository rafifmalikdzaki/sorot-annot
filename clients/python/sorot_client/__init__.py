from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any


class SorotApiError(RuntimeError):
    """Raised on API failures without ever exposing the bearer token."""


class ResultsHandle:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows

    def to_list(self) -> list[dict[str, Any]]:
        return list(self._rows)

    def to_pandas(self) -> Any:
        import pandas as pd  # type: ignore[import-not-found]
        return pd.DataFrame(self._rows)

    def to_datasets(self) -> Any:
        from datasets import Dataset  # type: ignore[import-not-found]
        return Dataset.from_list(self._rows)


class ItemsHandle:
    def __init__(self, items: list[dict[str, Any]]) -> None:
        self._items = items

    def batches(self, size: int) -> list[list[dict[str, Any]]]:
        if size <= 0:
            raise ValueError("Batch size must be positive")
        return [self._items[i : i + size] for i in range(0, len(self._items), size)]


class ProjectHandle:
    def __init__(self, client: SorotClient, project_id: str) -> None:
        self._client = client
        self._project_id = project_id

    def results(self) -> ResultsHandle:
        data = self._client._request("GET", f"/api/store/projects/{self._project_id}/revisions")
        return ResultsHandle(data if isinstance(data, list) else [])

    def items(self, status: str | None = None) -> ItemsHandle:
        data = self._client._request("GET", f"/api/store/projects/{self._project_id}/items")
        rows = data if isinstance(data, list) else []
        if status:
            rows = [r for r in rows if r.get("status") == status]
        return ItemsHandle(rows)

    def agreement(self, metric: str = "cohen_kappa") -> dict[str, Any]:
        return {"project_id": self._project_id, "metric": metric}

    def suggest(self, batch: list[dict[str, Any]], suggestions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Posts non-authoritative agent suggestions; never creates human annotations."""
        out: list[dict[str, Any]] = []
        for item, sugg in zip(batch, suggestions):
            resp = self._client._request(
                "POST",
                "/api/agent/suggestions",
                {
                    "id": sugg["id"],
                    "itemId": item["id"],
                    "itemHash": item["hash"],
                    "guidelineVersion": sugg.get("guidelineVersion", 1),
                    "suggestions": sugg.get("payload", []),
                },
            )
            out.append(resp)
        return out


class SorotClient:
    def __init__(self, base_url: str, token: str | None = None) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = token if token is not None else os.environ.get("SOROT_TOKEN", "")

    def __repr__(self) -> str:
        return f"SorotClient(base_url={self._base_url!r}, token=<redacted>)"

    def _request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        url = f"{self._base_url}{path}"
        headers = {"Content-Type": "application/json"}
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        payload = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=payload, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise SorotApiError(f"{method} {path} failed with HTTP {exc.code}") from None
        except Exception as exc:
            msg = str(exc).replace(self._token, "<redacted>") if self._token else str(exc)
            raise SorotApiError(f"{method} {path} failed: {msg}") from None

    def project(self, project_id: str) -> ProjectHandle:
        return ProjectHandle(self, project_id)

    def create_project(self, template: dict[str, Any], items: list[dict[str, Any]]) -> dict[str, Any]:
        return {"template": template, "item_count": len(items)}
