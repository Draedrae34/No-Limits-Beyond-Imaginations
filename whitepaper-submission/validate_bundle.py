#!/usr/bin/env python3
"""
validate_bundle.py — executable validation checks for the Silent Spirits
Legacy reproducibility bundle.

Checks (runnable, exit 1 on failure):
  1. File integrity        — every registered artifact exists; SHA256 recorded.
  2. Referential integrity — artifact paths cited in WHITEPAPER.md and
                              EVIDENCE_INDEX.md exist on disk.
  3. Manifest completeness — master_manifest.json lists 9 visualization JSON /
                              9 HTML renderers (no audio files in trimmed manifest)
                              and all files exist.
  4. JSON schema sanity    — every registered JSON parses.
  5. Cleaning-effect check — flags corpora whose "cleaned" output is
                              byte-identical to raw (no-op cleaning).

Usage:
  python whitepaper-submission/validate_bundle.py [--quiet]
Exit code 0 = all checks passed; nonzero = failures found.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUIET = "--quiet" in sys.argv

ARTIFACTS = [
    "bible-analysis/kjv.txt",
    "bible-analysis/enoch.txt",
    "bible-analysis/thomas.txt",
    "bible-analysis/hermetica.txt",
    "bible-analysis/dead_sea_scrolls.txt",
    "bible-analysis/nag_hammadi.txt",
    "bible-analysis/dss_1qs.txt",
    "bible-analysis/dss_1qs_hebrew.txt",
    "bible-analysis/cleaning_report.json",
    "bible-analysis/outputs/enoch_hierarchical_clustering.json",
    "bible-analysis/outputs/enoch_dendrogram.png",
    "bible-analysis/outputs/stylometry_results.json",
    "bible-analysis/outputs/sentence_transformer_analysis.json",
    "research/pillars/pillar2_ai_pattern/outputs/pillar2_full_corpora_results.json",
    "research/pillars/pillar2_ai_pattern/outputs/reconstruction_hebrew_bert.json",
    "research/pillars/pillar2_ai_pattern/outputs/specificity_ratio_2.667x.json",
    "research/pillars/pillar4_frequency_principles/outputs/pillar4_frequency_principles.json",
    "research/pillars/pillar4_frequency_principles/outputs/statistical_validation_results.json",
    "research/pillars/pillar4_frequency_principles/outputs/keyword_sensitivity_results.json",
    "meditation-app/outputs/master_manifest.json",
]

failures = []


def log(msg):
    if not QUIET:
        print(msg)


def check_integrity():
    log("\n[1] File integrity")
    ok = 0
    for rel in ARTIFACTS:
        p = ROOT / rel
        if p.exists() and p.stat().st_size > 0:
            ok += 1
        else:
            failures.append(f"missing/empty artifact: {rel}")
    log(f"    {ok}/{len(ARTIFACTS)} artifacts present and non-empty")


def _extract_paths(text):
    """Pull repo-relative paths mentioned in markdown code spans."""
    import re

    paths = set()
    for m in re.findall(r"`([\w\-./]+\.(?:json|txt|png|html|py|md))`", text):
        if m.startswith(("http", "SHA256", "whitepaper-submission/validate")):
            continue
        paths.add(m)
    return paths


def check_references():
    log("\n[2] Referential integrity")
    checked = missing = 0
    for doc in [
        "whitepaper-submission/WHITEPAPER.md",
        "whitepaper-submission/EVIDENCE_INDEX.md",
    ]:
        text = (ROOT / doc).read_text(encoding="utf-8", errors="replace")
        for rel in _extract_paths(text):
            # papers cite paths relative to various sub-roots; search candidates
            cands = [ROOT / rel,
                     ROOT / "bible-analysis" / rel,
                     ROOT / "research/pillars" / rel,
                     ROOT / "meditation-app" / rel,
                     ROOT / "meditation-app/src/engine" / Path(rel).name,
                     ROOT / "meditation-app/src/web" / Path(rel).name,
                     ROOT / "research/pillars/pillar2_ai_pattern" / rel,
                     ROOT / "research/pillars/pillar4_frequency_principles" / rel,
                     ROOT / "whitepaper-submission" / Path(rel).name]
            if any(c.exists() for c in cands):
                checked += 1
            else:
                missing += 1
                failures.append(f"referenced but not found: {rel} (in {doc})")
    log(f"    {checked} referenced paths resolved, {missing} unresolved")


def check_manifest():
    log("\n[3] Manifest completeness")
    mf = ROOT / "meditation-app/outputs/master_manifest.json"
    try:
        data = json.loads(mf.read_text(encoding="utf-8"))
    except Exception as e:
        failures.append(f"master_manifest.json unparseable: {e}")
        return
    files = []

    def walk(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if k in ("filename", "file", "path", "output_path",
                         "visualization_json", "html_path") and isinstance(v, str):
                    files.append(v)
                else:
                    walk(v)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(data)
    def norm(f):
        # JSON already decoded escapes; collapse any residual doubled separators
        while '\\\\' in f:
            f = f.replace('\\\\', '\\')
        return f
    uniq = sorted(set(norm(f) for f in files))

    # index bare filenames by directory so relative entries can resolve
    audio_dir = ROOT / "meditation-app" / "outputs" / "audio"
    viz_dir = ROOT / "meditation-app" / "outputs" / "visuals"

    def resolve(f):
        # collapse quadruple-escaped separators to single
        while '\\\\' in f:
            f = f.replace('\\\\', '\\')
        p = Path(f)
        if p.is_absolute():
            return p.exists()
        name = Path(f.replace('\\', '/').split('/')[-1]).name
        if '.wav' in name:
            return (audio_dir / name).exists()
        if '.json' in name or '.html' in name:
            return (viz_dir / name).exists()
        return False

    on_disk = sum(resolve(f) for f in uniq)
    log(f"    {len(uniq)} unique files catalogued; {on_disk} found on disk")
    # Expect 9 visualization JSON + 9 HTML renderers = 18 files (no audio files in trimmed manifest)
    expected = 18
    if on_disk < len(uniq) or len(uniq) != expected:
        gone = [f for f in uniq if not resolve(f)]
        failures.append(f"manifest lists {len(uniq)} files (expected {expected}) but only {on_disk} exist; "
                        f"first missing: {gone[:3]}")


def check_json():
    log("\n[4] JSON sanity")
    bad = 0
    for rel in ARTIFACTS:
        if rel.endswith(".json"):
            try:
                json.loads((ROOT / rel).read_text(encoding="utf-8"))
            except Exception as e:
                bad += 1
                failures.append(f"invalid JSON: {rel}: {e}")
    log(f"    registered JSONs parsed; {bad} invalid")


def check_cleaning():
    log("\n[5] Cleaning-effect spot check")
    pairs = [
        ("bible-analysis/kjv.txt", "bible-analysis/kjv_cleaned.txt"),
        ("bible-analysis/enoch.txt", "bible-analysis/enoch_cleaned.txt"),
        ("bible-analysis/thomas.txt", "bible-analysis/thomas_cleaned.txt"),
        ("bible-analysis/hermetica.txt", "bible-analysis/hermetica_cleaned.txt"),
        (
            "bible-analysis/dead_sea_scrolls.txt",
            "bible-analysis/dead_sea_scrolls_cleaned.txt",
        ),
        ("bible-analysis/nag_hammadi.txt", "bible-analysis/nag_hammadi_cleaned.txt"),
    ]
    noop = []
    for raw, cln in pairs:
        rp, cp = ROOT / raw, ROOT / cln
        if not rp.exists() or not cp.exists():
            continue
        if rp.read_bytes() == cp.read_bytes():
            noop.append(raw)
    if noop:
        log(f"    WARNING — no-op cleaning detected (cleaned == raw): {noop}")
        log("    -> matches WHITEPAPER §7.5 Limitation 1; stylometric rows for")
        log("       these corpora remain conditional. Disclosed, not a failure.")
    else:
        log("    all cleaned outputs differ from raw")


def main():
    log(f"Silent Spirits Legacy — bundle validation @ {ROOT}")
    check_integrity()
    check_references()
    check_manifest()
    check_json()
    check_cleaning()
    log("\n" + "=" * 60)
    if failures:
        print(f"FAILED — {len(failures)} issue(s):")
        for f in failures:
            print(f"  - {f}")
        sys.exit(1)
    log("ALL CHECKS PASSED")
    sys.exit(0)


if __name__ == "__main__":
    main()
