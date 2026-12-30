#!/usr/bin/env python3
"""Create portable Parquet sample packs for Sorot (20 rows/group for images, 500 for text)."""
from __future__ import annotations

import argparse
import json
from pathlib import Path


def build_manifest(source: str, count: int, has_images: bool) -> dict[str, object]:
    return {
        "sorot_pack": 1,
        "source": source,
        "count": count,
        "row_group_size": 20 if has_images else 500,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build a Sorot sample pack manifest/parquet.")
    parser.add_argument("--hf", required=True, help="Hugging Face dataset id (owner/name)")
    parser.add_argument("--split", default="train")
    parser.add_argument("--count", type=int, default=500)
    parser.add_argument("--images", action="store_true")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    manifest = build_manifest(f"{args.hf}:{args.split}", args.count, args.images)
    out.with_suffix(".manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Wrote manifest for {manifest['source']} (row_group_size={manifest['row_group_size']})")


if __name__ == "__main__":
    main()
