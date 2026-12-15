package com.aiagent.extraction.schema;

import com.aiagent.exception.NotFoundException;
import org.springframework.stereotype.Component;

import java.util.List;

import static com.aiagent.extraction.schema.FieldDef.of;
import static com.aiagent.extraction.schema.FieldType.*;

/** Registry of the supported extraction schemas. */
@Component
public class ExtractionSchemas {

    public static final String CLINICAL = "clinical_consult";
    public static final String LOGISTICS = "shipment_booking";

    private final List<ExtractionSchema> all = List.of(clinical(), logistics());

    public List<ExtractionSchema> all() {
        return all;
    }

    public ExtractionSchema get(String id) {
        return all.stream().filter(s -> s.id().equals(id)).findFirst()
                .orElseThrow(() -> new NotFoundException("Unknown extraction schema: " + id));
    }

    static ExtractionSchema clinical() {
        return new ExtractionSchema(CLINICAL, "Clinical consultation",
                "Doctor–patient consultation notes or dictation → structured record and SOAP note.",
                """
                - history: past medical, surgical, family and social history, allergies and relevant risk factors, \
                one item each (e.g. "type 2 diabetes for 10 years", "allergic to penicillin").
                - medications: every drug discussed. action = "start" for a newly prescribed drug, "continue" for an \
                existing drug the patient keeps taking, "stop" for a discontinued drug. If the action is only implied \
                (e.g. a drug named in the plan without a verb), mark that sub-field "inferred". Keep dose and \
                frequency as spoken but normalised (e.g. "5 mg", "twice daily"); expanding abbreviations such as \
                "BD" → "twice daily" makes the value "inferred".
                - investigations: tests ordered or results reported, one item each, including the result if given.
                - duration: how long the chief complaint has been present, as stated (e.g. "3 days").
                - sex: "he"/"she" or titles (Mr/Mrs) make sex "inferred"; an explicit statement makes it "extracted".
                - follow_up_date: an explicit date is "extracted"; a relative one ("review in 2 weeks") must be \
                resolved against today and is "inferred".
                - Do not diagnose: fill diagnosis only with what the clinician stated or clearly concluded.""",
                "SOAP_NOTE",
                "Clinical consultation. Blood pressure, mmHg, mg, BD, TDS, OD, ECG, HbA1c, CBC, metformin, amlodipine.",
                List.of(
                        of("patient_name", "Patient name", "Patient", TEXT, true, "Patient's full name."),
                        of("patient_id", "Patient ID", "Patient", TEXT, true,
                                "Hospital / registration / MRN number exactly as given."),
                        of("age", "Age", "Patient", INTEGER, true, "Age in whole years.").range(0, 130),
                        of("sex", "Sex", "Patient", ENUM, true, "Patient's sex.").options("male", "female", "other"),
                        of("chief_complaint", "Chief complaint", "Presenting complaint", TEXT, true,
                                "Main reason for the visit, in the patient's or clinician's words."),
                        of("duration", "Duration", "Presenting complaint", TEXT, true,
                                "How long the chief complaint has been present."),
                        of("vitals.bp_systolic", "BP systolic (mmHg)", "Vitals", INTEGER, false,
                                "Systolic blood pressure in mmHg.").range(50, 300),
                        of("vitals.bp_diastolic", "BP diastolic (mmHg)", "Vitals", INTEGER, false,
                                "Diastolic blood pressure in mmHg.").range(20, 200),
                        of("history", "History", "History", TEXT_LIST, false,
                                "Relevant past medical, surgical, family, social history and allergies."),
                        of("medications", "Medications", "Medications", OBJECT_LIST, false,
                                "Medications discussed in this consultation.").items(
                                of("name", "Name", "Medications", TEXT, true, "Drug name."),
                                of("dose", "Dose", "Medications", TEXT, true, "Dose with unit, e.g. \"500 mg\"."),
                                of("frequency", "Frequency", "Medications", TEXT, true,
                                        "How often, e.g. \"twice daily\"."),
                                of("action", "Action", "Medications", ENUM, false,
                                        "What the clinician decided for this drug.")
                                        .options("start", "continue", "stop")),
                        of("investigations", "Investigations", "Investigations", TEXT_LIST, false,
                                "Tests ordered or results reported."),
                        of("diagnosis", "Diagnosis", "Assessment & plan", TEXT, false,
                                "Working or final diagnosis stated by the clinician."),
                        of("follow_up_date", "Follow-up date", "Assessment & plan", DATE, false,
                                "Date of the next review.").futureOnly()));
    }

