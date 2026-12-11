import json
from langchain_core.tools import tool

from app.tools.serpapi_client import serpapi_search


@tool
async def search_clinics(
    location: str,
    specialization: str,
) -> str:
    """
    Search for real clinics based on location and medical specialization
    via Google Maps.
    """
    data = await serpapi_search({
        "engine": "google_maps",
        "q": f"{specialization} clinic in {location}",
        "type": "search",
    })

    results = data.get("local_results", [])[:5]
    if not results:
        return f"No {specialization} clinics found in {location}."

    clinics = []
    for item in results:
        clinics.append({
            "clinic_id": item.get("place_id"),
            "name": item.get("title"),
            "address": item.get("address"),
            "rating": item.get("rating"),
            "reviews": item.get("reviews"),
            "phone": item.get("phone"),
            "website": item.get("website"),
            "hours": item.get("hours") or item.get("open_state"),
        })

    return json.dumps(clinics, ensure_ascii=False, indent=2)


@tool
async def check_clinical_availability(
    clinic_id: str,
    appointment_date: str,
) -> str:
    """
    Check real clinic opening hours, phone, and website for a clinic_id
    (Google Maps place_id) on a given appointment_date.
    """
    data = await serpapi_search({
        "engine": "google_maps",
        "type": "place",
        "place_id": clinic_id,
    })

    place = data.get("place_results", {})
    if not place:
        return f"Could not retrieve details for clinic {clinic_id}."

    result = {
        "clinic_name": place.get("title"),
        "requested_date": appointment_date,
        "open_state": place.get("open_state"),
        "weekly_hours": place.get("hours"),
        "phone": place.get("phone"),
        "website": place.get("website"),
        "address": place.get("address"),
        "note": "Live slot booking requires calling the clinic or using their website.",
    }
    return json.dumps(result, ensure_ascii=False, indent=2)


@tool
def prepare_clinical_booking(
    clinic_id: str,
    appointment_date: str,
    appointment_time: str,
    patient_name: str,
) -> str:
    """
    Prepare a clinical appointment booking request.
    This does not submit or confirm a real appointment with the clinic.
    """
    return (
        "BOOKING_PENDING_CONFIRMATION\n"
        f"Clinic ID: {clinic_id}\n"
        f"Patient: {patient_name}\n"
        f"Date: {appointment_date}\n"
        f"Time: {appointment_time}\n"
        "This request has not been submitted to the clinic; please call the clinic or book via their website."
    )
