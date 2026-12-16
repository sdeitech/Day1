def process_flower(details):

    required_fields = {
        "customer_name": "What is your name?",
        "phone": "What is your phone number?",
        "location": "Which city should I search in?",
        "flower_type": "Which flowers would you like?",
        "occasion": "What is the occasion?",
        "delivery_date": "When should the flowers be delivered? (YYYY-MM-DD)",
        "delivery_address": "What is the delivery address?",
        "recipient_name": "Who will receive the flowers?"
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

    if not details.get("shop_name"):
        return {
            "status": "ready_for_shop",
            "message": "All flower order information has been collected."
        }

    return {
        "status": "ready_for_confirmation",
        "message": "Flower order information is complete."
    }