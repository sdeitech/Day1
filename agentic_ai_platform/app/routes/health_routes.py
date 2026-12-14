from flask import Blueprint, current_app, jsonify

bp = Blueprint("health", __name__)


@bp.get("/health")
def health():
    agent = current_app.extensions["agent"]
    try:
        agent.store.set("health:ping", 1, ttl=10)
        store_ok = True
    except Exception:
        store_ok = False
    db_ok = agent.db.ping()
    return jsonify({
        "status": "ok" if store_ok and db_ok else "degraded",
        "database_ok": db_ok,
        "state_backend": current_app.config["STATE_BACKEND"],
        "state_store_ok": store_ok,
        "llm_provider": current_app.config["LLM_PROVIDER"],
        "tools": agent.registry.names(),
    }), 200 if store_ok and db_ok else 503
