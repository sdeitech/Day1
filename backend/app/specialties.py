"""Specialties the clinic offers. Used by the seed data and by the triage prompt/schema."""

SPECIALTIES: dict[str, str] = {
    "General Physician": "fever, cold, cough, fatigue, general or unclear complaints",
    "Cardiologist": "chest pain, palpitations, high blood pressure, breathlessness on exertion",
    "Dermatologist": "skin rash, acne, itching, hair loss, nail problems",
    "Orthopedic": "joint, bone, back or neck pain, sprains, fractures",
    "ENT Specialist": "ear pain, hearing problems, sinus, throat pain, tonsils",
    "Pediatrician": "any health issue for a child under 14",
    "Neurologist": "migraine, recurring headaches, dizziness, numbness, seizures",
    "Gastroenterologist": "stomach pain, acidity, indigestion, diarrhea, constipation",
}
