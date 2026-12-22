"""Pluggable document extraction adapters (no fake OCR; external CLI is explicit)."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Any

from .documents import DocumentExtractor, ExtractionResult, PlainTextExtractor
from .errors import BrainError

MIME_EXTENSION = {"application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
                  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx"}


class DoclingCliExtractor:
    """Run Docling as a local CLI in a temp dir; never pass through shell.

    ``command_template`` must contain ``{input}`` and ``{output_dir}`` placeholders.
    Example: ["docling", "--to", "json", "--output", "{output_dir}", "{input}"].
    Output JSON is read from stdout or the first *.json file in output dir.
    """

    def __init__(self, command_template: list[str], *, timeout_seconds: float = 120.0, max_output_bytes: int = 16 * 1024 * 1024, cache_dir: str | None = None):
        if not command_template or not any("{input}" in a for a in command_template) or not any("{output_dir}" in a for a in command_template):
            raise ValueError("command_template must include {input} and {output_dir}")
        self.command_template = [str(a) for a in command_template]
        self.timeout_seconds = timeout_seconds
        self.max_output_bytes = max_output_bytes
        self.cache_dir = cache_dir

    @staticmethod
    def _collect_text(value: Any, out: list[str]) -> None:
        if isinstance(value, str):
            if value.strip():
                out.append(value.strip())
        elif isinstance(value, list):
            for item in value:
                DoclingCliExtractor._collect_text(item, out)
        elif isinstance(value, dict):
            # Prefer explicit text-bearing keys; avoid IDs/metadata keys.
            for key in ("text", "orig", "content"):
                if isinstance(value.get(key), str) and value[key].strip():
                    out.append(value[key].strip())
            for key in ("texts", "tables", "data", "cells", "rows", "grid", "body"):
                if key in value:
                    DoclingCliExtractor._collect_text(value[key], out)

    def extract(self, content: bytes, mime: str, filename: str) -> ExtractionResult:
        from .documents import ExtractionUnavailable
        ext = MIME_EXTENSION.get(mime, ".bin")
        with tempfile.TemporaryDirectory(prefix="auterra-docling-") as temp:
            root = Path(temp)
            in_path = root / ("input" + ext)
            out_dir = root / "out"
            out_dir.mkdir()
            in_path.write_bytes(content)
            command = [a.replace("{input}", str(in_path)).replace("{output_dir}", str(out_dir)) for a in self.command_template]
            home = root
            # Preserve system variables needed by native ML libraries on Windows
            # (LOCALAPPDATA etc.), but never forward AUTERRA secrets/tokens.
            env = {k: v for k, v in os.environ.items() if not k.startswith("AUTERRA_") and not re.search(r"(TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL)", k, re.I)}
            if self.cache_dir:
                cache = Path(self.cache_dir)
                cache.mkdir(parents=True, exist_ok=True)
                home = cache
                env["HF_HOME"] = str(cache)
                env["XDG_CACHE_HOME"] = str(cache)
                env["HF_HUB_CACHE"] = str(cache / "hub")
                env["HUGGINGFACE_HUB_CACHE"] = str(cache / "hub")
                env["TRANSFORMERS_CACHE"] = str(cache / "transformers")
                env["TORCH_HOME"] = str(cache / "torch")
            env["HOME"] = str(home)
            env["USERPROFILE"] = str(home)
            if self.cache_dir:
                env["APPDATA"] = str(home)
            env["TEMP"] = str(root)
            env["TMP"] = str(root)
            try:
                completed = subprocess.run(command, capture_output=True, timeout=self.timeout_seconds, check=False, shell=False, cwd=str(root), env=env)
            except FileNotFoundError:
                raise ExtractionUnavailable("Docling CLI is not installed")
            except subprocess.TimeoutExpired:
                raise ExtractionUnavailable("Docling extraction timed out")
            except Exception:
                raise ExtractionUnavailable("Docling extraction could not start")
            if completed.returncode != 0:
                raise ExtractionUnavailable("Docling extraction failed")
            payload = None
            if completed.stdout and completed.stdout.strip():
                if len(completed.stdout) <= self.max_output_bytes:
                    try:
                        payload = json.loads(completed.stdout.decode("utf-8"))
                    except Exception:
                        payload = None
            if payload is None:
                files = sorted(out_dir.glob("*.json"))
                if not files:
                    raise ExtractionUnavailable("Docling produced no JSON output")
                if files[0].stat().st_size > self.max_output_bytes:
                    raise ExtractionUnavailable("Docling output is too large")
                try:
                    payload = json.loads(files[0].read_text(encoding="utf-8"))
                except Exception:
                    raise ExtractionUnavailable("Docling JSON output is invalid")
            parts: list[str] = []
            self._collect_text(payload, parts)
            if not parts:
                raise ExtractionUnavailable("Docling returned no extractable text")
            return ExtractionResult(text="\n".join(parts), meta={"provider": "docling-cli", "raw_bytes": len(completed.stdout or b"")})


class RoutedExtractor:
    """Use deterministic builtin text extraction; Docling only for binary/doc formats."""
    def __init__(self, binary_extractor: DocumentExtractor | None = None):
        self.text = PlainTextExtractor()
        self.binary = binary_extractor

    def extract(self, content: bytes, mime: str, filename: str) -> ExtractionResult:
        if mime in self.text.supported:
            return self.text.extract(content, mime, filename)
        if self.binary is None:
            from .documents import ExtractionUnavailable
            raise ExtractionUnavailable("Binary document parser is not configured")
        return self.binary.extract(content, mime, filename)


def build_extractor_from_env(env: dict[str, str] | None = None) -> DocumentExtractor:
    env = env or os.environ
    raw = env.get("AUTERRA_BRAIN_DOCLING_COMMAND", "").strip()
    binary = None
    if raw:
        try:
            command = json.loads(raw)
        except Exception:
            raise BrainError("AUTERRA_BRAIN_DOCLING_COMMAND must be a JSON array")
        if not isinstance(command, list) or not all(isinstance(x, str) for x in command):
            raise BrainError("AUTERRA_BRAIN_DOCLING_COMMAND must be a JSON array of strings")
        binary = DoclingCliExtractor(command, timeout_seconds=float(env.get("AUTERRA_BRAIN_DOCLING_TIMEOUT", "120")), cache_dir=env.get("AUTERRA_BRAIN_DOCLING_CACHE_DIR") or None)
    return RoutedExtractor(binary)
