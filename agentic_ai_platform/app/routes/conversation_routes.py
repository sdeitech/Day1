from flask import Blueprint, current_app, jsonify, request

from app.validators.request_validator import CreateConversationRequest, json_body, require_api_key

bp = Blueprint("conversations", __name__)


def conversations():
    return current_app.extensions["conversations"]


@bp.post("")
@require_api_key
def create():
    req = CreateConversationRequest.model_validate(json_body())
    return jsonify({"success": True, "conversation_id": conversations().create(req.user_id)}), 201


@bp.get("/<conversation_id>")
@require_api_key
def get(conversation_id: str):
    user_id = request.args.get("user_id", "")
    if not user_id:
        return jsonify({"success": False, "error": "user_id query parameter required"}), 400
    return jsonify({"success": True, **conversations().get(conversation_id, user_id)})
