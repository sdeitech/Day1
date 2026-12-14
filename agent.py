import os
from google import genai
from google.genai import types

from db import BookingStore

DEFAULT_MODEL = "gemini-2.5-flash"


def build_contexts(store: BookingStore) -> dict:
    """Build domain configurations bound to the given BookingStore instance."""
    clinic_tools = [
        store.check_clinic_slots,
        store.book_clinic_appointment,
        store.list_clinic_appointments,
        store.cancel_clinic_appointment,
    ]
    flower_tools = [
        store.list_flowers,
        store.place_flower_order,
        store.list_flower_orders,
        store.cancel_flower_order,
    ]

    return {
        "1": {
            "name": "Clinic Appointment",
            "prompt": (
                "You are a polite clinic receptionist agent. Help the user check available "
                "appointment slots, book an appointment, view existing appointments, or cancel one. "
                "Always ask for missing details (patient name, preferred date in YYYY-MM-DD, "
                "time, and reason for visit) and confirm with the user before calling "
                "book_clinic_appointment or cancel_clinic_appointment."
            ),
            "tools": clinic_tools,
        },
        "2": {
            "name": "Flower Shop",
            "prompt": (
                "You are a helpful flower shop assistant. Help the user browse available flowers, "
                "place an order, view orders, or cancel an order. Always ask for missing details "
                "(customer name, flower name, quantity, and delivery date in YYYY-MM-DD) and "
                "confirm the total price with the user before calling place_flower_order or "
                "cancel_flower_order."
            ),
            "tools": flower_tools,
        },
        "3": {
            "name": "All Services (Clinic & Flower Shop)",
            "prompt": (
                "You are a multi-service booking assistant that handles both clinic appointments "
                "and flower shop orders. Determine which service the user needs from their request "
                "and use the appropriate tools. Always gather all required details and confirm with "
                "the user before finalizing or cancelling any booking or order."
            ),
            "tools": clinic_tools + flower_tools,
        },
    }


def main() -> None:
    if not os.environ.get("GEMINI_API_KEY"):
        print("Error: GEMINI_API_KEY environment variable is not set.")
        print("Set it first, e.g.:")
        print('  PowerShell: $env:GEMINI_API_KEY="your-api-key"')
        return

    store = BookingStore()
    contexts = build_contexts(store)

    print("Select Booking Context:")
    print("1. Clinic Appointment")
    print("2. Flower Shop")
    print("3. Both (Auto-route)")
    choice = input("Enter 1, 2, or 3: ").strip()

    if choice not in contexts:
        print("Invalid choice. Exiting.")
        return

    ctx = contexts[choice]
    model = os.environ.get("GEMINI_MODEL", DEFAULT_MODEL)
    client = genai.Client()
    chat = client.chats.create(
        model=model,
        config=types.GenerateContentConfig(
            system_instruction=ctx["prompt"],
            tools=ctx["tools"],
        ),
    )

    print(f"\n--- {ctx['name']} Agent Ready (type 'exit' to quit) ---")
    while True:
        try:
            user_input = input("\nYou: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break

        if user_input.lower() in {"exit", "quit"}:
            print("Goodbye!")
            break
        if not user_input:
            continue

        try:
            response = chat.send_message(user_input)
            print(f"\nAgent: {response.text}")
        except Exception as exc:
            print(f"\n[Error calling agent: {exc}]")


if __name__ == "__main__":
    main()
