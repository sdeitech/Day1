"""Florist descriptor, fields and vocabulary."""
from app.domains.common.contracts import Action, DomainDescriptor, FieldSpec

FLOWERS = {
    "rose": "rose", "roses": "rose", "tulip": "tulip", "tulips": "tulip", "lily": "lily", "lilies": "lily",
    "orchid": "orchid", "orchids": "orchid", "sunflower": "sunflower", "sunflowers": "sunflower",
    "carnation": "carnation", "carnations": "carnation",
}
COLORS = ["red", "white", "pink", "yellow", "purple", "blue", "orange"]
MIN_QTY, MAX_QTY = 1, 500
MAX_DAYS_AHEAD = 60

_CREATE = [Action.CREATE_BOOKING, Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY]

DESCRIPTOR = DomainDescriptor(
    domain_id="florist",
    display_name="Flowers",
    description="Order flowers and bouquets for delivery; change delivery address, cancel or track an order.",
    fields=[
        FieldSpec(name="flower", label="Flower", description="Flower type: rose, tulip, lily, orchid, sunflower or carnation",
                  prompt="Which flowers would you like (roses, tulips, lilies, orchids, sunflowers or carnations)?",
                  required_for=_CREATE),
        FieldSpec(name="color", label="Colour", description="Flower colour, e.g. red, white, pink, yellow",
                  prompt="Any colour preference?"),
        FieldSpec(name="quantity", label="Quantity", description="Number of stems",
                  prompt="How many stems would you like?", required_for=_CREATE),
        FieldSpec(name="delivery_date", label="Delivery date", description="Delivery date exactly as the user said it",
                  prompt="Which date should we deliver?", required_for=_CREATE),
        FieldSpec(name="delivery_time", label="Delivery time", description="Preferred delivery time as the user said it",
                  prompt="Any preferred delivery time?"),
        FieldSpec(name="address", label="Delivery address", description="Full delivery address including the city",
                  prompt="What is the full delivery address (including the city)?", required_for=_CREATE),
        FieldSpec(name="recipient_name", label="Recipient", description="Name of the person receiving the flowers",
                  prompt="What is the recipient's name?", required_for=_CREATE),
        FieldSpec(name="new_address", label="New address", description="New delivery address when changing an order",
                  prompt="What is the new delivery address (including the city)?"),
    ],
    supported_actions=[Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY, Action.CREATE_BOOKING,
                       Action.UPDATE_BOOKING, Action.CANCEL_BOOKING, Action.TRACK_BOOKING, Action.GET_BOOKING_DETAILS],
    payment_policy="AUTHORIZE_THEN_CAPTURE",
    offline_keywords=["flower", "flowers", "bouquet", "florist", "rose", "roses", "tulip", "tulips", "lily", "lilies",
                      "orchid", "orchids", "sunflower", "sunflowers", "carnation", "carnations", "flower order"],
    provider_keys=["mock_florist_a", "mock_florist_b"],
)
