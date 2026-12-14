from pydantic import BaseModel, Field
from typing import Optional, List, Literal

# 1. Data state
DataState = Literal["extracted","inferred","missing"]

# 2. Source information
class DataSource(BaseModel):
    text: Optional[str]=None
    speaker: Optional[str]=None
    timestamp:  Optional[str]=None

# 3. String field
class ExtractedField(BaseModel):
    value: Optional[str]=None
    state: DataState
    source: Optional[DataSource]=None
    inference_reason: Optional[str]=None

# 4. Numeric field
class ExtractedNumber(BaseModel):
    value: Optional[float] = None
    state: DataState
    source: Optional[DataSource]=None
    inference_reason: Optional[str] = None

# 5. Integer field
class ExtractedInteger(BaseModel):
    value: Optional[int] = None
    state: DataState
    source: Optional[DataSource] = None
    inference_reason: Optional[str] = None

# 6. Boolean field
class ExtractedBoolean(BaseModel):
    value: Optional[bool] = None
    state: DataState
    source: Optional[DataSource] = None
    inference_reason: Optional[str] = None

# 7. Shipment dimensions
class ShipmentDimension(BaseModel):
    length:ExtractedNumber
    width:ExtractedNumber
    height:ExtractedNumber
    unit:ExtractedField

# 8. Logistics shipment schema
class LogisticsShipmentSchema(BaseModel):
    # Customer information
    customer_name:ExtractedField
    company:ExtractedField
    contact_phone:ExtractedField
    contact_email:ExtractedField

    # Origin information
    origin_city:ExtractedField
    origin_pincode:ExtractedField

    # Destination information
    destination_city: ExtractedField
    destination_pincode: ExtractedField

    # Shipment information
    commodity: ExtractedField
    package_type: ExtractedField
    package_count:ExtractedInteger
    weight_kg: ExtractedNumber
    dimensions: ShipmentDimension

    # Special requirements
    hazardous: ExtractedBoolean
    pickup_date: ExtractedField
    vehicle_type: ExtractedField
    insurance_required: ExtractedBoolean

# 9. Final extraction result

class LogisticsExtractionResult(BaseModel):
    input_type: Literal["logistics_shipment"]

    validation_status: Literal[
        "valid",
        "incomplete",
        "invalid"
    ]

    shipment: LogisticsShipmentSchema

    missing_required_fields: List[str] = Field(
        default_factory=list
    )

    invalid_fields: List[str] = Field(
        default_factory=list
    )

    clarification_questions: List[str] = Field(
        default_factory=list
    )