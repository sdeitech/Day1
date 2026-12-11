namespace Agent.Shared.Common;

public static class PlatformConstants
{
    public const string DemoWarning = "DEMO MODE – synthetic data only. No real appointment or order is created.";
    public const string CorrelationIdHeader = "X-Correlation-ID";
    public const string IdempotencyKeyHeader = "Idempotency-Key";
    public const string TenantClaim = "tenant_id";
    public const string DefaultTenantId = "demo";
    public const string ActivitySourceName = "Agent.Platform";
}

public static class Roles
{
    public const string Customer = "Customer";
    public const string Admin = "Admin";
    public const string Staff = "Staff";
    public static readonly string[] All = [Customer, Admin, Staff];
}

public static class UiBlockTypes
{
    public const string Clinics = "clinics";
    public const string Providers = "providers";
    public const string Slots = "slots";
    public const string Appointment = "appointment";
    public const string Products = "products";
    public const string Cart = "cart";
    public const string Confirmation = "confirmation";
    public const string Transaction = "transaction";
    public const string Payment = "payment";
    public const string Handover = "handover";
    public const string Emergency = "emergency";
}
