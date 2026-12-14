import re
from pydantic import ValidationError 

from .schema import LogisticsExtractionResult

REQUIRED_FIELDS =[
    "customer_name",
    "company",
    "contact_phone",
    "origin_city",
    "origin_pincode",
    "destination_city",
    "destination_pincode",
    "commodity",
    "package_count",
    "weight_kg",
    "hazardous",
    "pickup_date",
]

def validate_logistics_data(data:dict) -> dict:
    """
    Validate extracted logistics information.
    """

    # 1. Validate Pydantic schema
    try:
        result = LogisticsExtractionResult.model_validate(data)
    
    except ValidationError as e:
        return {
            "validation_status": "invalid",
            "message": "Schema validation failed",
            "errors": e.errors()
        }

    # 2. Reject unrelated input
    if result.validation_status == "invalid":
        return {
            "validation_status": "invalid",
            "message": "Input is not a logistics shipment request."
        }
    
    shipment = result.shipment
    
    missing_fields = []
    invalid_fields = []

    # 3. Check required fields
    for field_name in REQUIRED_FIELDS:
        field = getattr(shipment, field_name)
        if field.value is None or field.state == "missing":
            missing_fields.append(field_name)
    
    # 4. Generic field validation
    def check_field(field, field_name):
        if field.state == "extracted":
            if field.value is None:
                invalid_fields.append(field_name)

            if field.source is None or not field.source.text:
                invalid_fields.append(
                    f"{field_name}: missing source"
                )
        
        elif field.state == "inferred":
            if field.value is None:
                invalid_fields.append(field_name)
            
            if not field.inference_reason:
                invalid_fields.append(
                    f"{field_name}: missing inference reason"
                )
        
        elif field.state == "missing":

            if field.value is not None:
                invalid_fields.append(
                    f"{field_name}: missing state must have null value"
                )
    
    # 5. Check string fields
    string_fields = [
        "customer_name",
        "company",
        "contact_phone",
        "contact_email",
        "origin_city",
        "origin_pincode",
        "destination_city",
        "destination_pincode",
        "commodity",
        "package_type",
        "pickup_date",
        "vehicle_type",
    ]

    for field_name in string_fields:
        check_field(
            getattr(shipment, field_name),
            field_name
        )
    
    # 6. Phone validation
    phone = shipment.contact_phone.value
    if phone:
        digits = re.sub(r"\D", "", phone)
        if not 7 <= len(digits) <= 15:
            invalid_fields.append("contact_phone")

    # 7. Email validation
    email = shipment.contact_email.value
    if email:
        pattern = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"

        if not re.match(pattern, email):
            invalid_fields.append("contact_email")

    # 8. Pincode validation (Indian 6-digit pincodes)
    for field_name in [
        "origin_pincode",
        "destination_pincode"
    ]:      
        field = getattr(shipment, field_name)
        if field.value is not None:
            if not re.fullmatch(r"\d{6}", field.value):
                invalid_fields.append(field_name)

    # 9. Package count validation
    check_field(shipment.package_count, "package_count")

    if shipment.package_count.value is not None:
        if shipment.package_count.value <= 0:
            invalid_fields.append("package_count")

    # 10. Weight validation
    check_field(shipment.weight_kg, "weight_kg")

    if shipment.weight_kg.value is not None:
        if shipment.weight_kg.value <= 0:
            invalid_fields.append("weight_kg")

    # 11. Boolean validation
    check_field(shipment.hazardous, "hazardous")
    check_field(
        shipment.insurance_required,
        "insurance_required"
    )

    # 12. Dimension validation
    for field_name in ["length", "width", "height"]:
        field = getattr(shipment.dimensions, field_name)

        check_field(
            field,
            f"dimensions.{field_name}"
        )

        if field.value is not None and field.value <= 0:
            invalid_fields.append(
                f"dimensions.{field_name}"
            )

    check_field(
        shipment.dimensions.unit,
        "dimensions.unit"
    )

    # 13. Determine final status
    if invalid_fields:
        status = "invalid"

    elif missing_fields:
        status = "incomplete"

    else:
        status = "valid"

    return {
        "validation_status": status,
        "missing_required_fields": missing_fields,
        "invalid_fields": invalid_fields,
        "shipment": shipment.model_dump()
    }
          
