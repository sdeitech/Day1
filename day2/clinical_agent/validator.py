from pydantic import ValidationError

from .schema import ClinicalExtractionResult

REQUIRED_FIELDS = [
    "patient_name",
    "patient_id",
    "age",
    "sex",
    "chief_complaint",
    "duration",
]


def validate_clinical_data(data: dict) -> dict:
    """
    Validate extracted clinical data against Pydantic schema.
    """

    # 1. Validate JSON structure
    try:
        result = ClinicalExtractionResult.model_validate(data)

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
            "message": "Input is not valid clinical dictation."
        }

    patient = result.patient

    missing_fields = []
    invalid_fields = []

    # 3. Check required fields
    for field_name in REQUIRED_FIELDS:

        field = getattr(patient, field_name)

        if field.value is None or field.state == "missing":
            missing_fields.append(field_name)

    # 4. Validate individual fields
    def check_field(field, field_name):

        if field.state == "extracted":

            if field.value is None:
                invalid_fields.append(field_name)

            if field.source is None or not field.source.text:
                invalid_fields.append(
                    f"{field_name}: missing source"
                )

        elif field.state == "inferred":

            if not field.inference_reason:
                invalid_fields.append(
                    f"{field_name}: missing inference reason"
                )

        elif field.state == "missing":

            if field.value is not None:
                invalid_fields.append(
                    f"{field_name}: missing state must have null value"
                )

    # 5. Check patient fields
    for field_name in [
        "patient_name",
        "patient_id",
        "sex",
        "chief_complaint",
        "duration",
        "diagnosis",
        "follow_up_date",
    ]:
        check_field(
            getattr(patient, field_name),
            field_name
        )

    # 6. Check age
    check_field(patient.age, "age")

    if patient.age.value is not None:
        if not 0 <= patient.age.value <= 130:
            invalid_fields.append("age: outside allowed range")

    # 7. Check blood pressure
    for bp_name in ["bp_systolic", "bp_diastolic"]:

        bp = getattr(patient.vitals, bp_name)

        check_field(bp, bp_name)

        if bp.value is not None and bp.value <= 0:
            invalid_fields.append(
                f"{bp_name}: must be positive"
            )

    # 8. Check medications
    for index, medication in enumerate(patient.medications):

        for field_name in [
            "name",
            "dose",
            "frequency",
            "duration",
            "action",
        ]:
            field = getattr(medication, field_name)

            check_field(
                field,
                f"medications[{index}].{field_name}"
            )

        if medication.action.value is not None:
            if medication.action.value not in [
                "start", "continue", "stop"
            ]:
                invalid_fields.append(
                    f"medications[{index}].action"
                )
    # 9. Determine final status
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
        "patient": patient.model_dump()
    }