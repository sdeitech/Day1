"""Clinic appointment tools. Patient data is only the minimum needed to book (name); no
medical history is collected or sent to the LLM beyond what the user types in chat."""
from datetime import date

from pydantic import BaseModel, Field

from app.integrations.base_integration import IntegrationError
from app.integrations.healthcare_api import SandboxClinicProvider
from app.tools.tool_registry import Tool, ToolContext
from app.validators.response_validator import is_verified_booking


class ClinicSearchInput(BaseModel):
    city: str = Field(min_length=1, max_length=100)
    specialty: str = Field(min_length=1, max_length=60)
    date: date


class ClinicOption(BaseModel):
    option_id: str
    doctor: str
    clinic: str
    specialty: str
    available_times: list[str] = Field(min_length=1)


class ClinicBookInput(BaseModel):
    option: ClinicOption
    date: date
    patient_name: str = Field(min_length=1, max_length=100)
    time: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")


class ClinicSearchTool(Tool):
    name = "clinic_search"
    description = "Find doctors and open appointment slots by specialty, city and date."
    input_model = ClinicSearchInput
    category = "healthcare"
    output_description = "options: list of {option_id, doctor, specialty, clinic, available_times}"

    def __init__(self, provider: SandboxClinicProvider):
        self.provider = provider

    def run(self, p: ClinicSearchInput, ctx: ToolContext) -> dict:
        opts = self.provider.search(p.city, p.specialty, p.date.isoformat())
        return {"options": opts, "provider": self.provider.provider_name, "sandbox": True}


class ClinicBookTool(Tool):
    name = "clinic_book"
    description = "Book an appointment slot with a selected doctor. Requires explicit user confirmation."
    input_model = ClinicBookInput
    side_effect = True
    requires_confirmation = True
    category = "healthcare"
    output_description = "verified appointment: confirmation_id, status, doctor, clinic, date, time"

    def __init__(self, provider: SandboxClinicProvider):
        self.provider = provider

    def run(self, p: ClinicBookInput, ctx: ToolContext) -> dict:
        rec = self.provider.book(ctx.idempotency_key, p.option.model_dump(), p.date.isoformat(), p.patient_name, p.time)
        # Read the appointment back from the provider before telling the user it worked.
        data = {**self.provider.verify(rec["confirmation_id"]), "verified": True, "provider": self.provider.provider_name}
        if not is_verified_booking(data):
            raise IntegrationError(f"Provider reports appointment status '{data.get('status')}'")
        return data
