"""Shared fixtures. Every test runs in a temporary folder: no API key, no network,
and the real notes.json is never touched."""

import asyncio

import pytest

import agent
from mock_client import MockClient


@pytest.fixture
def project(tmp_path, monkeypatch):
    """A temporary project folder; agent.py's notes file is redirected into it."""
    proj = tmp_path / "project"
    proj.mkdir()
    monkeypatch.setattr(agent, "PROJECT_DIR", proj)
    monkeypatch.setattr(agent, "NOTES_FILE", proj / "notes.json")
    return proj


@pytest.fixture
def mock(project):
    return MockClient(custom_tools=[agent.save_note, agent.list_notes], project_dir=project)


def call_tool(tool_obj, args):
    """Run a custom tool's handler and return its text output."""
    result = asyncio.run(tool_obj.handler(args))
    return "\n".join(block["text"] for block in result["content"])


def ask(client, prompt):
    """Send one message to a client and collect every message it yields."""

    async def run():
        await client.query(prompt)
        return [m async for m in client.receive_response()]

    return asyncio.run(run())
