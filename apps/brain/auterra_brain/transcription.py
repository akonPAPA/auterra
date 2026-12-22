"""Local audio/voice transcription adapter (faster-whisper/whisper CLI, fail-closed)."""
from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Protocol, runtime_checkable

from .errors import BrainError, Unavailable

MAX_TRANSCRIPT_CHARS = 500_000
EXTENSIONS = {"audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/webm": ".webm", "video/mp4": ".mp4"}


class TranscriptionUnavailable(Unavailable):
    code = "TRANSCRIPTION_UNAVAILABLE"


@dataclass(frozen=True)
class TranscriptResult:
    text: str
    meta: dict = field(default_factory=dict)


@runtime_checkable
class Transcriber(Protocol):
    def transcribe(self, content: bytes, mime: str, filename: str) -> TranscriptResult: ...


def _text_from_payload(payload, raw_text: str | None = None) -> str:
    if raw_text is not None:
        return raw_text.strip()
    if isinstance(payload, str):
        return payload.strip()
    if isinstance(payload, dict):
        for key in ("text", "transcription", "transcript"):
            if isinstance(payload.get(key), str) and payload[key].strip():
                return payload[key].strip()
        segments = payload.get("segments")
        if isinstance(segments, list):
            parts = [s.get("text") for s in segments if isinstance(s, dict) and isinstance(s.get("text"), str)]
            return " ".join(parts).strip()
    if isinstance(payload, list):
        parts = [s.get("text") for s in payload if isinstance(s, dict) and isinstance(s.get("text"), str)]
        return " ".join(parts).strip()
    return ""


class WhisperCliExtractor:
    """Run explicitly configured local ASR CLI in temp dir (no shell).

    ``command_template`` must include ``{input}``; ``{output_dir}`` is optional.
    Example with whisper-ctranslate2:
    ["whisper-ctranslate2","--model","small","--language","ru","--output_format","json","--output_dir","{output_dir}","{input}"].
    Reads JSON/text from stdout or first .json/.txt in output dir.
    """

    def __init__(self, command_template: list[str], *, timeout_seconds: float = 180.0, max_output_bytes: int = 8 * 1024 * 1024):
        if not command_template or not any("{input}" in a for a in command_template):
            raise ValueError("command_template must include {input}")
        self.command_template = [str(a) for a in command_template]
        self.timeout_seconds = timeout_seconds
        self.max_output_bytes = max_output_bytes

    def transcribe(self, content: bytes, mime: str, filename: str) -> TranscriptResult:
        ext = EXTENSIONS.get(mime, Path(filename).suffix or ".bin")
        with tempfile.TemporaryDirectory(prefix="auterra-whisper-") as temp:
            root = Path(temp)
            in_path = root / ("input" + ext)
            out_dir = root / "out"
            out_dir.mkdir()
            in_path.write_bytes(content)
            command = [a.replace("{input}", str(in_path)).replace("{output_dir}", str(out_dir)) for a in self.command_template]
            env = {k: v for k, v in os.environ.items() if not k.startswith("AUTERRA_") and not re.search(r"(TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL)", k, re.I)}
            env.update({"HOME": str(root), "USERPROFILE": str(root), "LANG": "C.UTF-8", "TEMP": str(root), "TMP": str(root)})
            try:
                completed = subprocess.run(command, capture_output=True, timeout=self.timeout_seconds, check=False, shell=False, cwd=str(root), env=env)
            except FileNotFoundError:
                raise TranscriptionUnavailable("Transcription CLI is not installed")
            except subprocess.TimeoutExpired:
                raise TranscriptionUnavailable("Transcription timed out")
            except Exception:
                raise TranscriptionUnavailable("Transcription failed to start")
            if completed.returncode != 0:
                raise TranscriptionUnavailable("Transcription CLI failed")
            text = ""
            raw = completed.stdout or b""
            if raw.strip() and len(raw) <= self.max_output_bytes:
                decoded = raw.decode("utf-8", errors="replace").strip()
                if decoded:
                    if decoded.startswith(("{", "[")):
                        try:
                            text = _text_from_payload(json.loads(decoded))
                        except Exception:
                            text = ""
                    else:
                        text = decoded
            if not text:
                for suffix in ("*.json", "*.txt"):
                    files = sorted(out_dir.glob(suffix))
                    if not files:
                        continue
                    if files[0].stat().st_size > self.max_output_bytes:
                        continue
                    candidate = files[0].read_text(encoding="utf-8", errors="replace").strip()
                    if suffix == "*.json":
                        try:
                            text = _text_from_payload(json.loads(candidate))
                        except Exception:
                            text = ""
                    else:
                        text = candidate
                    if text:
                        break
            if not text:
                raise TranscriptionUnavailable("Transcription returned no text")
            return TranscriptResult(text=text[:MAX_TRANSCRIPT_CHARS], meta={"provider": "whisper-cli", "mime": mime})


