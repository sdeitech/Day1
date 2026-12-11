using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Application.Validation;

namespace OrderBookingAgent.Application.Services;

public sealed class CustomerService(ICustomerRepository customers, SessionService sessions, IOptions<CommerceOptions> options)
{
    private readonly CommerceOptions _options = options.Value;

    /// <summary>
    /// Returns an existing customer's profile only when BOTH email and phone match (prevents looking up other
    /// people's data by email alone). On success the customer is bound to the session.
    /// </summary>
    public async Task<ServiceResult<CustomerDetailsDto>> GetVerifiedCustomerAsync(string sessionId, string? email, string? phone, CancellationToken ct = default)
    {
        if (!InputValidator.IsValidEmail(email)) return ServiceResult<CustomerDetailsDto>.Failure(ErrorCodes.ValidationFailed, "A valid email address is required.");
        var normalizedPhone = InputValidator.NormalizePhone(phone);
        if (normalizedPhone is null) return ServiceResult<CustomerDetailsDto>.Failure(ErrorCodes.ValidationFailed, "A valid 10-digit mobile number is required.");

        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return ServiceResult<CustomerDetailsDto>.Failure(ErrorCodes.SessionNotFound, "Session not found.");

        var customer = await customers.GetByEmailAsync(email!.Trim().ToLowerInvariant(), ct);
        if (customer is null || customer.Phone != normalizedPhone)
        {
            return ServiceResult<CustomerDetailsDto>.Failure(ErrorCodes.CustomerNotFound,
                "No existing customer matches that email and phone. The customer can continue as a new customer.");
        }

        session.VerifiedCustomerId = customer.Id;
        session.CustomerName = customer.FullName;
        session.CustomerEmail = customer.Email;
        session.CustomerPhone = customer.Phone;
        session.DeliveryAddress ??= customer.DefaultAddress.ToDto();
        await sessions.SaveAsync(session, ct);

        return ServiceResult<CustomerDetailsDto>.Success(new CustomerDetailsDto(customer.Id, customer.CustomerCode, customer.FullName,
            customer.Email, customer.Phone, customer.DefaultAddress.ToDto()));
    }

    public AddressValidationResultDto ValidateAddress(AddressDto? address) => InputValidator.ValidateAddress(address, _options);
}
