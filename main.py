
from agents.orchestrator import understand_message
from agents.patient_agent import process_patient
from agents.flower_agent import process_flower


def print_header():
    print("\n" + "=" * 55)
    print("       GEMINI AI BOOKING AGENT")
    print("=" * 55)
    print("  1. Patient Appointment Booking")
    print("  2. Flower Booking")
    print("=" * 55)
    print("Type 'exit' to quit.")
    print("Type 'cancel' to restart a booking.")
    print("=" * 55)


def merge_details(old_details, new_details):
    merged = old_details.copy()

    for key, value in new_details.items():
        if value is not None and value != "":
            merged[key] = value

    return merged


def display_summary(service, details):
    print("\n" + "=" * 50)
    print("             BOOKING SUMMARY")
    print("=" * 50)

    if service == "patient":
        print("Booking Type: Patient Appointment")
    else:
        print("Booking Type: Flower Order")

    for key, value in details.items():
        if value:
            print(f"{key.replace('_', ' ').title()}: {value}")

    print("=" * 50)


def main():

    print_header()

    current_service = None
    details = {}
    awaiting_confirmation = False

    while True:

        try:
            message = input("\nYou: ").strip()

            if not message:
                continue

            if message.lower() == "exit":
                print("\nAgent: Thank you! Goodbye.")
                break

            if message.lower() == "cancel":
                current_service = None
                details = {}
                awaiting_confirmation = False

                print("\nAgent: Your current request has been cancelled.")
                continue

            # Handle confirmation without another Gemini call.
            if awaiting_confirmation:

                if message.lower() in ["yes", "y", "confirm"]:

                    print("\nAgent: Your booking request is confirmed!")
                    print("Demo booking completed successfully.")
                    print("Note: No real appointment or flower order was placed.")

                    current_service = None
                    details = {}
                    awaiting_confirmation = False
                    continue

                elif message.lower() in ["no", "n", "cancel"]:

                    print("\nAgent: Booking cancelled.")

                    current_service = None
                    details = {}
                    awaiting_confirmation = False
                    continue

                else:
                    print(
                        "\nAgent: Please type YES to confirm "
                        "or NO to cancel."
                    )
                    continue

            # Send the message to Gemini.
            print("\nAgent: Thinking...")

            result = understand_message(
                message,
                current_service,
                details
            )

            service = result.get("service", "unknown")
            new_details = result.get("details", {}) or {}

            # Identify the booking service.
            if current_service is None:

                if service not in ["patient", "flower"]:

                    print(
                        "\nAgent: I can help you with "
                        "patient appointments or flower bookings."
                    )
                    continue

                current_service = service

                print(f"\nAgent: I identified your request as {service} booking.")

            elif service in ["patient", "flower"]:

                if service != current_service:

                    print(
                        "\nAgent: Please finish or cancel your "
                        "current booking before starting another."
                    )
                    continue

            # Preserve previously collected information.
            details = merge_details(details, new_details)

            # Run the correct specialized agent.
            if current_service == "patient":

                agent_result = process_patient(details)

            else:

                agent_result = process_flower(details)

            status = agent_result["status"]

            # Ask for missing information.
            if status == "collecting":

                print(
                    "\nAgent: " + agent_result["question"]
                )

            # Ask for clinic preference.
            elif status == "ready_for_clinic":

                print(
                    "\nAgent: Great! I have collected your patient details."
                )

                clinic = input(
                    "Agent: Which clinic would you prefer? "
                ).strip()

                if clinic:
                    details["clinic_name"] = clinic
                    display_summary(current_service, details)

                    print(
                        "\nAgent: This is a demo appointment. "
                        "Would you like to confirm this request?"
                    )

                    awaiting_confirmation = True

            # Ask for flower shop preference.
            elif status == "ready_for_shop":

                print(
                    "\nAgent: Great! I have collected your flower order details."
                )

                shop = input(
                    "Agent: Which flower shop would you prefer? "
                ).strip()

                if shop:
                    details["shop_name"] = shop
                    display_summary(current_service, details)

                    print(
                        "\nAgent: This is a demo order. "
                        "Would you like to confirm this request?"
                    )

                    awaiting_confirmation = True

        except KeyboardInterrupt:
            print("\n\nAgent: Goodbye!")
            break

        except Exception as error:
            print(f"\nError: {error}")
            print("Please try again.")


if __name__ == "__main__":
    main()
    