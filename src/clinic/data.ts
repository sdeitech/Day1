// Sample clinic directory. Replace with a real practice-management or FHIR
// source by re-implementing the lookups in store.ts.

export const SPECIALTIES = [
  'general_practice',
  'physiotherapy',
  'psychology',
  'dermatology',
  'cardiology',
  'paediatrics',
  'dietetics',
  'podiatry',
] as const;

export type Specialty = (typeof SPECIALTIES)[number];

export interface Clinician {
  id: string;
  name: string;
  specialty: Specialty;
  clinic: string;
  suburb: string;
  telehealth: boolean;
  /** 0 = Sunday … 6 = Saturday */
  workingDays: number[];
  startHour: number;
  endHour: number;
  slotMinutes: number;
  languages: string[];
}

export interface Patient {
  id: string;
  firstName: string;
  lastName: string;
}

/** The signed-in patient. Identity is fixed by the server, never by the model. */
export const DEMO_PATIENT: Patient = {
  id: 'pat_001',
  firstName: 'Alex',
  lastName: 'Morgan',
};

export const CLINICIANS: Clinician[] = [
  {
    id: 'cl_gp_patel',
    name: 'Dr Priya Patel',
    specialty: 'general_practice',
    clinic: 'Harbour Street Medical',
    suburb: 'Sydney CBD',
    telehealth: true,
    workingDays: [1, 2, 3, 4, 5],
    startHour: 8,
    endHour: 17,
    slotMinutes: 15,
    languages: ['English', 'Hindi', 'Gujarati'],
  },
  {
    id: 'cl_gp_nguyen',
    name: 'Dr Daniel Nguyen',
    specialty: 'general_practice',
    clinic: 'Parkside Family Practice',
    suburb: 'Parramatta',
    telehealth: true,
    workingDays: [1, 2, 4, 5, 6],
    startHour: 9,
    endHour: 18,
    slotMinutes: 15,
    languages: ['English', 'Vietnamese'],
  },
  {
    id: 'cl_gp_okafor',
    name: 'Dr Ngozi Okafor',
    specialty: 'general_practice',
    clinic: 'Harbour Street Medical',
    suburb: 'Sydney CBD',
    telehealth: false,
    workingDays: [2, 3, 4, 6],
    startHour: 8,
    endHour: 16,
    slotMinutes: 20,
    languages: ['English'],
  },
  {
    id: 'cl_physio_walker',
    name: 'Sam Walker',
    specialty: 'physiotherapy',
    clinic: 'Move Well Physio',
    suburb: 'Newtown',
    telehealth: false,
    workingDays: [1, 2, 3, 4, 5],
    startHour: 7,
    endHour: 18,
    slotMinutes: 30,
    languages: ['English'],
  },
  {
    id: 'cl_physio_rossi',
    name: 'Giulia Rossi',
    specialty: 'physiotherapy',
    clinic: 'Parkside Allied Health',
    suburb: 'Parramatta',
    telehealth: true,
    workingDays: [1, 3, 5, 6],
    startHour: 9,
    endHour: 17,
    slotMinutes: 30,
    languages: ['English', 'Italian'],
  },
  {
    id: 'cl_psych_chen',
    name: 'Dr Mei Chen',
    specialty: 'psychology',
    clinic: 'Clear Mind Psychology',
    suburb: 'Chatswood',
    telehealth: true,
    workingDays: [1, 2, 3, 4],
    startHour: 9,
    endHour: 17,
    slotMinutes: 50,
    languages: ['English', 'Mandarin'],
  },
  {
    id: 'cl_derm_haddad',
    name: 'Dr Layla Haddad',
    specialty: 'dermatology',
    clinic: 'Northside Skin Clinic',
    suburb: 'Chatswood',
    telehealth: true,
    workingDays: [2, 4],
    startHour: 9,
    endHour: 16,
    slotMinutes: 20,
    languages: ['English', 'Arabic'],
  },
  {
    id: 'cl_cardio_fraser',
    name: 'Dr Ian Fraser',
    specialty: 'cardiology',
    clinic: 'Sydney Heart Centre',
    suburb: 'Sydney CBD',
    telehealth: false,
    workingDays: [1, 3, 5],
    startHour: 9,
    endHour: 16,
    slotMinutes: 30,
    languages: ['English'],
  },
  {
    id: 'cl_paed_silva',
    name: 'Dr Ana Silva',
    specialty: 'paediatrics',
    clinic: 'Parkside Family Practice',
    suburb: 'Parramatta',
    telehealth: true,
    workingDays: [1, 2, 3, 4, 5],
    startHour: 9,
    endHour: 15,
    slotMinutes: 20,
    languages: ['English', 'Portuguese', 'Spanish'],
  },
  {
    id: 'cl_diet_kaur',
    name: 'Harpreet Kaur',
    specialty: 'dietetics',
    clinic: 'Parkside Allied Health',
    suburb: 'Parramatta',
    telehealth: true,
    workingDays: [2, 3, 4],
    startHour: 10,
    endHour: 17,
    slotMinutes: 30,
    languages: ['English', 'Punjabi'],
  },
  {
    id: 'cl_pod_murphy',
    name: 'Liam Murphy',
    specialty: 'podiatry',
    clinic: 'Move Well Physio',
    suburb: 'Newtown',
    telehealth: false,
    workingDays: [1, 4, 5],
    startHour: 8,
    endHour: 16,
    slotMinutes: 30,
    languages: ['English'],
  },
];
