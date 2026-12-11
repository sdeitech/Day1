namespace HospitalBilling;

public enum Gender { Male, Female, Other }

public enum DosageForm { Tablet, Syrup, Strip }

public sealed record PatientInfo(string Name, int Age, Gender Gender);

public sealed record MedicineRequest(string Name, int Quantity, DosageForm Form);

public sealed record PricedMedicine(string Name, decimal UnitMrp, bool IsOverride, bool IsKnown);
