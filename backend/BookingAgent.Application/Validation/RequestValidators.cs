using BookingAgent.Application.Contracts;
using FluentValidation;

namespace BookingAgent.Application.Validation;

public class AppointmentRequestValidator : AbstractValidator<AppointmentRequest>
{
    public AppointmentRequestValidator()
    {
        RuleFor(x => x.DoctorId).NotEmpty();
        RuleFor(x => x.StartUtc).NotEmpty();
        RuleFor(x => x.PatientName).NotEmpty().MaximumLength(100);
        RuleFor(x => x.ContactPhone).MaximumLength(20);
        RuleFor(x => x.AppointmentType).MaximumLength(40);
    }
}

public class OrderRequestValidator : AbstractValidator<OrderRequest>
{
    public OrderRequestValidator()
    {
        RuleFor(x => x.Items).NotEmpty().Must(i => i.Count <= 30).WithMessage("An order can contain at most 30 different items.");
        RuleForEach(x => x.Items).ChildRules(i =>
        {
            i.RuleFor(l => l.CatalogItemId).NotEmpty();
            i.RuleFor(l => l.Quantity).InclusiveBetween(1, 100);
        });
        RuleFor(x => x.DeliveryAddress).MaximumLength(300);
        RuleFor(x => x.DeliveryPostalCode).MaximumLength(12);
        RuleFor(x => x.SpecialInstructions).MaximumLength(300);
    }
}

public class ReservationRequestValidator : AbstractValidator<ReservationRequest>
{
    public ReservationRequestValidator()
    {
        RuleFor(x => x.RestaurantId).NotEmpty();
        RuleFor(x => x.PartySize).InclusiveBetween(1, 20);
        RuleFor(x => x.SpecialRequests).MaximumLength(300);
    }
}

public class AvailabilitySearchRequestValidator : AbstractValidator<AvailabilitySearchRequest>
{
    public AvailabilitySearchRequestValidator()
    {
        RuleFor(x => x.Domain).Must(d => d is "CLINIC" or "RESTAURANT").WithMessage("Domain must be CLINIC or RESTAURANT.");
        RuleFor(x => x.Date).Matches(@"^\d{4}-\d{2}-\d{2}$").WithMessage("Date must be yyyy-MM-dd.");
        RuleFor(x => x.After).Matches(@"^\d{2}:\d{2}$").When(x => x.After != null);
        RuleFor(x => x.Before).Matches(@"^\d{2}:\d{2}$").When(x => x.Before != null);
        RuleFor(x => x.PartySize).InclusiveBetween(1, 20).When(x => x.PartySize != null);
    }
}

public class RegisterRequestValidator : AbstractValidator<RegisterRequest>
{
    public RegisterRequestValidator()
    {
        RuleFor(x => x.Email).NotEmpty().EmailAddress().MaximumLength(200);
        RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(100);
    }
}
