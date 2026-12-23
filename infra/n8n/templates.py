"""AUTERRA n8n business-workflow templates: lint, render, fingerprint.

  python infra/n8n/templates.py lint
  python infra/n8n/templates.py render --out data/n8n/rendered   (reads AUTERRA_BRAIN_FACADE_URL,
         AUTERRA_N8N_WEBHOOK_SECRET, AUTERRA_TELEGRAM_CHAT_ID from the environment)

Rendered files are imported with `n8n import:workflow --separate --input=<dir>` and then reviewed and
registered (dry-run → approve SHA-256) in the AUTERRA Automation Center. Uses the same linter and
fingerprint as Brain so CI and runtime agree.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "apps" / "brain"))

from auterra_brain.workflows import WEBHOOK_NODE, lint_workflow, workflow_fingerprint  # noqa: E402

TEMPLATE_DIR = Path(__file__).resolve().parent / "workflows"
FACADE_PLACEHOLDER = "__AUTERRA_BRAIN_FACADE_URL__"
PLACEHOLDERS = {FACADE_PLACEHOLDER: "AUTERRA_BRAIN_FACADE_URL", "__AUTERRA_N8N_WEBHOOK_SECRET__": "AUTERRA_N8N_WEBHOOK_SECRET", "__AUTERRA_TELEGRAM_CHAT_ID__": "AUTERRA_TELEGRAM_CHAT_ID"}
_PLACEHOLDER = re.compile(r"__AUTERRA_[A-Z0-9_]+__")
_SEMVER = re.compile(r"^\d+\.\d+\.\d+$")


def load_templates(directory: Path = TEMPLATE_DIR) -> dict[str, dict]:
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted(directory.glob("*.json"))}


def template_problems(key: str, wf: dict) -> list[str]:
    problems = [f"{v['node']}: {v['rule']} ({v['type']})" for v in lint_workflow(wf, FACADE_PLACEHOLDER)]
    meta = wf.get("meta") or {}
    if meta.get("auterra_template") != key:
        problems.append("meta.auterra_template must equal the file name")
    if not _SEMVER.match(str(meta.get("auterra_version") or "")):
        problems.append("meta.auterra_version must be semver")
    if wf.get("active") is not False:
        problems.append("templates must be imported inactive")
    for node in wf.get("nodes") or []:
        params = node.get("parameters") or {}
        if node.get("type") == WEBHOOK_NODE:
            if params.get("authentication") != "headerAuth" or not str(params.get("path", "")).startswith("auterra/"):
                problems.append(f"{node.get('name')}: webhook must use headerAuth and an auterra/ path")
        if node.get("type") == "n8n-nodes-base.crypto" and params.get("secret") != "__AUTERRA_N8N_WEBHOOK_SECRET__":
            problems.append(f"{node.get('name')}: signing secret must be the placeholder, never a literal")
    names = {n.get("name") for n in wf.get("nodes") or []}
    for source, outputs in (wf.get("connections") or {}).items():
        targets = {c["node"] for branch in outputs.get("main", []) for c in branch}
        if source not in names or not targets <= names:
            problems.append(f"connection references unknown node from {source}")
    return problems


def render(wf: dict, values: dict[str, str]) -> dict:
    text = json.dumps(wf, ensure_ascii=False)
    for placeholder, env_name in PLACEHOLDERS.items():
        value = values.get(env_name)
        if not value:
            raise SystemExit(f"{env_name} is required to render templates")
        text = text.replace(placeholder, json.dumps(value, ensure_ascii=False)[1:-1])
    leftover = _PLACEHOLDER.findall(text)
    if leftover:
        raise SystemExit(f"unrendered placeholders: {sorted(set(leftover))}")
    return json.loads(text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("lint")
    render_cmd = sub.add_parser("render")
    render_cmd.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    templates = load_templates()
    failed = {key: template_problems(key, wf) for key, wf in templates.items()}
    failed = {k: v for k, v in failed.items() if v}
    for key, problems in failed.items():
        for problem in problems:
            print(f"FAIL {key}: {problem}")
    if failed:
        return 1
    if args.command == "lint":
        print(f"OK {len(templates)} templates")
        return 0
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for key, wf in templates.items():
        rendered = render(wf, dict(os.environ))
        lint = lint_workflow(rendered, os.environ["AUTERRA_BRAIN_FACADE_URL"])
        if lint:
            print(f"FAIL {key}: rendered workflow violates policy: {lint}")
            return 1
        (out / f"{key}.json").write_text(json.dumps(rendered, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"{key} {wf['meta']['auterra_version']} sha256={workflow_fingerprint(rendered)}")
    print(f"Import: n8n import:workflow --separate --input={out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
