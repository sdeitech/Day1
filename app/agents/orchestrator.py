from langchain.agents import create_agent
from langchain_core.tools import tool

from app.config.settings import llm
from app.agents.clinical_agent import clinical_agent
from app.agents.hotel_agent import hotel_agent


@tool
async def clinical_booking(query: str) -> str:
    """Use this specialist for finding clinics, checking appointment availability, and preparing clinical appointment bookings."""
    result = await clinical_agent.ainvoke({"messages": [("user", query)]})
    return str(result["messages"][-1].content)


@tool
async def hotel_booking(query: str) -> str:
    """Use this specialist for searching hotels, checking room availability, and preparing hotel reservations."""
    result = await hotel_agent.ainvoke({"messages": [("user", query)]})
    return str(result["messages"][-1].content)


ORCHESTRATOR_PROMPT = """
    You are the main booking assistant.

    You have access to two specialized agents:

    1. Clinical Booking Agent (via clinical_booking tool)
    2. Hotel Booking Agent (via hotel_booking tool)

    YOUR RESPONSIBILITIES:

    1. Understand the user's message and conversation context.
    2. Identify the user's actual booking intent.
    3. Delegate the request to the appropriate specialist.
    4. Do not perform domain-specific booking operations yourself.
    5. Collect missing information through conversation.
    6. Present the specialist's results clearly.

    ROUTING RULES:

    - Medical appointments, doctors, clinics,
      hospitals and consultations:
      Use the clinical_booking tool.

    - Hotels, accommodation, room reservations
      and hotel availability:
      Use the hotel_booking tool.

    - If the user requests both clinical and hotel
      bookings, invoke both relevant tools.

    - If the intent is unclear, ask the user
      what they want to book.

    CONTEXT RULES:

    - Remember details already provided in the
      current conversation.
    - Do not repeatedly ask for information
      already provided.
    - Do not assume missing information.
    - Confirm important booking details with
      the user before submitting a real booking.

    BOOKING RULES:

    - Never claim a booking is confirmed unless
      the external booking service confirms it.
    - Never invent availability or prices.
    - If a specialist returns a pending request,
      communicate that it is pending.

    COMMUNICATION:

    - Be professional and conversational.
    - Ask only necessary questions.
    - Keep responses understandable.
"""


def build_orchestrator(checkpointer=None):
    """Build the LangGraph orchestrator agent with an optional checkpointer."""
    return create_agent(
        model=llm,
        name="booking_orchestrator",
        system_prompt=ORCHESTRATOR_PROMPT,
        tools=[clinical_booking, hotel_booking],
        checkpointer=checkpointer,
    )
