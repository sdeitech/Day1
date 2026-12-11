import json
from langchain_core.tools import tool

from app.tools.serpapi_client import serpapi_search


@tool
async def search_hotels(
    location: str,
    check_in: str,
    check_out: str,
    guests: int,
) -> str:
    """
    Search real hotels using location, check-in/check-out dates (YYYY-MM-DD),
    and number of guests via Google Hotels.
    """
    data = await serpapi_search({
        "engine": "google_hotels",
        "q": f"Hotels in {location}",
        "check_in_date": check_in,
        "check_out_date": check_out,
        "adults": guests,
        "currency": "INR",
    })

    properties = data.get("properties", [])[:5]
    if not properties:
        return f"No hotels found in {location} for {check_in} to {check_out}."

    hotels = []
    for prop in properties:
        rate = prop.get("rate_per_night", {})
        total = prop.get("total_rate", {})
        hotels.append({
            "hotel_id": prop.get("property_token"),
            "name": prop.get("name"),
            "rating": prop.get("overall_rating"),
            "hotel_class": prop.get("extracted_hotel_class"),
            "rate_per_night": rate.get("lowest") or rate.get("display_price"),
            "total_rate": total.get("lowest") or total.get("display_price"),
            "link": prop.get("link"),
        })

    return json.dumps(hotels, ensure_ascii=False, indent=2)


@tool
async def check_hotel_availability(
    hotel_id: str,
    check_in: str,
    check_out: str,
    guests: int,
) -> str:
    """
    Check live room prices and provider availability for a hotel using its
    hotel_id (property_token), dates (YYYY-MM-DD), and number of guests.
    """
    data = await serpapi_search({
        "engine": "google_hotels",
        "q": "Hotel",
        "property_token": hotel_id,
        "check_in_date": check_in,
        "check_out_date": check_out,
        "adults": guests,
        "currency": "INR",
    })

    offers = []
    for item in (data.get("prices") or data.get("featured_prices") or [])[:5]:
        rate = item.get("rate_per_night", {})
        total = item.get("total_rate", {})
        offers.append({
            "provider": item.get("source"),
            "rate_per_night": rate.get("lowest") or rate.get("display_price"),
            "total_rate": total.get("lowest") or total.get("display_price"),
            "booking_link": item.get("link"),
        })

    result = {
        "hotel_name": data.get("name"),
        "address": data.get("address"),
        "phone": data.get("phone"),
        "check_in_time": data.get("check_in_time"),
        "check_out_time": data.get("check_out_time"),
        "offers": offers,
    }
    return json.dumps(result, ensure_ascii=False, indent=2)


@tool
def prepare_hotel_booking(
    hotel_id: str,
    check_in: str,
    check_out: str,
    guests: int,
) -> str:
    """
    Prepare a hotel reservation request summary.
    Does not complete payment or confirm a real reservation.
    """
    return (
        "BOOKING_PENDING_CONFIRMATION\n"
        f"Hotel ID: {hotel_id}\n"
        f"Check-in: {check_in}\n"
        f"Check-out: {check_out}\n"
        f"Guests: {guests}\n"
        "Please use the provider booking link from availability results to complete checkout."
    )
