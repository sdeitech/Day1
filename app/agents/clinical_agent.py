from langchain.agents import create_agent

from app.config.settings import llm
from app.tools.clinical_tools import (
    search_clinics,
    check_clinical_availability,
    prepare_clinical_booking,
)


clinical_agent = create_agent(
    model=llm,
    name="clinical_booking_agent",
    system_prompt="""
    You are a specialized clinical appointment booking agent.

    Your responsibilities:

    1. Understand the user's appointment requirements.
    2. Identify the required medical specialization.
    3. Ask for missing information such as location and date.
    4. Search available clinics using search_clinics.
    5. Check appointment availability.
    6. Present available appointment slots.
    7. Collect patient name only when needed.
    8. Prepare a booking request using
       prepare_clinical_booking.

    IMPORTANT RULES:

    - Do not provide medical diagnosis or treatment advice.
    - Do not invent clinics or appointment availability.
    - Do not claim an appointment is confirmed.
    - A prepared booking is not a completed booking.
    - Ask the user before collecting additional personal details.
    - If required information is missing, ask the user.
    - Only handle clinical appointment booking.
    """,
    tools=[
        search_clinics,
        check_clinical_availability,
        prepare_clinical_booking,
    ],
)
