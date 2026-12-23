"""Runs the synthetic scenario harness and (optionally) writes the coverage report.

Set AUTERRA_SCENARIO_REPORT_DIR to write scenario-coverage.{json,md} there.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path

import pytest

from scenario_harness import BLOCKED, all_checks, build_report, load_catalog, make_env, render_markdown, run_check


@pytest.mark.parametrize("check", all_checks(), ids=lambda c: c.scenario)
def test_scenario(check, tmp_path):
    check.fn(make_env(tmp_path))


def test_registry_matches_catalog():
    ids = {s["id"] for s in load_catalog()}
    checks = [c.scenario for c in all_checks()]
    assert len(checks) == len(set(checks)), "one check per scenario"
    assert set(checks) <= ids and set(BLOCKED) <= ids
    assert not set(checks) & set(BLOCKED)
    assert all(c.coverage in {"FULL", "PARTIAL"} and c.covers and (c.coverage == "FULL" or c.gaps) for c in all_checks())


def test_coverage_report(tmp_path):
    results = {}
    for i, check in enumerate(all_checks()):
        (tmp_path / str(i)).mkdir()
        results[check.scenario] = run_check(check, tmp_path / str(i))
    report = build_report(results, datetime.now(timezone.utc))
    assert sum(report["totals"].values()) == len(load_catalog())
    assert report["totals"].get("FAIL", 0) == 0, [r for r in report["scenarios"] if r["status"] == "FAIL"]
    out = os.environ.get("AUTERRA_SCENARIO_REPORT_DIR")
    if out:
        target = Path(out)
        target.mkdir(parents=True, exist_ok=True)
        (target / "scenario-coverage.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        (target / "scenario-coverage.md").write_text(render_markdown(report), encoding="utf-8")
