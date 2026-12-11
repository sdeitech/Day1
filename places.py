"""Real places near the user, from OpenStreetMap (free, no API key).

Uses the public Nominatim service (https://nominatim.org): geocoding ("Vijay Nagar, Indore" -> lat/lon),
reverse geocoding (lat/lon -> area name) and place search ("dentist" inside a box around the user).
Bookings stay DEMO-ONLY: nothing is ever sent to these businesses.

Nominatim's usage policy: at most 1 request per second and an identifying User-Agent. Results are cached.
"""
import json
import math
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

NOMINATIM = os.getenv("NOMINATIM_URL", "https://nominatim.openstreetmap.org")
HEADERS = {"User-Agent": "workshop-booking-agent-demo/0.1", "Accept-Language": "en"}

# What to search for, per specialty (first queries are the most specific).
SEARCHES = {
    "Dentist": ["dentist"],
    "Dermatologist": ["dermatologist", "skin clinic"],
    "Pediatrician": ["pediatrician", "child clinic", "children hospital"],
    "General Physician": ["clinic", "doctors"],
    "florist": ["florist"],
}
# Skip places whose name says they're a different specialty (e.g. an eye hospital for a fever).
NONE = re.compile(r"(?!x)x")
OTHER = {"General Physician": re.compile(r"(?i)eye|dental|dentist|skin|derma|child|p(a)?ediatric|ortho|physio|ivf|maternity"),
         "Dentist": re.compile(r"(?i)eye|skin|derma"),
         "Dermatologist": re.compile(r"(?i)eye|dental|dentist|child")}
RADII_DEG = [0.03, 0.08, 0.2]  # ~3 km, ~9 km, ~22 km boxes, widened until something is found

_cache: dict = {}
_last_call = [0.0]


class PlaceError(Exception):
    """Network or lookup problem; the agent falls back to the demo businesses."""


def _get(path: str, params: dict):
    url = f"{NOMINATIM}/{path}?{urllib.parse.urlencode(params)}"
    if url in _cache:
        return _cache[url]
    wait = 1.05 - (time.monotonic() - _last_call[0])  # be polite: max 1 request per second
    if wait > 0:
        time.sleep(wait)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=12) as r:
            data = json.loads(r.read())
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise PlaceError(f"OpenStreetMap lookup failed: {e}") from None
    finally:
        _last_call[0] = time.monotonic()
    _cache[url] = data
    return data


COORDS_RE = re.compile(r"^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$")


def locate(text: str) -> dict:
    """'Vijay Nagar, Indore' or '22.69,75.85' -> {'lat', 'lon', 'label'}. Raises PlaceError if not found."""
    m = COORDS_RE.match(text or "")
    if m:
        lat, lon = float(m[1]), float(m[2])
        rev = _get("reverse", {"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 16, "addressdetails": 1})
        return {"lat": lat, "lon": lon, "label": _short_label(rev.get("address", {})) or f"{lat:.4f}, {lon:.4f}"}
    hits = _get("search", {"q": text, "format": "jsonv2", "limit": 1, "addressdetails": 1})
    if not hits:
        raise PlaceError(f"I couldn't find '{text}' on the map.")
    h = hits[0]
    label = _short_label(h.get("address", {}))
    first = text.split(",")[0].strip().title()
    if first and first.lower() not in label.lower():  # keep the area the user named
        label = f"{first}, {label}" if label else first
    return {"lat": float(h["lat"]), "lon": float(h["lon"]), "label": label}


def _short_label(a: dict) -> str:
    area = a.get("suburb") or a.get("neighbourhood") or a.get("quarter") or a.get("road")
    city = a.get("city") or a.get("town") or a.get("village") or a.get("county")
    if not area and city and a.get("postcode"):
        city = f"{city} {a['postcode']}"
    return ", ".join(x for x in (area, city) if x)


def _km(lat1, lon1, lat2, lon2) -> float:
    p = math.pi / 180
    a = (math.sin((lat2 - lat1) * p / 2) ** 2
         + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin((lon2 - lon1) * p / 2) ** 2)
    return 12742 * math.asin(math.sqrt(a))


def find_nearby(kind: str, lat: float, lon: float, limit: int = 4) -> list:
    """kind = a specialty ('Dentist', ...) or 'florist'. Returns the closest named places."""
    found = {}
    for d in RADII_DEG:
        box = f"{lon - d},{lat + d},{lon + d},{lat - d}"
        for q in SEARCHES.get(kind, ["clinic"]):
            for h in _get("search", {"q": q, "format": "jsonv2", "limit": 15, "viewbox": box, "bounded": 1,
                                     "extratags": 1, "addressdetails": 1}):
                name = (h.get("name") or "").strip()
                if not name or h.get("osm_id") in found or OTHER.get(kind, NONE).search(name):
                    continue
                ex, a = h.get("extratags") or {}, h.get("address") or {}
                street = ", ".join(x for x in (a.get("house_number"), a.get("road"),
                                               a.get("suburb") or a.get("neighbourhood")) if x)
                found[h["osm_id"]] = {
                    "name": name,
                    "address": street or h.get("display_name", "").split(",", 2)[-1].strip()[:70],
                    "phone": (ex.get("phone") or ex.get("contact:phone") or "").split(";")[0].strip() or None,
                    "hours": ex.get("opening_hours"),
                    "km": round(_km(lat, lon, float(h["lat"]), float(h["lon"])), 1),
                    "map": f"https://www.openstreetmap.org/{h.get('osm_type', 'node')}/{h['osm_id']}",
                }
        if len(found) >= limit:
            break
    return sorted(found.values(), key=lambda p: p["km"])[:limit]
