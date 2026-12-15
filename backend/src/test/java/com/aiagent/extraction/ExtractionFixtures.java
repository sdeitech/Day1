package com.aiagent.extraction;

/** Shared transcript + model reply used by the unit and integration tests. */
public final class ExtractionFixtures {
    private ExtractionFixtures() {
    }

    public static final String CONSULT = """
            Patient Ravi Kumar, ID MRN-4471, 45 year old male, came with chest pain for 3 days. BP 150/95.
            Known diabetic for 10 years. Continue metformin 500 mg BD. Start amlodipine 5 mg once daily.
            Stop ibuprofen. Order ECG and lipid profile. Review in two weeks.""";

    /** What a model might return: mostly right, one fabricated quote, one partial medication, a duplicate. */
    public static final String CONSULT_REPLY = """
            {"fields": {
              "patient_name": {"value": "Ravi Kumar", "status": "extracted", "evidence": "Patient Ravi Kumar"},
              "patient_id": {"value": "MRN-4471", "status": "extracted", "evidence": "ID MRN-4471"},
              "age": {"value": 45, "status": "extracted", "evidence": "45 year old"},
              "sex": {"value": "male", "status": "extracted", "evidence": "45 year old male"},
              "chief_complaint": {"value": "chest pain", "status": "extracted", "evidence": "chest pain for 3 days"},
              "duration": {"value": "3 days", "status": "extracted", "evidence": "for 3 days"},
              "vitals.bp_systolic": {"value": 150, "status": "extracted", "evidence": "BP 150/95"},
              "vitals.bp_diastolic": {"value": 95, "status": "extracted", "evidence": "diastolic pressure was 95"},
              "history": {"items": [
                {"value": "type 2 diabetes for 10 years", "status": "inferred", "evidence": "Known diabetic for 10 years",
                 "note": "type not stated"}]},
              "medications": {"items": [
                {"fields": {
                  "name": {"value": "metformin", "status": "extracted", "evidence": "metformin 500 mg BD"},
                  "dose": {"value": "500 mg", "status": "extracted", "evidence": "metformin 500 mg BD"},
                  "frequency": {"value": "twice daily", "status": "inferred", "evidence": "500 mg BD", "note": "BD"},
                  "action": {"value": "continue", "status": "extracted", "evidence": "Continue metformin"}}},
                {"fields": {
                  "name": {"value": "amlodipine", "status": "extracted", "evidence": "Start amlodipine"},
                  "dose": {"value": "5 mg", "status": "extracted", "evidence": "amlodipine 5 mg once daily"},
                  "frequency": {"value": "once daily", "status": "extracted", "evidence": "5 mg once daily"},
                  "action": {"value": "start", "status": "extracted", "evidence": "Start amlodipine"}}},
                {"fields": {
                  "name": {"value": "ibuprofen", "status": "extracted", "evidence": "Stop ibuprofen"},
                  "dose": {"value": null, "status": "missing"},
                  "frequency": {"value": null, "status": "missing"},
                  "action": {"value": "stop", "status": "extracted", "evidence": "Stop ibuprofen"}}}]},
              "investigations": {"items": [
                {"value": "ECG", "status": "extracted", "evidence": "Order ECG"},
                {"value": "lipid profile", "status": "extracted", "evidence": "lipid profile"},
                {"value": "ecg", "status": "extracted", "evidence": "ECG"}]},
              "diagnosis": {"value": null, "status": "missing"},
              "follow_up_date": {"value": "2026-12-28", "status": "inferred", "evidence": "Review in two weeks",
                                 "note": "today + 14 days"}
            }}""";
}
