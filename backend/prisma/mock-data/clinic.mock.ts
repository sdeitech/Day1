/**
 * MOCK DATA, for local development and tests only.
 * These are fictional doctors. Every record is stored with isDemo = true.
 */
export const MOCK_SPECIALIZATIONS = [
  { name: "General Practice", description: "Check-ups, common illnesses and referrals" },
  { name: "Cardiology", description: "Heart and blood vessel health" },
  { name: "Dermatology", description: "Skin, hair and nail conditions" },
  { name: "Pediatrics", description: "Medical care for infants, children and teens" },
  { name: "Orthopedics", description: "Bones, joints and sports injuries" },
] as const;

type Block = { days: number[]; start: string; end: string; slotMinutes?: number };

export const MOCK_DOCTORS: Array<{
  fullName: string;
  specialization: (typeof MOCK_SPECIALIZATIONS)[number]["name"];
  bio: string;
  consultationFeeCents: number;
  schedule: Block[];
}> = [
  {
    fullName: "Dr. Amelia Hart",
    specialization: "General Practice",
    bio: "Family physician with 12 years of experience in preventive care.",
    consultationFeeCents: 6000,
    schedule: [
      { days: [1, 2, 3, 4, 5], start: "09:00", end: "12:00" },
      { days: [1, 2, 3, 4, 5], start: "13:00", end: "17:00" },
      { days: [6], start: "09:00", end: "12:00" },
    ],
  },
  {
    fullName: "Dr. Rohan Mehta",
    specialization: "Cardiology",
    bio: "Consultant cardiologist focusing on hypertension and preventive cardiology.",
    consultationFeeCents: 12000,
    schedule: [
      { days: [1, 3, 5], start: "10:00", end: "13:00", slotMinutes: 30 },
      { days: [2, 4], start: "14:00", end: "18:00", slotMinutes: 30 },
    ],
  },
  {
    fullName: "Dr. Sofia Lindqvist",
    specialization: "Dermatology",
    bio: "Dermatologist treating acne, eczema and skin cancer screening.",
    consultationFeeCents: 9500,
    schedule: [{ days: [1, 2, 3, 4], start: "09:30", end: "15:30", slotMinutes: 30 }],
  },
  {
    fullName: "Dr. Kwame Boateng",
    specialization: "Pediatrics",
    bio: "Pediatrician caring for newborns through teenagers.",
    consultationFeeCents: 7000,
    schedule: [
      { days: [1, 2, 3, 4, 5], start: "08:30", end: "12:30", slotMinutes: 20 },
      { days: [6], start: "10:00", end: "13:00", slotMinutes: 20 },
    ],
  },
  {
    fullName: "Dr. Elena Garcia",
    specialization: "Orthopedics",
    bio: "Orthopedic surgeon specialising in sports injuries and joint pain.",
    consultationFeeCents: 11000,
    schedule: [{ days: [2, 3, 4, 5], start: "11:00", end: "17:00", slotMinutes: 45 }],
  },
];
