from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from auterra_brain.documents import ExtractionUnavailable, PlainTextExtractor
from auterra_brain.errors import BrainError
from auterra_brain.extractors import DoclingCliExtractor, RoutedExtractor, build_extractor_from_env


def make_service(runtime, extractor):
    runtime.documents.extractor = extractor
    return runtime.documents


def fake_script(tmp_path, body):
    path = tmp_path / "fake_docling.py"
    path.write_text(body, encoding="utf-8")
    return [sys.executable, str(path), "--output", "{output_dir}", "{input}"]


def test_docling_cli_extracts_pdf_json_and_handles_clean_env(runtime, ctx, tmp_path):
    script = fake_script(tmp_path, "\n".join([
        "import json,sys",
        "from pathlib import Path",
        "out=Path(sys.argv[2]); inp=Path(sys.argv[3])",
        "assert inp.read_bytes().startswith(b'%PDF')",
        "payload={'texts':[{'text':'Invoice number INV-1'},{'text':'Total 5000'}],'tables':[{'data':[['SKU','Qty'],['A1','2']]}]}",
        "(out/'input.json').write_text(json.dumps(payload), encoding='utf-8')",
    ]))
    docs = make_service(runtime, RoutedExtractor(DoclingCliExtractor(script, timeout_seconds=5)))
    pdf = docs.create_document(ctx, filename="invoice.pdf", mime="application/pdf", content=b"%PDF-fake", classification="internal", source_ref="telegram")
    result = docs.extract(ctx, pdf["id"])
    assert result["extraction_status"] == "READY"
    text = result["extracted_text"]
    for expected in ("Invoice number INV-1", "Total 5000", "SKU", "Qty", "A1", "2"):
        assert expected in text
    assert result["extraction_meta"]["provider"] == "docling-cli"
    # text files route through PlainTextExtractor without calling CLI
    text_doc = docs.create_document(ctx, filename="note.txt", mime="text/plain", content=b"plain note", source_ref="upload")
    assert docs.extract(ctx, text_doc["id"])["extracted_text"] == "plain note"


@pytest.mark.parametrize("body", [
    "import sys; sys.exit(2)",
    "pass",
    "import sys; from pathlib import Path; Path(sys.argv[2],'input.json').write_text('not-json', encoding='utf-8')",
])
def test_docling_failures_are_unavailable_not_fake_text(runtime, ctx, tmp_path, body):
    docs = make_service(runtime, RoutedExtractor(DoclingCliExtractor(fake_script(tmp_path, body), timeout_seconds=5)))
    pdf = docs.create_document(ctx, filename="invoice.pdf", mime="application/pdf", content=b"%PDF-fake", source_ref="telegram")
    result = docs.extract(ctx, pdf["id"])
    assert result["extraction_status"] == "UNAVAILABLE" and result["extracted_text"] is None
    assert result["extraction_meta"]["error"] == "DOCUMENT_EXTRACTION_UNAVAILABLE"


def test_docling_timeout_and_missing_binary_are_unavailable(runtime, ctx, tmp_path):
    slow = fake_script(tmp_path, "import time; time.sleep(2)")
    docs = make_service(runtime, RoutedExtractor(DoclingCliExtractor(slow, timeout_seconds=0.05)))
    pdf = docs.create_document(ctx, filename="slow.pdf", mime="application/pdf", content=b"%PDF", source_ref="upload")
    assert docs.extract(ctx, pdf["id"])["extraction_status"] == "UNAVAILABLE"
    missing = DoclingCliExtractor(["auterra-definitely-missing-docling-binary-xyz", "{input}", "{output_dir}"])
    with pytest.raises(ExtractionUnavailable):
        missing.extract(b"%PDF", "application/pdf", "a.pdf")


def test_routed_extractor_without_binary_and_env_builder():
    routed = RoutedExtractor(None)
    assert routed.extract(b"hello", "text/plain", "a.txt").text == "hello"
    with pytest.raises(ExtractionUnavailable):
        routed.extract(b"%PDF", "application/pdf", "a.pdf")
    built = build_extractor_from_env({})
    assert isinstance(built, RoutedExtractor)
    cmd = json.dumps(["docling", "--to", "json", "--output", "{output_dir}", "{input}"])
    built = build_extractor_from_env({"AUTERRA_BRAIN_DOCLING_COMMAND": cmd})
    assert isinstance(built.binary, DoclingCliExtractor) and built.binary.command_template[0] == "docling"
    with pytest.raises(BrainError):
        build_extractor_from_env({"AUTERRA_BRAIN_DOCLING_COMMAND": "not json"})
    with pytest.raises(BrainError):
        build_extractor_from_env({"AUTERRA_BRAIN_DOCLING_COMMAND": json.dumps({"bad": "shape"})})
