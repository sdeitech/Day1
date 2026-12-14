from pydantic import BaseModel, Field
from typing import Optional, List, Literal

# 1. Data state
DataState = Literal["extracted", "inferred", "missing"]

# 2. Source information
class DataSource(BaseModel):
    speaker: Optional[str] = None
    text: Optional[str] = None
    timestamp: Optional[str] = None

# 3. Generic extracted field
class ExtractedField(BaseModel):
    value: Optional[str] = None
    state: DataState
    source: Optional[DataSource] = None
    inference_reason: Optional[str] = None

# 4. Numeric extracted field
class ExtractedNumber(BaseModel):
    value: Optional[float] = None
    state: DataState
    source: Optional[DataSource] = None
    inference_reason: Optional[str] = None


# 5. Patient vital signs
class Vitals(BaseModel):
    bp_systolic: ExtractedNumber
    bp_diastolic: ExtractedNumber


# 6. Medication details
class Medication(BaseModel):
    name: ExtractedField
    dose: ExtractedField
    frequency: ExtractedField
    duration: ExtractedField
    action: ExtractedField

# 7. Clinical patient schema
class ClinicalPatientSchema(BaseModel):

    patient_name: ExtractedField
    patient_id: ExtractedField
    age: ExtractedNumber
    sex: ExtractedField

    chief_complaint: ExtractedField
    duration: ExtractedField

    vitals: Vitals

    history: List[ExtractedField] = Field(default_factory=list)

    medications: List[Medication] = Field(default_factory=list)

    diagnosis: ExtractedField

    investigations: List[ExtractedField] = Field(default_factory=list)

    follow_up_date: ExtractedField

# 8. Validation information
class ClinicalExtractionResult(BaseModel):

    input_type: Literal["clinical_dictation"]

    validation_status: Literal[
        "valid",
        "incomplete",
        "invalid"
    ]

    patient: ClinicalPatientSchema

    missing_required_fields: List[str] = Field(default_factory=list)

    invalid_fields: List[str] = Field(default_factory=list)

    clarification_questions: List[str] = Field(default_factory=list)