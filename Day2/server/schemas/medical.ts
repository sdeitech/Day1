import type { UseCaseDef } from "./types.js";

/** Use case 1: a doctor's consultation, dictated or typed, becomes a structured clinical note. */
export const medical: UseCaseDef = {
  id: "medical",
  title: "Medical consultation",
  subtitle: "Patient details, complaint, vitals, medications and plan",
  icon: "stethoscope",
  noun: "patient",
  titleField: "patient_name",
  subtitleFields: ["patient_id", "diagnosis", "chief_complaint"],
  sections: [
    {
      title: "Patient",
      icon: "user",
      fields: [
        { key: "patient_name", label: "Patient name", type: "string", required: true, hint: "Full name as stated.", question: "What is the patient's full name?" },
        { key: "patient_id", label: "Patient ID", type: "string", required: true, hint: "Hospital / UHID / MRN / registration number exactly as stated, without spaces added.", question: "What is the patient ID (UHID / MRN)?" },
        { key: "age", label: "Age", type: "integer", unit: "years", required: true, hint: "Age in whole years. For babies under 1 year use 0 and mention the months in notes.", question: "How old is the patient?" },
        { key: "sex", label: "Sex", type: "enum", options: ["male", "female", "other"], required: true, hint: "male, female or other. Infer from clear words like he/she, Mr/Mrs, boy/girl.", question: "What is the patient's sex?" },
      ],
    },
    {
      title: "Presenting complaint",
      icon: "clipboard",
      fields: [
        { key: "chief_complaint", label: "Chief complaint", type: "string", required: true, span: 2, hint: "Main reason for the visit as a short clinical phrase in English, e.g. 'Fever with dry cough'.", question: "What is the chief complaint (main reason for the visit)?" },
        { key: "duration", label: "Duration", type: "string", required: true, hint: "How long the complaint has lasted, e.g. '3 days', '2 weeks'.", question: "Since when does the patient have this complaint (duration)?" },
        {
          key: "vitals",
          label: "Blood pressure",
          type: "group",
          hint: "Blood pressure reading.",
          fields: [
            { key: "bp_systolic", label: "Systolic", type: "integer", unit: "mmHg", hint: "Upper BP number. '130 by 85' or '130/85' → 130." },
            { key: "bp_diastolic", label: "Diastolic", type: "integer", unit: "mmHg", hint: "Lower BP number. '130 by 85' or '130/85' → 85." },
          ],
        },
      ],
    },
    {
      title: "History",
      icon: "history",
      fields: [
        { key: "history", label: "History", type: "list", span: 2, hint: "Past medical/surgical history, chronic conditions, allergies (prefix 'Allergy: '), family and social history (smoking, alcohol). One short item each.", placeholder: "Add history item" },
      ],
    },
    {
      title: "Medications",
      icon: "pill",
      fields: [
        {
          key: "medications",
          label: "Medications",
          type: "table",
          span: 2,
          hint: "Every drug mentioned (prescribed, ongoing or stopped).",
          fields: [
            { key: "name", label: "Medicine", type: "string", required: true, hint: "Drug name as spoken, correctly spelled (brand or generic), e.g. 'Paracetamol'.", question: "Which medicine is it?" },
            { key: "dose", label: "Dose", type: "string", required: true, hint: "Strength with unit, e.g. '500 mg', '10 ml', '1 puff'.", question: "What is the dose?" },
            { key: "frequency", label: "Frequency", type: "string", required: true, hint: "Normalize: 'once daily (OD)', 'twice daily (BD)', 'three times daily (TDS)', 'four times daily (QID)', 'at night (HS)', 'when needed (SOS)'. Add timing like 'after food' if stated.", question: "How often should it be taken (frequency)?" },
            { key: "action", label: "Action", type: "enum", options: ["start", "continue", "stop"], hint: "start = newly prescribed now; continue = patient already takes it and keeps taking it; stop = told to stop/discontinue. If a new prescription, use start." },
          ],
        },
      ],
    },
    {
      title: "Assessment & plan",
      icon: "flask",
      fields: [
        { key: "investigations", label: "Investigations", type: "list", span: 2, hint: "Tests ordered or advised, standard names: 'CBC', 'HbA1c', 'Chest X-ray', 'Lipid profile'.", placeholder: "Add test" },
        { key: "diagnosis", label: "Diagnosis", type: "string", span: 2, hint: "Diagnosis or provisional diagnosis exactly as the doctor states it. Never make up a diagnosis yourself." },
        { key: "follow_up_date", label: "Follow-up date", type: "date", hint: "Next visit as YYYY-MM-DD. Resolve relative phrases from today: 'after 1 week' = today + 7 days, 'next Monday', etc." },
      ],
    },
  ],
  guidance: [
    "This is clinical documentation for a doctor to review. Record only what is said; never add a diagnosis, dose or test that was not mentioned.",
    "Spoken numbers: 'one forty over ninety' = 140/90. Hindi/Hinglish is fine; write values in English (e.g. 'bukhar' = fever, 'khansi' = cough, 'din' = days).",
    "Vitals other than blood pressure (temperature, pulse, SpO2, weight) have no field: put them in notes.",
  ].join("\n"),
  samples: [
    {
      label: "Fever & cough",
      text: "Patient Rahul Sharma, 42 year old male, UHID MRN-20431. Came with fever and dry cough since 4 days. BP 130 by 85. Known diabetic for 6 years on metformin 500 mg twice daily, continue that. Allergic to sulfa drugs. Start paracetamol 650 mg three times a day after food and azithromycin 500 mg once daily for 3 days. Get CBC and chest X-ray done. Provisional diagnosis acute bronchitis. Review after one week.",
    },
    {
      label: "Hypertension review",
      text: "Mrs Anita Verma, 58, female, patient ID 7781. Complains of headache on and off for two weeks. BP today one sixty over hundred. Hypertensive since 2019. Stop amlodipine 5 mg, start telmisartan 40 mg once daily in the morning. Advised lipid profile and kidney function test. Diagnosis uncontrolled hypertension. Follow up on 2026-12-28.",
    },
    {
      label: "Incomplete note",
      text: "Seen a young girl with stomach pain and vomiting since yesterday. Give ondansetron 4 mg when needed.",
    },
  ],
  keywords: [
    "patient", "uhid", "mrn", "complaint", "complains", "fever", "cough", "pain", "bp", "blood pressure", "mmhg", "diagnosis", "diagnosed",
    "mg", "tablet", "tab", "syrup", "dose", "prescribe", "medicine", "medication", "investigation", "cbc", "x-ray", "follow up", "review after",
    "history", "diabetic", "hypertensive", "allergy", "allergic", "symptom", "vomiting", "headache", "doctor", "clinic", "opd", "bukhar",
  ],
};
