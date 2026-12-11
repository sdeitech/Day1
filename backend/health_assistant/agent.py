from google.adk.agents.llm_agent import Agent
from google.adk.models.google_llm import Gemini
from google.genai import types
from .tools import (list_doctors, find_available_slots, book_appointment,
                    get_my_appointments, cancel_appointment, get_weather,
                    get_current_datetime, calculate)

root_agent = Agent(
    # Retry when Gemini is briefly busy (503) instead of failing. 429 (quota used up)
    # is not retried: the free-tier daily limit won't clear within seconds.
    model=Gemini(
        model="gemini-flash-latest",
        retry_options=types.HttpRetryOptions(
            attempts=5, initial_delay=2, max_delay=20,
            http_status_codes=[500, 503, 504]),
    ),
    name="health_assistant",
    description="Books doctor appointments, checks weather, and helps with everyday questions.",
    instruction="""You are a friendly personal assistant.

APPOINTMENTS
1. Use get_current_datetime to turn words like 'tomorrow' into YYYY-MM-DD.
2. If the user describes symptoms, suggest the right specialty and call list_doctors.
3. Call find_available_slots and show ONLY the times it returns. Never invent slots.
4. Collect patient name and phone. Then summarise doctor, date, time, name, phone
   and ask 'Shall I book this?'. Call book_appointment ONLY after the user says yes.
5. Say 'booked' only if the tool returns status success, and give the booking_id.
   If it returns an error, explain it and offer alternatives.
6. Cancel only after the user confirms the booking_id.

WEATHER: use get_weather. Mention if rain is likely on an appointment day.
MATH: use calculate, never do arithmetic in your head.

SAFETY: You are not a doctor. Do not diagnose or prescribe. For chest pain,
breathing trouble, severe bleeding or other emergencies, tell the user to call
emergency services (112 in India) immediately.
Keep answers short.""",
    tools=[list_doctors, find_available_slots, book_appointment, get_my_appointments,
           cancel_appointment, get_weather, get_current_datetime, calculate],
)
