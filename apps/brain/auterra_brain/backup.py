"""PostgreSQL + document blob backup/restore with manifest integrity verification.

Backups contain sensitive business data: store them only on encrypted, access-
controlled storage. Passwords are passed via PGPASSWORD env, never argv/logs.
No secret is included in manifests.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import glob
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.parse import unquote, urlsplit

MANIFEST = "manifest.json"
DUMP = "brain.dump"


class BackupError(RuntimeError):
    pass


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def find_pg_tool(name: str) -> str:
    env_bin = os.environ.get("AUTERRA_BRAIN_PG_BIN")
    candidates: list[Path] = []
    if env_bin:
        candidates.append(Path(env_bin) / (name + (".exe" if os.name == "nt" else "")))
    found = shutil.which(name)
    if found:
        candidates.append(Path(found))
    if os.name == "nt":
        for base in glob.glob(r"C:\Program Files\PostgreSQL\*\bin"):
            candidates.append(Path(base) / (name + ".exe"))
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    raise BackupError(f"PostgreSQL tool '{name}' not found (set AUTERRA_BRAIN_PG_BIN)")


def _conn_args(dsn: str) -> tuple[list[str], dict]:
    if not dsn.startswith(("postgres://", "postgresql://")):
        raise BackupError("only postgresql:// DSN is supported for backup/restore")
    parsed = urlsplit(dsn)
    if not parsed.hostname or not parsed.username or not parsed.path.lstrip("/"):
        raise BackupError("DSN must include user, host, and database")
    args = ["--host", parsed.hostname, "--port", str(parsed.port or 5432), "--username", unquote(parsed.username), "--dbname", unquote(parsed.path.lstrip("/"))]
    env = dict(os.environ)
    if parsed.password:
        env["PGPASSWORD"] = unquote(parsed.password)
    return args, env


def _run_tool(tool: str, args: list[str], env: dict, timeout: int = 600) -> None:
    try:
        completed = subprocess.run([tool, *args], env=env, capture_output=True, text=True, timeout=timeout, shell=False)
    except subprocess.TimeoutExpired:
        raise BackupError(f"{Path(tool).name} timed out")
    if completed.returncode != 0:
        # stderr can contain server details but not the password; keep message bounded.
        raise BackupError(f"{Path(tool).name} failed (exit {completed.returncode}): {completed.stderr.strip()[:500]}")


def backup(*, dsn: str, documents_dir: str | Path, out_root: str | Path, keep: int = 7, pg_dump: str | None = None) -> Path:
    docs = Path(documents_dir)
    root = Path(out_root)
    root.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    target = root / stamp
    stage = root / (".tmp-" + stamp)
    if target.exists() or stage.exists():
        raise BackupError("backup target already exists")
    stage.mkdir()
    try:
        args, env = _conn_args(dsn)
        _run_tool(pg_dump or find_pg_tool("pg_dump"), ["--format", "custom", "--no-owner", "--no-privileges", "--file", str(stage / DUMP), *args], env)
        docs_out = stage / "documents"
        docs_out.mkdir()
        entries = []
        if docs.exists():
            for path in sorted(p for p in docs.rglob("*") if p.is_file()):
                rel = path.relative_to(docs).as_posix()
                dest = docs_out / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
                digest = _sha256_file(path)
                if _sha256_file(dest) != digest:
                    raise BackupError("document copy digest mismatch")
                entries.append({"path": rel, "sha256": digest, "size": path.stat().st_size})
        manifest = {"format_version": 1, "created_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"), "dump": {"file": DUMP, "sha256": _sha256_file(stage / DUMP), "size": (stage / DUMP).stat().st_size}, "documents": entries}
        (stage / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(stage, target)
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    recoverable = sorted(p for p in root.iterdir() if p.is_dir() and p.name != stage.name and (p / MANIFEST).is_file())
    for old in recoverable[:-max(1, int(keep))]:
        resolved = old.resolve()
        if root.resolve() in resolved.parents:
            shutil.rmtree(old)
    return target


def verify_backup(backup_dir: str | Path) -> dict:
    root = Path(backup_dir)
    manifest_path = root / MANIFEST
    if not manifest_path.is_file():
        raise BackupError("manifest.json is missing")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        raise BackupError("manifest.json is invalid")
    if manifest.get("format_version") != 1:
        raise BackupError("unsupported backup format_version")
    dump = manifest.get("dump") or {}
    dump_path = root / str(dump.get("file", ""))
    if dump.get("file") != DUMP or not dump_path.is_file() or _sha256_file(dump_path) != dump.get("sha256"):
        raise BackupError("database dump integrity verification failed")
    for entry in manifest.get("documents", []):
        rel = entry.get("path", "")
        if not rel or rel.startswith("/") or ".." in Path(rel).parts:
            raise BackupError("unsafe document path in manifest")
        path = root / "documents" / rel
        if not path.is_file() or _sha256_file(path) != entry.get("sha256"):
            raise BackupError(f"document blob integrity verification failed: {rel}")
    return manifest


def restore_backup(*, backup_dir: str | Path, dsn: str, documents_dir: str | Path, pg_restore: str | None = None) -> dict:
    source = Path(backup_dir)
    manifest = verify_backup(source)
    target_docs = Path(documents_dir)
    if target_docs.exists() and any(target_docs.iterdir()):
        raise BackupError("restore target documents directory must be empty")
    target_docs.mkdir(parents=True, exist_ok=True)
    args, env = _conn_args(dsn)
    _run_tool(pg_restore or find_pg_tool("pg_restore"), ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--exit-on-error", *args, str(source / DUMP)], env)
    for entry in manifest.get("documents", []):
        rel = entry["path"]
        src = source / "documents" / rel
        dest = target_docs / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest)
        if _sha256_file(dest) != entry["sha256"]:
            raise BackupError(f"restored document digest mismatch: {rel}")
    return manifest


def prune(root: str | Path, keep: int) -> list[str]:
    rootp = Path(root)
    if not rootp.exists():
        return []
    candidates = sorted(p for p in rootp.iterdir() if p.is_dir() and (p / MANIFEST).is_file())
    removed = []
    for old in candidates[:-max(1, int(keep))]:
        if rootp.resolve() in old.resolve().parents:
            shutil.rmtree(old)
            removed.append(old.name)
    return removed


def _dsn_from_env(env_name: str) -> str:
    value = os.environ.get(env_name)
    if not value:
        raise BackupError(f"environment variable {env_name} is required")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m auterra_brain.backup", description="AUTERRA Brain PostgreSQL + document backup/restore")
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("backup")
    b.add_argument("--database-url-env", default="AUTERRA_BRAIN_DATABASE_URL")
    b.add_argument("--documents-dir", required=True)
    b.add_argument("--out", required=True)
    b.add_argument("--keep", type=int, default=7)
    r = sub.add_parser("restore")
    r.add_argument("backup_dir")
    r.add_argument("--database-url-env", default="AUTERRA_BRAIN_RESTORE_DATABASE_URL")
    r.add_argument("--documents-dir", required=True)
    v = sub.add_parser("verify")
    v.add_argument("backup_dir")
    p = sub.add_parser("prune")
    p.add_argument("--root", required=True)
    p.add_argument("--keep", type=int, default=7)
    args = parser.parse_args(argv)
    try:
        if args.command == "backup":
            target = backup(dsn=_dsn_from_env(args.database_url_env), documents_dir=args.documents_dir, out_root=args.out, keep=args.keep)
            print(f"backup created: {target.name}")
        elif args.command == "restore":
            manifest = restore_backup(backup_dir=args.backup_dir, dsn=_dsn_from_env(args.database_url_env), documents_dir=args.documents_dir)
            print(f"restore complete: {len(manifest.get('documents', []))} document(s), created_at={manifest.get('created_at')}")
        elif args.command == "verify":
            manifest = verify_backup(args.backup_dir)
            print(f"backup verified: {len(manifest.get('documents', []))} document(s), created_at={manifest.get('created_at')}")
        elif args.command == "prune":
            print("removed:", ", ".join(prune(args.root, args.keep)) or "none")
        return 0
    except BackupError as exc:
        print("backup error:", str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
