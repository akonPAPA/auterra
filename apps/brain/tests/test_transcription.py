from __future__ import annotations

import json
import sys

import pytest

from auterra_brain.errors import BrainError
from auterra_brain.transcription import TranscriptionUnavailable, WhisperCliExtractor, build_transcriber_from_env


def script(tmp_path, body, with_output=False):
    path = tmp_path / "fake_whisper.py"
    path.write_text(body, encoding="utf-8")
    args = [sys.executable, str(path)]
    if with_output:
        args += ["{output_dir}"]
    args += ["{input}"]
    return args


def test_whisper_cli_stdout_json_and_text_file_outputs(tmp_path):
    cmd = script(tmp_path, "import json,sys; print(json.dumps({'text':'hello from voice','language':'en'}))")
    c = WhisperCliExtractor(cmd, timeout_seconds=5)
    r = c.transcribe(b"fakeogg", "audio/ogg", "voice.ogg")
    assert r.text == "hello from voice" and r.meta["provider"] == "whisper-cli"
    cmd2 = script(tmp_path, "from pathlib import Path; import sys; (Path(sys.argv[1])/'x.txt').write_text('файловая расшифровка', encoding='utf-8')", with_output=True)
    r2 = WhisperCliExtractor(cmd2, timeout_seconds=5).transcribe(b"fake", "audio/ogg", "voice.ogg")
    assert r2.text == "файловая расшифровка"
    cmd3 = script(tmp_path, "from pathlib import Path; import sys, json; (Path(sys.argv[1])/'x.json').write_text(json.dumps({'segments':[{'text':'one'},{'text':'two'}]}), encoding='utf-8')", with_output=True)
    assert WhisperCliExtractor(cmd3, timeout_seconds=5).transcribe(b"fake", "audio/mpeg", "voice.mp3").text == "one two"


@pytest.mark.parametrize("body", ["import sys; sys.exit(2)", "pass"])
def test_whisper_cli_failures_are_unavailable(tmp_path, body):
    c = WhisperCliExtractor(script(tmp_path, body), timeout_seconds=5)
    with pytest.raises(TranscriptionUnavailable):
        c.transcribe(b"fake", "audio/ogg", "voice.ogg")


def test_whisper_timeout_missing_binary_and_env_config(tmp_path):
    slow = WhisperCliExtractor(script(tmp_path, "import time; time.sleep(2)"), timeout_seconds=0.05)
    with pytest.raises(TranscriptionUnavailable):
        slow.transcribe(b"fake", "audio/ogg", "voice.ogg")
    missing = WhisperCliExtractor(["auterra-definitely-missing-whisper-xyz", "{input}"])
    with pytest.raises(TranscriptionUnavailable):
        missing.transcribe(b"fake", "audio/ogg", "voice.ogg")
    assert build_transcriber_from_env({}) is None
    cmd = json.dumps(["whisper-ctranslate2", "--model", "small", "--output_dir", "{output_dir}", "{input}"])
    assert isinstance(build_transcriber_from_env({"AUTERRA_BRAIN_WHISPER_COMMAND": cmd}), WhisperCliExtractor)
    with pytest.raises(BrainError):
        build_transcriber_from_env({"AUTERRA_BRAIN_WHISPER_COMMAND": "bad-json"})
    with pytest.raises(BrainError):
        build_transcriber_from_env({"AUTERRA_BRAIN_WHISPER_COMMAND": json.dumps({"a": 1})})
