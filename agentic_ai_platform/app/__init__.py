"""Flask application factory."""
from __future__ import annotations

import logging

from flask import Flask, jsonify
from pydantic import ValidationError

from .config import Config
from .memory.conversation_memory import NotFoundError


def create_app(config_overrides: dict | None = None, **service_overrides) -> Flask:
    app = Flask(__name__)
    app.config.from_object(Config)
    app.config.update(config_overrides or {})
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    from .services.agent_service import AgentService
    from .services.conversation_service import ConversationService

    agent = AgentService(app.config, **service_overrides)
    app.extensions["agent"] = agent
    app.extensions["conversations"] = ConversationService(agent.memory)

    from .routes.agent_routes import bp as agent_bp
    from .routes.conversation_routes import bp as conversation_bp
    from .routes.docs_routes import bp as docs_bp
    from .routes.health_routes import bp as health_bp

    app.register_blueprint(agent_bp, url_prefix="/api/v1/agent")
    app.register_blueprint(conversation_bp, url_prefix="/api/v1/conversations")
    app.register_blueprint(health_bp, url_prefix="/api/v1")
    app.register_blueprint(docs_bp, url_prefix="/api")

    @app.get("/")
    def chat_page():
        return app.send_static_file("index.html")

    _register_error_handlers(app)
    return app


def _register_error_handlers(app: Flask) -> None:
    def error(code: str, status: int, message: str | None = None, **extra):
        body = {"success": False, "error": code, **extra}
        if message:
            body["message"] = message
        return jsonify(body), status

    @app.errorhandler(ValidationError)
    def invalid_request(e: ValidationError):
        details = [{"field": ".".join(map(str, x["loc"])), "message": x["msg"]} for x in e.errors()]
        return error("invalid_request", 400, details=details)

    @app.errorhandler(NotFoundError)
    def not_found(e):
        return error("not_found", 404, str(e))

    @app.errorhandler(PermissionError)
    def forbidden(e):
        return error("forbidden", 403, str(e))

    @app.errorhandler(TimeoutError)
    def busy(e):
        return error("busy", 409, "Another request for this conversation is in progress")

    @app.errorhandler(Exception)
    def unexpected(e):
        if isinstance(getattr(e, "code", None), int):  # Flask's own HTTP errors (404, 405...)
            return error(e.name.lower().replace(" ", "_"), e.code)
        logging.getLogger(__name__).exception("Unhandled error")
        return error("internal_error", 500)
