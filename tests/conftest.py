"""Shared test setup. pytest loads this file automatically."""

import sys
from pathlib import Path

import pytest

# Let tests import the project files (step3_agent, guardrails, ...).
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import step3_agent  # noqa: E402


@pytest.fixture(autouse=True)
def temp_notes_file(tmp_path, monkeypatch):
    """Every test writes notes to a temporary file, never your real notes.txt."""
    notes = tmp_path / "notes.txt"
    monkeypatch.setattr(step3_agent, "NOTES_FILE", notes)
    return notes
