from __future__ import annotations

import pytest
from sorot_client import SorotApiError, SorotClient


def test_token_is_never_printed_in_repr_or_errors() -> None:
    secret = "sorot_super_secret_token_99999"
    client = SorotClient("http://127.0.0.1:1", token=secret)
    assert secret not in repr(client)

    with pytest.raises(SorotApiError) as exc_info:
        client.project("p1").items()
    assert secret not in str(exc_info.value)


def test_batches_and_suggest_contract() -> None:
    recorded: list[tuple[str, str, dict | None]] = []

    class FakeClient(SorotClient):
        def _request(self, method: str, path: str, body: dict | None = None):  # type: ignore[override]
            recorded.append((method, path, body))
            return {"ok": True}

    client = FakeClient("https://sorot.local", token="tok")
    proj = client.project("proj-1")
    batches = proj.items().batches(2)
    assert isinstance(batches, list)

    batch = [{"id": "i1", "hash": "h1"}, {"id": "i2", "hash": "h2"}]
    suggs = [
        {"id": "s1", "guidelineVersion": 1, "payload": []},
        {"id": "s2", "guidelineVersion": 1, "payload": []},
    ]
    res = proj.suggest(batch, suggs)
    assert len(res) == 2
    posts = [(m, p) for m, p, _ in recorded if m == "POST"]
    assert len(posts) == 2
    assert all(path == "/api/agent/suggestions" for _, path in posts)
    assert not any("revisions" in path and method == "POST" for method, path, _ in recorded)
