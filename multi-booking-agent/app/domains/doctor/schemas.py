"""Doctor descriptor, fields and specialty vocabulary. No clinical logic."""
from app.domains.common.contracts import Action, DomainDescriptor, FieldSpec

SPECIALTY_WORDS = {
    "cardiologist": "cardiology", "cardiology": "cardiology", "heart specialist": "cardiology", "heart doctor": "cardiology",
    "dermatologist": "dermatology", "dermatology": "dermatology", "skin specialist": "dermatology", "skin doctor": "dermatology",
    "pediatrician": "pediatrics", "paediatrician": "pediatrics", "pediatrics": "pediatrics", "child specialist": "pediatrics",
    "orthopedic": "orthopedics", "orthopaedic": "orthopedics", "orthopedics": "orthopedics", "ortho": "orthopedics",
    "bone specialist": "orthopedics",
    "general physician": "general_medicine", "general medicine": "general_medicine", "gp": "general_medicine",
    "family doctor": "general_medicine", "physician": "general_medicine",
    "ent": "ent", "ear nose throat": "ent", "ent specialist": "ent",
    "gynecologist": "gynecology", "gynaecologist": "gynecology", "gynecology": "gynecology", "obgyn": "gynecology",
}
SPECIALTY_LABELS = {
    "cardiology": "Cardiology", "dermatology": "Dermatology", "pediatrics": "Pediatrics", "orthopedics": "Orthopedics",
    "general_medicine": "General medicine", "ent": "ENT", "gynecology": "Gynecology",
}

_CREATE = [Action.CREATE_BOOKING, Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY]

DESCRIPTOR = DomainDescriptor(
    domain_id="doctor",
    display_name="Doctor appointment",
    description="Find doctors by specialty and city and book, reschedule, cancel or view appointments. "
                "Administrative booking only: no diagnosis, triage or prescriptions.",
    sensitivity="MEDICAL",
    fields=[
        FieldSpec(name="specialty", label="Specialty",
                  description="Medical specialty or doctor type, e.g. cardiologist, dermatologist, pediatrician",
                  prompt="Which kind of doctor do you need (for example cardiologist, dermatologist, pediatrician, general physician)?",
                  required_for=_CREATE),
        FieldSpec(name="doctor_name", label="Doctor", description="A specific doctor's name, if the user named one",
                  prompt="Do you have a specific doctor in mind?"),
        FieldSpec(name="city", label="City", description="City where the user wants the appointment",
                  prompt="Which city should the appointment be in?", required_for=_CREATE),
        FieldSpec(name="appointment_date", label="Date", description="Appointment date exactly as the user said it",
                  prompt="Which date would you like the appointment on?", required_for=_CREATE),
        FieldSpec(name="time_pref", label="Time", description="Preferred time as the user said it (e.g. morning, 10 am)",
                  prompt="Any preferred time (morning, afternoon or evening)?"),
        FieldSpec(name="patient_name", label="Patient name", description="Name of the patient",
                  prompt="What is the patient's full name?", required_for=[Action.CREATE_BOOKING]),
        FieldSpec(name="new_date", label="New date", description="New date when rescheduling, as the user said it",
                  prompt="Which new date would you like?"),
    ],
    supported_actions=[Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY, Action.CREATE_BOOKING,
                       Action.RESCHEDULE_BOOKING, Action.CANCEL_BOOKING, Action.GET_BOOKING_DETAILS, Action.TRACK_BOOKING],
    payment_policy="NONE",
    offline_keywords=["doctor", "dr", "clinic", "cardiologist", "dermatologist", "pediatrician", "paediatrician",
                      "orthopedic", "orthopaedic", "physician", "gynecologist", "gynaecologist", "ent specialist",
                      "skin specialist", "heart specialist", "specialist", "consultation", "doctor's appointment"],
    provider_keys=["mock_clinic_a"],
)
