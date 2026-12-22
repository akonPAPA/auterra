from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import pytest

from auterra_brain.api import build_runtime
from auterra_brain.backup import BackupError, backup, find_pg_tool, prune, restore_backup, verify_backup
from conftest import make_tokens


def _with_db(dsn: str, name: str) -> str:
    p = urlsplit(dsn)
    return urlunsplit((p.scheme, p.netloc, "/" + name, p.query, p.fragment))


def _admin_exec(dsn: str, statement: str, name: str):
    import psycopg
    from psycopg import sql
    admin = _with_db(dsn, "postgres")
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(sql.SQL(statement).format(sql.Identifier(name)))


@pytest.mark.skipif(not os.environ.get("AUTERRA_TEST_POSTGRES_DSN"), reason="real PostgreSQL DSN not configured")
def test_postgres_backup_restore_manifest_integrity_and_prune(tmp_path: Path):
    dsn = os.environ["AUTERRA_TEST_POSTGRES_DSN"]
    try:
        find_pg_tool("pg_dump"); find_pg_tool("pg_restore")
    except BackupError:
        pytest.skip("pg_dump/pg_restore not available")
    import random, string
    suffix = "".join(random.choice(string.ascii_lowercase) for _ in range(8))
    src_db, dst_db = f"auterra_backup_src_{suffix}", f"auterra_backup_dst_{suffix}"
    tokens = make_tokens(); ctx = tokens["tok-owner"]
    docs_src = tmp_path / "src-docs"; docs_dst = tmp_path / "dst-docs"; out = tmp_path / "backups"
    try:
        _admin_exec(dsn, "CREATE DATABASE {}", src_db)
        rt = build_runtime(_with_db(dsn, src_db), tokens=tokens, document_storage_dir=docs_src)
        task = rt.tasks.create_task(ctx, title="backup durable task", priority="HIGH")
        d = rt.documents.create_document(ctx, filename="report.txt", mime="text/plain", content=b"backup document body", source_ref="test")
        rt.documents.extract(ctx, d["id"]); rt.documents.publish(ctx, d["id"])
        rt.audit.append(ctx.principal.tenant_id, ctx.principal.id, "backup.test", "SUCCESS")
        b1 = backup(dsn=_with_db(dsn, src_db), documents_dir=docs_src, out_root=out, keep=2)
        manifest = verify_backup(b1)
        assert manifest["dump"]["file"] == "brain.dump" and len(manifest["documents"]) == 1
        # second backup exercises retention keep=2; both remain
        b2 = backup(dsn=_with_db(dsn, src_db), documents_dir=docs_src, out_root=out, keep=2)
        assert b1.exists() and b2.exists() and len([p for p in out.iterdir() if p.is_dir()]) == 2
        # tamper one copied document in a copied backup -> verify and restore fail
        tampered = tmp_path / "tampered"; import shutil
        shutil.copytree(b1, tampered)
        rel = manifest["documents"][0]["path"]
        doc_file = tampered / "documents" / rel
        doc_file.write_bytes(doc_file.read_bytes() + b"tamper")
        with pytest.raises(BackupError):
            verify_backup(tampered)
        _admin_exec(dsn, "CREATE DATABASE {}", dst_db)
        with pytest.raises(BackupError):
            restore_backup(backup_dir=tampered, dsn=_with_db(dsn, dst_db), documents_dir=tmp_path / "no-restore")
        restored = restore_backup(backup_dir=b1, dsn=_with_db(dsn, dst_db), documents_dir=docs_dst)
        assert restored["created_at"] == manifest["created_at"]
        rt2 = build_runtime(_with_db(dsn, dst_db), tokens=tokens, document_storage_dir=docs_dst)
        assert rt2.tasks.get_task(ctx, task["id"])["title"] == "backup durable task"
        assert rt2.documents.get_content(ctx, d["id"]) == b"backup document body"
        assert rt2.audit.verify_chain(ctx.principal.tenant_id) is True
        assert rt2.audit.list(ctx)[0]["action"] == "backup.test"
        # restore refuses non-empty target document directory
        with pytest.raises(BackupError):
            restore_backup(backup_dir=b1, dsn=_with_db(dsn, dst_db), documents_dir=docs_dst)
        # prune keeps newest N only
        prune_root = tmp_path / "prune"; prune_root.mkdir()
        for n in ("a", "b", "c"):
            (prune_root / n).mkdir(); (prune_root / n / "manifest.json").write_text("{}", encoding="utf-8")
        removed = prune(prune_root, 2)
        assert removed == ["a"] and sorted(p.name for p in prune_root.iterdir()) == ["b", "c"]
    finally:
        for db in (src_db, dst_db):
            try:
                _admin_exec(dsn, "DROP DATABASE IF EXISTS {} WITH (FORCE)", db)
            except Exception:
                pass
