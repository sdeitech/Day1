using FluentValidation;
using Platform.Application.DTOs;
using Platform.Domain.Common;

namespace Platform.Application.Validators;

public sealed class TextExtractionRequestValidator : AbstractValidator<TextExtractionRequest>
{
    public TextExtractionRequestValidator()
    {
        RuleFor(x => x.Text)
            .NotEmpty().WithMessage("Enter or transcribe clinical/booking text first.")
            .MaximumLength(20000);
    }
}

public sealed class ClinicalDataValidator : AbstractValidator<ClinicalExtractionData>
{
    private static readonly string[] Actions = { "start", "continue", "stop" };

    public ClinicalDataValidator()
    {
        RuleFor(x => x.PatientName).MaximumLength(200);
        RuleFor(x => x.PatientId).MaximumLength(100);
        RuleFor(x => x.Age).InclusiveBetween(0, 150).When(x => x.Age.HasValue);
        RuleFor(x => x.Sex)
            .Must(v => string.IsNullOrWhiteSpace(v) ||
                       new[] { "male", "female", "other" }.Contains(v.Trim().ToLowerInvariant()))
            .WithMessage("Sex must be Male, Female or Other.");
        RuleFor(x => x.ChiefComplaint).MaximumLength(1000);
        RuleFor(x => x.Duration).MaximumLength(100);
        RuleFor(x => x.Diagnosis).MaximumLength(1000);
        RuleForEach(x => x.History).MaximumLength(500);
        RuleForEach(x => x.Investigations).MaximumLength(300);

        When(x => x.Vitals is not null, () =>
        {
            RuleFor(x => x.Vitals!.BpSystolic).InclusiveBetween(40, 300).When(x => x.Vitals!.BpSystolic.HasValue);
            RuleFor(x => x.Vitals!.BpDiastolic).InclusiveBetween(20, 200).When(x => x.Vitals!.BpDiastolic.HasValue);
            RuleFor(x => x.Vitals)
                .Must(v => !v!.BpSystolic.HasValue || !v.BpDiastolic.HasValue || v.BpSystolic > v.BpDiastolic)
                .WithMessage("Systolic pressure must be greater than diastolic pressure.");
        });

        RuleForEach(x => x.Medications).ChildRules(med =>
        {
            med.RuleFor(m => m.Name).MaximumLength(200);
            med.RuleFor(m => m.Dose).MaximumLength(100);
            med.RuleFor(m => m.Frequency).MaximumLength(100);
            med.RuleFor(m => m.Action)
                .Must(a => string.IsNullOrWhiteSpace(a) || Actions.Contains(a.Trim().ToLowerInvariant()))
                .WithMessage("Medication action must be start, continue or stop.");
        });
    }
}

public sealed class CreateClinicalRecordRequestValidator : AbstractValidator<CreateClinicalRecordRequest>
{
    public CreateClinicalRecordRequestValidator()
    {
        RuleFor(x => x.RawInput).MaximumLength(20000);
        RuleFor(x => x.Data).NotNull().SetValidator(new ClinicalDataValidator());
        RuleFor(x => x.ClientRequestId).MaximumLength(100);
    }
}

public sealed class UpdateClinicalRecordRequestValidator : AbstractValidator<UpdateClinicalRecordRequest>
{
    public UpdateClinicalRecordRequestValidator()
    {
        RuleFor(x => x.RowVersion).NotEmpty();
        RuleFor(x => x.RawInput).MaximumLength(20000);
        RuleFor(x => x.Data).NotNull().SetValidator(new ClinicalDataValidator());
        RuleFor(x => x.ChangeReason).MaximumLength(500);
    }
}

