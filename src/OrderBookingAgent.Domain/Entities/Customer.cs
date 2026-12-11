using OrderBookingAgent.Domain.ValueObjects;

namespace OrderBookingAgent.Domain.Entities;

public class Customer
{
    private Customer() { }

    public Customer(Guid id, string customerCode, string fullName, string email, string phone, DeliveryAddress? defaultAddress, DateTime createdAtUtc)
    {
        Id = id;
        CustomerCode = customerCode;
        FullName = fullName;
        Email = email.Trim().ToLowerInvariant();
        Phone = phone;
        DefaultAddress = defaultAddress;
        CreatedAtUtc = createdAtUtc;
    }

    public Guid Id { get; private set; }
    public string CustomerCode { get; private set; } = string.Empty;
    public string FullName { get; private set; } = string.Empty;
    public string Email { get; private set; } = string.Empty;
    public string Phone { get; private set; } = string.Empty;
    public DeliveryAddress? DefaultAddress { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    public void UpdateContact(string fullName, string phone, DeliveryAddress? address)
    {
        FullName = fullName;
        Phone = phone;
        if (address is not null) DefaultAddress = address;
    }
}
