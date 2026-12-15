using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Clinical;

public sealed class Patient : ConcurrencyEntity
{
    private Patient()
    {
    }

    public Patient(string externalPatientId, string fullName, int age, Sex sex)
    {
        ExternalPatientId = Guard.NotBlank(externalPatientId, nameof(externalPatientId));
        FullName = Guard.NotBlank(fullName, nameof(fullName));
        if (age is < 0 or > 150)
        {
            throw new ArgumentOutOfRangeException(nameof(age), "Age must be between 0 and 150.");
        }

        Age = age;
        Sex = sex;
    }

    public string ExternalPatientId { get; private set; } = string.Empty;
    public string FullName { get; private set; } = string.Empty;
    public int Age { get; private set; }
    public Sex Sex { get; private set; }
    public ICollection<ClinicalRecord> Records { get; private set; } = new List<ClinicalRecord>();

    public void Update(string fullName, int age, Sex sex)
    {
        FullName = Guard.NotBlank(fullName, nameof(fullName));
        if (age is < 0 or > 150)
        {
            throw new ArgumentOutOfRangeException(nameof(age), "Age must be between 0 and 150.");
        }

        Age = age;
        Sex = sex;
    }
}
