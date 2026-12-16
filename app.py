import logging
import os

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

from agent import ConversationAgent
from database import AppointmentDatabase
from validation import validate_appointment


def create_app(test_config=None):
    load_dotenv()
    app = Flask(__name__)
    app.config.from_mapping(
        SECRET_KEY=os.getenv("FLASK_SECRET_KEY", "local-development-only"),
        DATABASE_PATH=os.getenv("DATABASE_PATH", "appointments.db"),
    )
    if test_config:
        app.config.update(test_config)
    app.logger.setLevel(logging.INFO)

    database = AppointmentDatabase(app.config["DATABASE_PATH"])
    agent = ConversationAgent(database)
    app.extensions["appointment_database"] = database
    app.extensions["appointment_agent"] = agent

    @app.get("/")
    def index():
        return render_template(
            "index.html", gemini_enabled=bool(os.getenv("GEMINI_API_KEY"))
        )

    @app.post("/api/conversations")
    def start_conversation():
        return jsonify(agent.start()), 201

    @app.post("/api/conversations/<conversation_id>/messages")
    def send_message(conversation_id):
        payload = request.get_json(silent=True) or {}
        message = payload.get("message", "")
        try:
            return jsonify(agent.process(conversation_id, message))
        except KeyError:
            return jsonify(error="Conversation not found."), 404
        except ValueError as exc:
            return jsonify(error=str(exc)), 400

    @app.post("/api/conversations/<conversation_id>/confirm")
    def confirm_conversation(conversation_id):
        try:
            return jsonify(agent.confirm(conversation_id))
        except KeyError:
            return jsonify(error="Conversation not found."), 404
        except ValueError as exc:
            return jsonify(error=str(exc)), 400

    @app.post("/api/conversations/<conversation_id>/edit")
    def edit_conversation(conversation_id):
        try:
            return jsonify(agent.edit(conversation_id))
        except KeyError:
            return jsonify(error="Conversation not found."), 404
        except ValueError as exc:
            return jsonify(error=str(exc)), 400

    @app.post("/api/conversations/<conversation_id>/cancel")
    def cancel_conversation(conversation_id):
        try:
            return jsonify(agent.cancel_draft(conversation_id))
        except KeyError:
            return jsonify(error="Conversation not found."), 404
        except ValueError as exc:
            return jsonify(error=str(exc)), 400

    @app.post("/api/availability")
    def check_availability():
        payload = request.get_json(silent=True) or {}
        normalized, errors = validate_appointment(payload)
        if errors:
            return jsonify(errors=errors), 400
        return jsonify(available=database.is_available(normalized))

    @app.get("/api/appointments/<appointment_id>")
    def get_appointment(appointment_id):
        appointment = database.get_appointment(appointment_id)
        if not appointment:
            return jsonify(error="Appointment not found."), 404
        return jsonify(appointment=appointment)

    @app.post("/api/appointments/<appointment_id>/cancel")
    def cancel_appointment(appointment_id):
        if not database.get_appointment(appointment_id):
            return jsonify(error="Appointment not found."), 404
        if not database.cancel_appointment(appointment_id):
            return jsonify(error="Appointment is not active."), 409
        return jsonify(message="Appointment cancelled.")

    @app.errorhandler(500)
    def internal_error(_error):
        app.logger.exception("Unhandled appointment application error.")
        return jsonify(error="The request could not be completed. Please try again."), 500

    return app


app = create_app()


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG", "").lower() == "true")