public sealed class LogisticsDataValidator : AbstractValidator<LogisticsExtractionData>
{
    public LogisticsDataValidator()
    {
        RuleFor(x => x.CustomerName).MaximumLength(200);
        RuleFor(x => x.Company).MaximumLength(200);
        RuleFor(x => x.ContactPhone)
            .Matches(@"^\+?\d{7,15}$").When(x => !string.IsNullOrWhiteSpace(x.ContactPhone))
            .WithMessage("Phone must contain 7-15 digits, optionally prefixed with +.");
        RuleFor(x => x.ContactEmail)
            .EmailAddress().When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        RuleFor(x => x.OriginPincode).Matches(@"^\d{6}$")
            .When(x => !string.IsNullOrWhiteSpace(x.OriginPincode)).WithMessage("PIN code must be 6 digits.");
        RuleFor(x => x.DestinationPincode).Matches(@"^\d{6}$")
            .When(x => !string.IsNullOrWhiteSpace(x.DestinationPincode)).WithMessage("PIN code must be 6 digits.");
        RuleFor(x => x.OriginCity).MaximumLength(150);
        RuleFor(x => x.DestinationCity).MaximumLength(150);
        RuleFor(x => x.Commodity).MaximumLength(1000);
        RuleFor(x => x.PackageType).MaximumLength(100);
        RuleFor(x => x.VehicleType).MaximumLength(100);
        RuleFor(x => x.PackageCount).GreaterThan(0).When(x => x.PackageCount.HasValue);
        RuleFor(x => x.WeightKg).GreaterThan(0).When(x => x.WeightKg.HasValue);
        RuleFor(x => x.PickupDate)
            .Must(d => !d.HasValue || d.Value >= DateOnly.FromDateTime(DateTime.UtcNow))
            .WithMessage("Pickup date cannot be in the past.");
        When(x => x.Dimensions is not null, () =>
        {
            RuleFor(x => x.Dimensions!.Length).GreaterThan(0).When(x => x.Dimensions!.Length.HasValue);
            RuleFor(x => x.Dimensions!.Width).GreaterThan(0).When(x => x.Dimensions!.Width.HasValue);
            RuleFor(x => x.Dimensions!.Height).GreaterThan(0).When(x => x.Dimensions!.Height.HasValue);
            RuleFor(x => x.Dimensions!.Unit)
                .Must(u => string.IsNullOrWhiteSpace(u) || u is "cm" or "in")
                .WithMessage("Dimension unit must be cm or in.");
        });
    }
}

public sealed class CreateLogisticsBookingRequestValidator : AbstractValidator<CreateLogisticsBookingRequest>
{
    public CreateLogisticsBookingRequestValidator()
    {
        RuleFor(x => x.RawInput).MaximumLength(20000);
        RuleFor(x => x.Data).NotNull().SetValidator(new LogisticsDataValidator());
        RuleFor(x => x.ClientRequestId).MaximumLength(100);
    }
}

public sealed class UpdateLogisticsBookingRequestValidator : AbstractValidator<UpdateLogisticsBookingRequest>
{
    public UpdateLogisticsBookingRequestValidator()
    {
        RuleFor(x => x.RowVersion).NotEmpty();
        RuleFor(x => x.RawInput).MaximumLength(20000);
        RuleFor(x => x.Data).NotNull().SetValidator(new LogisticsDataValidator());
        RuleFor(x => x.ChangeReason).MaximumLength(500);
    }
}

public sealed class LoginRequestValidator : AbstractValidator<LoginRequest>
{
    public LoginRequestValidator()
    {
        RuleFor(x => x.Email).NotEmpty().EmailAddress().MaximumLength(300);
        RuleFor(x => x.Password).NotEmpty().MinimumLength(8).MaximumLength(200);
    }
}

public sealed class RefreshRequestValidator : AbstractValidator<RefreshRequest>
{
    public RefreshRequestValidator() => RuleFor(x => x.RefreshToken).NotEmpty();
}

public sealed class RejectRequestValidator : AbstractValidator<RejectRequest>
{
    public RejectRequestValidator()
    {
        RuleFor(x => x.Reason).NotEmpty().MaximumLength(1000);
        RuleFor(x => x.RowVersion).NotEmpty();
    }
}

public sealed class CancelBookingRequestValidator : AbstractValidator<CancelBookingRequest>
{
    public CancelBookingRequestValidator()
    {
        RuleFor(x => x.Reason).NotEmpty().MaximumLength(1000);
        RuleFor(x => x.RowVersion).NotEmpty();
    }
}

public sealed class AgentExecutionRequestValidator : AbstractValidator<AgentExecutionRequest>
{
    public AgentExecutionRequestValidator()
    {
        RuleFor(x => x.Text).NotEmpty().MaximumLength(20000);
        RuleFor(x => x.Workflow)
            .Must(w => string.IsNullOrWhiteSpace(w) ||
                       w.Equals("clinical", StringComparison.OrdinalIgnoreCase) ||
                       w.Equals("logistics", StringComparison.OrdinalIgnoreCase))
            .WithMessage("Workflow must be clinical, logistics, or omitted for automatic detection.");
    }
}
