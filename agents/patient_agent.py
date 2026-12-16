def process_patient(details):

    required_fields = {
        "patient_name": "What is your full name?",
        "phone": "What is your phone number?",
        "location": "Which city or location?",
        "specialty": "Which doctor or medical specialty do you need?",
        "appointment_date": "What date would you prefer? (YYYY-MM-DD)",
        "preferred_time": "What time would you prefer?"
    }

    missing = [
        field for field in required_fields
        if not details.get(field)
    ]

    if missing:
        next_question = required_fields[missing[0]]

        return {
            "status": "collecting",
            "missing": missing,
            "question": next_question
        }

    if not details.get("clinic_name"):
        return {
            "status": "ready_for_clinic",
            "message": "All patient information has been collected."
        }

    return {
        "status": "ready_for_confirmation",
        "message": "Patient information is complete."
    }