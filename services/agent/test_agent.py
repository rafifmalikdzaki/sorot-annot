from __future__ import annotations

import hashlib
from fastapi.testclient import TestClient

from app import create_agent_app, resolve_quote_offsets


def _tok_entry(project_id: str, agent_id: str) -> dict[str, object]:
    return {"project_id": project_id, "agent_id": agent_id, "revoked": False}


def test_five_mcp_tools_and_isolation_guards() -> None:
    raw = "sorot_agent_test_token_123"
    tok_hash = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    app = create_agent_app(
        tokens={tok_hash: _tok_entry("proj-1", "ag-1")},
        items_by_project={
            "proj-1": [
                {
                    "id": "i1",
                    "hash": "h1",
                    "guideline_version": 2,
                    "content": {"text": "wifi wifi lambat sekali"},
                    "human_label": "SECRET_DO_NOT_EXPOSE",
                }
            ]
        },
        progress_by_project={"proj-1": {"total": 25, "done": 10}},
        agreement_by_project={"proj-1": {"round_closed": False, "n": 15, "kappa": 0.7}},
    )
    assert set(app.state.mcp_tools.keys()) == {
        "get_work_batch",
        "suggest_annotations",
        "flag_item",
        "get_progress",
        "get_agreement_summary",
    }

    client = TestClient(app)
    hdr = {"Authorization": f"Bearer {raw}"}

    # Work batch never leaks human labels
    batch = client.get("/tools/work-batch", headers=hdr)
    assert batch.status_code == 200
    assert "SECRET_DO_NOT_EXPOSE" not in batch.text

    # Agent cannot read human labels endpoint
    assert client.get("/tools/human-labels", headers=hdr).status_code == 403

    # Server computes exact offset for nth quote occurrence
    assert resolve_quote_offsets("wifi wifi lambat", "wifi", 2) == (5, 9)
    ok = client.post(
        "/tools/suggest",
        headers=hdr,
        json={"item_id": "i1", "item_hash": "h1", "guideline_version": 2, "label": "NEG", "quote": "wifi", "occurrence": 2},
    )
    assert ok.status_code == 200
    assert ok.json()["suggestion"]["start"] == 5
    assert ok.json()["suggestion"]["end"] == 9

    # Rejects stale hash or stale guideline version
    assert (
        client.post(
            "/tools/suggest",
            headers=hdr,
            json={"item_id": "i1", "item_hash": "OLD", "guideline_version": 2, "label": "NEG", "quote": "wifi"},
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/tools/suggest",
            headers=hdr,
            json={"item_id": "i1", "item_hash": "h1", "guideline_version": 1, "label": "NEG", "quote": "wifi"},
        ).status_code
        == 409
    )

    # Flag & progress work
    assert client.post("/tools/flag", headers=hdr, json={"item_id": "i1", "reason": "ambiguous"}).status_code == 200
    assert client.get("/tools/progress", headers=hdr).json()["total"] == 25

    # Agreement refused until round closed and n >= 20
    assert client.get("/tools/agreement", headers=hdr).status_code == 403
