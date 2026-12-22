from __future__ import annotations

import os
from pathlib import Path

import pytest

from auterra_brain.transcription import FasterWhisperTranscriber


@pytest.mark.skipif(not (os.environ.get("AUTERRA_TEST_FASTER_WHISPER_MODEL") and os.environ.get("AUTERRA_TEST_WHISPER_WAV") and Path(os.environ.get("AUTERRA_TEST_WHISPER_WAV", "")).is_file()), reason="live faster-whisper model/WAV not configured")
def test_real_faster_whisper_transcribes_wav():
    wav = Path(os.environ["AUTERRA_TEST_WHISPER_WAV"]).read_bytes()
    model = os.environ.get("AUTERRA_TEST_FASTER_WHISPER_MODEL", "tiny")
    transcriber = FasterWhisperTranscriber(model, device="cpu", compute_type="int8", language="en", download_root=os.environ.get("AUTERRA_TEST_FASTER_WHISPER_DOWNLOAD_ROOT") or None)
    result = transcriber.transcribe(wav, "audio/wav", "speech.wav")
    text = result.text.lower()
    assert "hello" in text and "working" in text
    assert result.meta["provider"] == "faster-whisper" and result.meta["model"] == model
