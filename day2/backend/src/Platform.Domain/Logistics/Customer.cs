using Platform.Shared.Primitives;

namespace Platform.Domain.Logistics;

public sealed class Customer : ConcurrencyEntity
{
    private Customer()
    {
    }

    public Customer(string name, string? company, string? phone, string? email)
    {
        Name = Guard.NotBlank(name, nameof(name));
        Company = company?.Trim();
        Phone = phone?.Trim();
        Email = email?.Trim();
    }

    public string Name { get; private set; } = string.Empty;
    public string? Company { get; private set; }
    public string? Phone { get; private set; }
    public string? Email { get; private set; }
    public ICollection<LogisticsBooking> Bookings { get; private set; } = new List<LogisticsBooking>();

    public void Update(string name, string? company, string? phone, string? email)
    {
        Name = Guard.NotBlank(name, nameof(name));
        Company = company?.Trim();
        Phone = phone?.Trim();
        Email = email?.Trim();
    }
}

/// <summary>Owned value object. Unit is normalised to cm or in by the extraction pipeline.</summary>
public sealed class Dimensions
{
    private Dimensions()
    {
    }

    public Dimensions(decimal length, decimal width, decimal height, string unit)
    {
        if (length <= 0 || width <= 0 || height <= 0)
        {
            throw new BusinessRuleException("invalid_dimensions", "All dimensions must be greater than zero.");
        }

        if (unit is not ("cm" or "in"))
        {
            throw new BusinessRuleException("invalid_dimensions", "Dimension unit must be 'cm' or 'in'.");
        }

        Length = length;
        Width = width;
        Height = height;
        Unit = unit;
    }

    public decimal Length { get; private set; }
    public decimal Width { get; private set; }
    public decimal Height { get; private set; }
    public string Unit { get; private set; } = "cm";

    public override string ToString() => $"{Length} x {Width} x {Height} {Unit}";
}
