"""Ambiente di prova: database temporaneo e nessuna chiamata a servizi esterni."""
import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="agenda-test-")
os.environ.update({
    "APP_PASSWORD": "password-di-prova-123",
    "SECRET_KEY": "x" * 40,
    "DB_PATH": str(Path(_tmp) / "test.db"),
    "EMAIL_ACCOUNT": "", "EMAIL_PASSWORD": "", "GEMINI_API_KEY": "",
    "TIMEZONE": "Europe/Rome",
})
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

from app import config, db  # noqa: E402


@pytest.fixture()
def fresh_db(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", str(tmp_path / "t.db"))
    db.init()
    return tmp_path
