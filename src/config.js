export const config = {
  model: process.env.MODEL_ID || "claude-opus-5",
  maxTokens: 4096,

  businessName: process.env.BUSINESS_NAME || "Bright Smile Dental Clinic",
  timezone: process.env.BUSINESS_TIMEZONE || "Asia/Kolkata",

  openDays: [1, 2, 3, 4, 5, 6],

  openHour: 9,
  closeHour: 18,

  slotMinutes: 30,

  maxDaysAhead: 60,

  services: [
    { id: "consult", name: "General consultation", minutes: 30 },
    { id: "cleaning", name: "Teeth cleaning", minutes: 60 },
    { id: "filling", name: "Cavity filling", minutes: 60 },
    { id: "rootcanal", name: "Root canal", minutes: 90 },
    { id: "whitening", name: "Teeth whitening", minutes: 60 },
  ],

  staff: [
    { id: "dr_rao", name: "Dr. Anita Rao", services: ["consult", "cleaning", "filling", "rootcanal"] },
    { id: "dr_khan", name: "Dr. Imran Khan", services: ["consult", "filling", "whitening"] },
  ],
};

export const serviceById = (id) => config.services.find((s) => s.id === id);
export const staffById = (id) => config.staff.find((s) => s.id === id);
