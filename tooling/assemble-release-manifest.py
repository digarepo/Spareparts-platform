#!/usr/bin/env python3
"""Assemble a signed-release manifest from image build evidence.

Reads the per-image release evidence files produced by the deploy-images
workflow (``<name>-release.txt`` with ``reference=image@digest`` lines) and
writes the manifest the promoter verifies and applies. Used by the release
lane workflows; runnable locally for rehearsal and inspection.

Usage:
  python3 tooling/assemble-release-manifest.py \
    --evidence-dir image-evidence --lane staging --sequence 7 \
    --commit <sha> --run-id <id> --repository owner/repo --out manifest.json
"""

import argparse
import json
import sys


def evidence_reference(evidence_dir: str, name: str) -> str:
    path = f"{evidence_dir}/{name}-release.txt"
    values = {}
    try:
        with open(path) as handle:
            for line in handle:
                if "=" in line:
                    key, _, value = line.strip().partition("=")
                    values[key] = value
    except FileNotFoundError:
        raise SystemExit(f"evidence file missing for {name}: {path}")
    reference = values.get("reference", "")
    if "@sha256:" not in reference:
        raise SystemExit(f"digest evidence missing or malformed for {name}: {path}")
    return reference


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--evidence-dir", required=True)
    parser.add_argument("--lane", required=True, choices=["staging", "production"])
    parser.add_argument("--sequence", required=True, type=int)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--approval", default="")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    if len(args.commit) != 40:
        raise SystemExit("commit must be the full 40-character sha")

    manifest = {
        "sequence": args.sequence,
        "lane": args.lane,
        "sourceCommit": args.commit,
        "apiImage": evidence_reference(args.evidence_dir, "api"),
        "storefrontImage": evidence_reference(args.evidence_dir, "storefront"),
        "merchantImage": evidence_reference(args.evidence_dir, "merchant-dashboard"),
        "adminImage": evidence_reference(args.evidence_dir, "platform-admin"),
        "workflowRun": f"https://github.com/{args.repository}/actions/runs/{args.run_id}",
        "migrationApproval": args.approval,
    }
    with open(args.out, "w") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
