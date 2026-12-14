// Mock speech-recognition output for doctor-patient consultations.
// All names and IDs are fictional. Each sample exercises a different part of the
// pipeline (clean case, multiple medication actions, conflicts, missing speaker
// labels, missing data).

export const SAMPLE_TRANSCRIPTS = [
  {
    id: "viral-fever",
    title: "Fever and headache (clean case)",
    consultation_date: "2026-12-14",
    description: "Straightforward consultation. Every required field is present.",
    text: `Doctor: Good morning. Please tell me your full name and patient ID.
Patient: Good morning doctor. My name is Rahul Sharma, patient ID P1001.
Doctor: How old are you, Mr. Sharma?
Patient: I am 45 years old.
Doctor: What brings you in today?
Patient: I have had fever and headache for the last 3 days.
Doctor: Any cough, body ache or vomiting?
Patient: Some body ache, no vomiting.
Doctor: Do you have diabetes or blood pressure problems?
Patient: No, I don't have diabetes. Never had blood pressure issues either.
Doctor: Your blood pressure today is 120 over 80, which is normal.
Doctor: This looks like a suspected viral fever.
Doctor: Start paracetamol 500 mg twice daily after food.
Doctor: I also want a complete blood count done.
Doctor: Drink plenty of fluids and come back for follow-up on 17th December.
Patient: Okay doctor, thank you.`,
  },
  {
    id: "hypertension-review",
    title: "Hypertension review (start / continue / stop)",
    consultation_date: "2026-12-14",
    description: "Tests that each medication's start / continue / stop action is kept as the doctor said it.",
    text: `Doctor: Hello, can you confirm your name and ID for the record?
Patient: Sunita Verma, my patient ID is P2045.
Doctor: And your age?
Patient: I'm 58.
Doctor: What's troubling you, Mrs. Verma?
Patient: I've been getting dizziness and morning headaches for about 2 weeks.
Doctor: You are diabetic, right?
Patient: Yes, type 2 diabetes for 10 years. I take metformin 500 mg twice daily.
Doctor: Any history of heart problems?
Patient: My father had a heart attack, but I haven't had any heart problems.
Doctor: Your BP today is 152 over 96. That's high.
Doctor: The diagnosis is uncontrolled hypertension.
Doctor: Continue metformin 500 mg twice daily.
Doctor: Continue amlodipine 5 mg once daily.
Doctor: Stop atenolol, it is not controlling your pressure.
Doctor: Start telmisartan 40 mg once daily in the morning.
Doctor: Please get a lipid profile, a serum creatinine and an ECG done.
Doctor: Follow up after 2 weeks with the reports.
Patient: Alright, I'll do that.`,
  },
  {
    id: "conflicting-info",
    title: "Back pain with conflicting details",
    consultation_date: "2026-12-14",
    description: "The patient gives two different ages, the BP is said twice, a self-medicated painkiller comes up and there is no patient ID. All of these should be flagged.",
    text: `Doctor: Hi, what's your name?
Patient: Arjun Mehta.
Doctor: How old are you?
Patient: 52.
Doctor: What's the problem?
Patient: Lower back pain since 5 days, it gets worse when I bend.
Doctor: Did you take anything for it?
Patient: I've been taking ibuprofen 400 mg three times a day on my own.
Doctor: Any past injuries?
Patient: I had a slipped disc 6 years ago.
Doctor: Let me check your blood pressure. It is 130 over 85.
Doctor: Sorry, let me recheck. It's 138 over 88.
Doctor: How old did you say you were?
Patient: Oh, I'm 56 actually, I turned 56 last month.
Doctor: Stop the ibuprofen, it can upset your stomach.
Doctor: Start diclofenac gel, apply locally three times a day.
Doctor: I think this is likely a muscular strain, but we should rule out a disc problem.
Doctor: Get an X-ray of the lumbar spine.
Doctor: See me again next week.
Patient: Okay.`,
  },
  {
    id: "unlabeled-asthma",
    title: "Breathlessness (no speaker labels)",
    consultation_date: "2026-12-14",
    description: "Raw speech-recognition output with no speaker labels. The Transcript Input Agent has to work out who said each line.",
    text: `good afternoon what seems to be the problem
hello doctor I'm Priya Nair patient id P3310 I'm 29 years old female
I've been having breathlessness and wheezing at night for one week
do you have any history of asthma or allergies
yes I had asthma as a child and I'm allergic to dust
are you using any inhaler right now
I have a salbutamol inhaler but I stopped using it last year
okay your blood pressure is 110 over 70
this is an acute exacerbation of bronchial asthma
start budesonide formoterol inhaler 200 6 two puffs twice daily
continue salbutamol inhaler two puffs as needed when breathless
let's do a chest x-ray and spirometry
review on 21st December`,
  },
  {
    id: "sparse-cough",
    title: "Cough (missing information)",
    consultation_date: "2026-12-14",
    description: "Short visit with no vitals, no ID, no follow-up date and no medication. Missing fields should come back as null or empty, not made up.",
    text: `Doctor: Come in. Name please?
Patient: Kavita Rao.
Doctor: What's the issue?
Patient: Dry cough, it started about 10 days ago.
Doctor: Any fever?
Patient: No fever.
Doctor: Do you smoke?
Patient: No, never.
Doctor: Let's get a chest X-ray first and then decide on treatment.
Patient: Okay doctor.`,
  },
];
