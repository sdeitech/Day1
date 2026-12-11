"""Small text helpers shared by domain modules."""
from __future__ import annotations

import re

CITY_ALIASES = {
    "bengaluru": "Bengaluru", "bangalore": "Bengaluru", "hyderabad": "Hyderabad", "secunderabad": "Hyderabad",
    "mumbai": "Mumbai", "bombay": "Mumbai", "delhi": "Delhi", "new delhi": "Delhi", "chennai": "Chennai",
    "madras": "Chennai", "pune": "Pune",
}

NUMBER_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
                "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "twenty five": 25,
                "thirty": 30, "forty": 40, "fifty": 50, "hundred": 100, "a dozen": 12, "dozen": 12,
                "two dozen": 24, "three dozen": 36}


def find_city(text: str, allowed: list[str] | None = None) -> str | None:
    lowered = text.lower()
    for alias in sorted(CITY_ALIASES, key=len, reverse=True):
        if re.search(rf"\b{re.escape(alias)}\b", lowered):
            city = CITY_ALIASES[alias]
            if allowed is None or city in allowed:
                return city
    return None


def parse_int(value: str) -> int | None:
    v = value.strip().lower()
    m = re.search(r"\d+", v)
    if m:
        return int(m.group(0))
    for words in sorted(NUMBER_WORDS, key=len, reverse=True):
        if re.search(rf"\b{words}\b", v):
            return NUMBER_WORDS[words]
    return None


def clean_name(value: str) -> str | None:
    v = re.sub(r"[^A-Za-z .'-]", "", value).strip(" .")
    if 2 <= len(v) <= 60:
        return " ".join(w.capitalize() if w.islower() else w for w in v.split())
    return None


NAME_STOPWORDS = {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Tomorrow", "Today",
                  "Me", "My", "Our", "The", "Next", "This", "Dr", "Doctor", "Delivery", "Anniversary", "Birthday",
                  "Dinner", "Bengaluru", "Bangalore", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"}