class FasterWhisperTranscriber:
    """In-process faster-whisper CTranslate2 model adapter (model cached on instance)."""

    def __init__(self, model_size: str = "tiny", *, device: str = "cpu", compute_type: str = "int8", language: str | None = None, download_root: str | None = None):
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self.language = language or None
        self.download_root = download_root or None
        self._model = None

    def _load(self):
        if self._model is not None:
            return self._model
        try:
            from faster_whisper import WhisperModel
            self._model = WhisperModel(self.model_size, device=self.device, compute_type=self.compute_type, download_root=self.download_root)
            return self._model
        except Exception:
            raise TranscriptionUnavailable("faster-whisper model is not available")

    def transcribe(self, content: bytes, mime: str, filename: str) -> TranscriptResult:
        ext = EXTENSIONS.get(mime, Path(filename).suffix or ".bin")
        with tempfile.TemporaryDirectory(prefix="auterra-faster-whisper-") as temp:
            in_path = Path(temp) / ("input" + ext)
            in_path.write_bytes(content)
            try:
                segments, info = self._load().transcribe(str(in_path), language=self.language, beam_size=1, vad_filter=False)
                parts = [seg.text.strip() for seg in segments if getattr(seg, "text", "").strip()]
            except TranscriptionUnavailable:
                raise
            except Exception:
                raise TranscriptionUnavailable("faster-whisper transcription failed")
            text = " ".join(parts).strip()
            if not text:
                raise TranscriptionUnavailable("faster-whisper returned no text")
            return TranscriptResult(text=text[:MAX_TRANSCRIPT_CHARS], meta={"provider": "faster-whisper", "model": self.model_size, "language": getattr(info, "language", None)})


def build_transcriber_from_env(env: dict[str, str] | None = None) -> Transcriber | None:
    env = env or os.environ
    raw = env.get("AUTERRA_BRAIN_WHISPER_COMMAND", "").strip()
    if not raw:
        model = env.get("AUTERRA_BRAIN_FASTER_WHISPER_MODEL", "").strip()
        if model:
            return FasterWhisperTranscriber(model, device=env.get("AUTERRA_BRAIN_FASTER_WHISPER_DEVICE", "cpu"), compute_type=env.get("AUTERRA_BRAIN_FASTER_WHISPER_COMPUTE_TYPE", "int8"), language=env.get("AUTERRA_BRAIN_FASTER_WHISPER_LANGUAGE") or None, download_root=env.get("AUTERRA_BRAIN_FASTER_WHISPER_DOWNLOAD_ROOT") or None)
        return None
    try:
        command = json.loads(raw)
    except Exception:
        raise BrainError("AUTERRA_BRAIN_WHISPER_COMMAND must be a JSON array")
    if not isinstance(command, list) or not all(isinstance(x, str) for x in command):
        raise BrainError("AUTERRA_BRAIN_WHISPER_COMMAND must be a JSON array of strings")
    return WhisperCliExtractor(command)
