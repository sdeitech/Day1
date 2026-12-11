"""The custom tools (save_note, list_notes): the code that runs in both real and mock mode."""

import json

import agent
from conftest import call_tool


def test_list_notes_when_empty(project):
    assert call_tool(agent.list_notes, {}) == "No notes saved yet."


def test_save_note_writes_file(project):
    assert call_tool(agent.save_note, {"text": "Demo on Friday"}) == "Saved note #1."
    notes = json.loads((project / "notes.json").read_text())
    assert notes[0]["text"] == "Demo on Friday"
    assert "saved_at" in notes[0]


def test_notes_are_numbered_in_order(project):
    call_tool(agent.save_note, {"text": "first"})
    assert call_tool(agent.save_note, {"text": "second"}) == "Saved note #2."
    listing = call_tool(agent.list_notes, {})
    assert listing.index("1. ") < listing.index("first") < listing.index("2. ") < listing.index("second")


def test_notes_survive_a_restart(project):
    """Notes live in a file, so a new session (a fresh read of the file) still sees them."""
    call_tool(agent.save_note, {"text": "persist me"})
    assert "persist me" in call_tool(agent.list_notes, {})


def test_unicode_note(project):
    call_tool(agent.save_note, {"text": "नमस्ते, café ✓"})
    assert "नमस्ते, café ✓" in call_tool(agent.list_notes, {})


def test_tool_definitions():
    assert agent.save_note.name == "save_note"
    assert agent.save_note.input_schema == {"text": str}
    assert agent.list_notes.name == "list_notes"
    assert agent.save_note.description and agent.list_notes.description
