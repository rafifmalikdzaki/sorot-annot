from __future__ import annotations

from pathlib import Path
import re

ROOT = Path(__file__).parent

SKILL_PROMPTS = {
    "sorot-annotator-assist": {
        "should_trigger": [
            "Suggest draft span labels for batch 1 in Sorot",
            "Flag ambiguous items using get_work_batch",
            "Help pre-label sentiment texts as model suggestions",
            "Run suggest_annotations with verbatim quote occurrence",
            "Create draft suggestions without reading human labels",
        ],
        "should_not_trigger": [
            "Refactor a CSS grid layout in Tailwind",
            "Deploy Postgres to a VPS with Caddy",
            "Write a Python quicksort benchmark",
            "Export my personal calendar events",
            "Generate a logo SVG for a coffee shop",
        ],
    },
    "sorot-quality-audit": {
        "should_trigger": [
            "Check Cohen Kappa summary for a closed Sorot round",
            "Audit whether hidden test questions leaked into Kappa",
            "Explain the random agreementSet size for my thesis",
            "Check if 20 items are ready for get_agreement_summary",
            "Review Wilson confidence interval for annotator quality",
        ],
        "should_not_trigger": [
            "Convert a PNG image into WebP",
            "Fix a CSS sticky sidebar bug",
            "Add a new git remote branch",
            "Translate an email into Japanese",
            "Write a SQL backup script",
        ],
    },
    "sorot-schema-prep": {
        "should_trigger": [
            "Prepare a CSV with email and NIM columns for Sorot import",
            "Fix ambiguous 03/04 dates before applying Sorot schema",
            "Check leading-zero student IDs in dataset schema inference",
            "Handle quarantined duplicate rows during CSV import",
            "Detect UTF-16 vs Unicode code-point span offsets on import",
        ],
        "should_not_trigger": [
            "Tune hyperparameters of a neural network",
            "Restart a systemd service on Ubuntu",
            "Render a KaTeX matrix equation",
            "Debug an OAuth PKCE callback error",
            "Paint a segmentation mask brush",
        ],
    },
    "sorot-export-check": {
        "should_trigger": [
            "Check losses before exporting CoNLL BIO from Sorot",
            "Verify YOLO data.yaml does not include a path key",
            "Audit PaddleOCR Label.txt for unreadable ### markers",
            "Check Excel formula neutralization count on CSV export",
            "Inspect sorot-convert plan before running export",
        ],
        "should_not_trigger": [
            "Configure SMTP DKIM records in DNS",
            "Invite a new annotator via magic link",
            "Write a unit test for React Aria Button",
            "Set up TOTP recovery codes for admin",
            "Downsample a 3D LiDAR point cloud",
        ],
    },
}


def test_all_four_skills_follow_spec_and_trigger_coverage() -> None:
    assert len(SKILL_PROMPTS) == 4
    for skill_name, cases in SKILL_PROMPTS.items():
        path = ROOT / skill_name / "SKILL.md"
        assert path.exists(), f"Missing {path}"
        text = path.read_text(encoding="utf-8")
        m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
        assert m, f"Missing YAML frontmatter in {skill_name}"
        front = m.group(1)
        assert f"name: {skill_name}" in front
        assert "description:" in front
        assert len(cases["should_trigger"]) >= 5
        assert len(cases["should_not_trigger"]) >= 5