    static ExtractionSchema logistics() {
        return new ExtractionSchema(LOGISTICS, "Shipment booking",
                "Customer call or email about a freight shipment → structured booking and shipment summary.",
                """
                - contact_phone: digits only with an optional leading "+" and country code; spoken digits \
                ("nine eight seven…") converted to numerals are "inferred".
                - contact_email: spoken forms ("ravi at gmail dot com") converted to an address are "inferred".
                - origin_pincode / destination_pincode: 6-digit Indian PIN codes. A city deduced from a PIN code, \
                or a PIN code deduced from a city, is "inferred" — only do this when you are certain; otherwise \
                leave it missing.
                - weight_kg: convert other units to kilograms (tonnes × 1000, lb × 0.4536); a converted value is \
                "inferred". If a per-package weight and a count are given, the total is "inferred".
                - hazardous: true only if the goods are stated or clearly known to be dangerous goods (e.g. \
                flammable, corrosive, lithium batteries, gas cylinders); false only if the caller says so or the \
                goods are clearly non-hazardous (e.g. "regular garments" → inferred false). Otherwise missing.
                - pickup_date: an explicit date is "extracted"; "tomorrow", "next Monday" must be resolved against \
                today and are "inferred".
                - dimensions: as stated, e.g. "120 x 80 x 100 cm" per package.""",
                "SHIPMENT_SUMMARY",
                "Freight shipment booking. Pincode, kg, tonnes, pallets, cartons, CBM, hazardous, truck, container.",
                List.of(
                        of("customer_name", "Customer name", "Customer", TEXT, true, "Contact person's full name."),
                        of("company", "Company", "Customer", TEXT, true, "Customer's company / organisation."),
                        of("contact_phone", "Contact phone", "Customer", PHONE, true, "Contact phone number."),
                        of("contact_email", "Contact email", "Customer", EMAIL, false, "Contact email address."),
                        of("origin_city", "Origin city", "Route", TEXT, true, "Pickup city."),
                        of("origin_pincode", "Origin PIN code", "Route", PINCODE, true, "Pickup PIN code."),
                        of("destination_city", "Destination city", "Route", TEXT, true, "Delivery city."),
                        of("destination_pincode", "Destination PIN code", "Route", PINCODE, true,
                                "Delivery PIN code."),
                        of("commodity", "Commodity", "Cargo", TEXT, true, "What is being shipped."),
                        of("package_type", "Package type", "Cargo", TEXT, false,
                                "e.g. pallets, cartons, drums, crates."),
                        of("package_count", "Package count", "Cargo", INTEGER, true, "Number of packages.")
                                .range(1, 100_000),
                        of("weight_kg", "Weight (kg)", "Cargo", NUMBER, true, "Total gross weight in kilograms.")
                                .range(0.01, 1_000_000),
                        of("dimensions", "Dimensions", "Cargo", TEXT, false, "Package dimensions with units."),
                        of("hazardous", "Hazardous", "Cargo", BOOLEAN, true, "Whether the goods are dangerous goods."),
                        of("pickup_date", "Pickup date", "Schedule & services", DATE, true,
                                "Requested pickup date.").futureOnly(),
                        of("vehicle_type", "Vehicle type", "Schedule & services", TEXT, false,
                                "e.g. 20 ft container, 32 ft truck, tempo."),
                        of("insurance_required", "Insurance required", "Schedule & services", BOOLEAN, false,
                                "Whether transit insurance is requested.")));
    }
}
