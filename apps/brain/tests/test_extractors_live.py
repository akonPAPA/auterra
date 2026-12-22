from __future__ import annotations

import os
from pathlib import Path

import pytest

from auterra_brain.extractors import DoclingCliExtractor


@pytest.mark.skipif(not (os.environ.get("AUTERRA_TEST_DOCLING_DOCX") and Path(os.environ.get("AUTERRA_TEST_DOCLING_DOCX", "")).is_file()), reason="live Docling DOCX not configured")
def test_real_docling_extracts_docx_invoice_text_and_table():
    content = Path(os.environ["AUTERRA_TEST_DOCLING_DOCX"]).read_bytes()
    extractor = DoclingCliExtractor(
        ["docling", "--to", "json", "--output", "{output_dir}", "{input}"],
        timeout_seconds=180,
        cache_dir=os.environ.get("AUTERRA_TEST_DOCLING_CACHE_DIR") or None,
    )
    result = extractor.extract(content, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "invoice.docx")
    text = result.text
    assert "Invoice INV-2026-777" in text
    assert "SKU A1 quantity 3 price 5000 KZT" in text
    assert "A1" in text and "Qty" in text
    assert result.meta["provider"] == "docling-cli"


@pytest.mark.skipif(not (os.environ.get("AUTERRA_TEST_DOCLING_PNG") and Path(os.environ.get("AUTERRA_TEST_DOCLING_PNG", "")).is_file()), reason="live Docling PNG not configured")
def test_real_docling_ocrs_scanned_image():
    content = Path(os.environ["AUTERRA_TEST_DOCLING_PNG"]).read_bytes()
    extractor = DoclingCliExtractor(
        ["docling", "--to", "json", "--output", "{output_dir}", "{input}"],
        timeout_seconds=240,
        cache_dir=os.environ.get("AUTERRA_TEST_DOCLING_CACHE_DIR") or None,
    )
    result = extractor.extract(content, "image/png", "scan.png")
    text = result.text
    assert "INVOICE 2026-888" in text and "SKU B7" in text and "QUANTITY 4" in text and "9000 KZT" in text
