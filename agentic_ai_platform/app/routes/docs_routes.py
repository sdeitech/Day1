"""API documentation: OpenAPI spec at /api/v1/openapi.json, Swagger UI at /api/docs.

The request and response schemas come straight from the Pydantic models, so the docs can't drift from the code."""
from flask import Blueprint, jsonify

from app.validators.request_validator import ChatRequest, CreateConversationRequest, ExecuteRequest
from app.validators.response_validator import AgentResponse

bp = Blueprint("docs", __name__)

REF = "#/components/schemas/{model}"


def _schemas() -> dict:
    out: dict = {}
    for model in (ChatRequest, ExecuteRequest, CreateConversationRequest, AgentResponse):
        schema = model.model_json_schema(ref_template=REF)
        out.update(schema.pop("$defs", {}))
        out[model.__name__] = schema
    return out


def _body(name: str) -> dict:
    return {"required": True, "content": {"application/json": {"schema": {"$ref": REF.format(model=name)}}}}


def _ok(description: str, name: str | None = None) -> dict:
    resp = {"description": description}
    if name:
        resp["content"] = {"application/json": {"schema": {"$ref": REF.format(model=name)}}}
    return resp


def _q(name: str, where: str = "query", description: str = "") -> dict:
    return {"name": name, "in": where, "required": True, "schema": {"type": "string"}, "description": description}


ERRORS = {"400": {"description": "Invalid request"}, "401": {"description": "Missing or wrong X-API-Key"},
          "404": {"description": "Not found (or owned by another user)"}, "429": {"description": "Rate limited"}}


def build_spec() -> dict:
    return {
        "openapi": "3.1.0",
        "info": {"title": "Universal Agentic AI Platform", "version": "1.0.0",
                 "description": "Send a message to /agent/chat. The agent answers, asks for missing details, "
                                "or asks for confirmation before any booking."},
        "components": {
            "schemas": _schemas(),
            "securitySchemes": {"ApiKey": {"type": "apiKey", "in": "header", "name": "X-API-Key"}},
        },
        "security": [{"ApiKey": []}],
        "paths": {
            "/api/v1/agent/chat": {"post": {
                "summary": "Send a user message and run the agent workflow", "tags": ["agent"],
                "requestBody": _body("ChatRequest"), "responses": {"200": _ok("Agent response", "AgentResponse"), **ERRORS}}},
            "/api/v1/agent/execute": {"post": {
                "summary": "Approve (confirm=true) or decline a task waiting for confirmation", "tags": ["agent"],
                "requestBody": _body("ExecuteRequest"), "responses": {"200": _ok("Agent response", "AgentResponse"), **ERRORS}}},
            "/api/v1/agent/status/{task_id}": {"get": {
                "summary": "Task state: status, collected details, next action", "tags": ["agent"],
                "parameters": [_q("task_id", "path"), _q("user_id")], "responses": {"200": _ok("Task state"), **ERRORS}}},
            "/api/v1/agent/tools": {"get": {
                "summary": "Registered tools with input schema, output, auth, error handling and permissions",
                "tags": ["agent"], "responses": {"200": _ok("Tool list"), **ERRORS}}},
            "/api/v1/conversations": {"post": {
                "summary": "Create a conversation", "tags": ["conversations"],
                "requestBody": _body("CreateConversationRequest"), "responses": {"201": _ok("conversation_id"), **ERRORS}}},
            "/api/v1/conversations/{conversation_id}": {"get": {
                "summary": "Conversation history and active task", "tags": ["conversations"],
                "parameters": [_q("conversation_id", "path"), _q("user_id")],
                "responses": {"200": _ok("Conversation"), **ERRORS}}},
            "/api/v1/health": {"get": {
                "summary": "Health check (state store and database)", "tags": ["health"], "security": [],
                "responses": {"200": _ok("Healthy"), "503": {"description": "Degraded"}}}},
        },
    }


@bp.get("/v1/openapi.json")
def openapi():
    return jsonify(build_spec())


@bp.get("/docs")
def swagger_ui():
    return """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>API docs</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head>
<body><div id="ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url: "/api/v1/openapi.json", dom_id: "#ui"});</script>
</body></html>"""
