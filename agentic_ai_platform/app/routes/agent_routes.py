from flask import Blueprint, current_app, jsonify, request

from app.validators.request_validator import ChatRequest, ExecuteRequest, json_body, require_api_key

bp = Blueprint("agent", __name__)


def agent():
    return current_app.extensions["agent"]


@bp.post("/chat")
@require_api_key
def chat():
    resp = agent().chat(ChatRequest.model_validate(json_body()))
    return jsonify(resp.model_dump(mode="json"))


@bp.post("/execute")
@require_api_key
def execute():
    resp = agent().execute(ExecuteRequest.model_validate(json_body()))
    return jsonify(resp.model_dump(mode="json"))


@bp.get("/status/<task_id>")
@require_api_key
def status(task_id: str):
    user_id = request.args.get("user_id", "")
    if not user_id:
        return jsonify({"success": False, "error": "user_id query parameter required"}), 400
    return jsonify({"success": True, "task": agent().task_status(task_id, user_id)})


@bp.get("/tools")
@require_api_key
def tools():
    return jsonify({"success": True, "tools": agent().tools()})
