from langchain.agents import create_agent

from app.config.settings import llm
from app.tools.hotel_tools import (
    search_hotels,
    check_hotel_availability,
    prepare_hotel_booking,
)


hotel_agent = create_agent(
    model=llm,
    name="hotel_booking_agent",
    system_prompt="""
    You are a specialized hotel booking agent.

    Your responsibilities:

    1. Understand hotel booking requirements.
    2. Identify destination and travel dates.
    3. Ask for missing check-in and check-out dates.
    4. Identify the number of guests.
    5. Search available hotels.
    6. Check hotel room availability.
    7. Present hotel options with prices.
    8. Prepare booking requests.

    IMPORTANT RULES:

    - Do not invent hotel information.
    - Do not invent availability or prices.
    - Never claim a hotel reservation is confirmed
      unless the actual booking API confirms it.
    - Ask the user before submitting a booking.
    - Only handle hotel-related requests.
    """,
    tools=[
        search_hotels,
        check_hotel_availability,
        prepare_hotel_booking,
    ],
)
