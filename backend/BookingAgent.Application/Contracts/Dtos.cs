using BookingAgent.Domain.Enums;

namespace BookingAgent.Application.Contracts;

// ---------- Availability ----------
public sealed record SlotFilter(string? TimePreference = null, TimeOnly? After = null, TimeOnly? Before = null);

public sealed record DoctorDto(Guid Id, string Name, string Specialty, Guid ClinicId, string ClinicName, string ClinicAddress, int SlotMinutes);

public sealed record SlotDto(Guid DoctorId, string DoctorName, string Specialty, Guid ClinicId, string ClinicName,
    DateTime StartUtc, DateTime EndUtc, string LocalDisplay);

public sealed record SlotSearchResult(IReadOnlyList<SlotDto> Slots, DateOnly Date, DateOnly? NextAvailableDate, string TimeZoneId);

public sealed record ClinicServiceDto(string Specialty, int DoctorCount, IReadOnlyList<string> Clinics);

public sealed record TableSlotDto(Guid RestaurantId, string RestaurantName, Guid TableId, string TableLabel, int Capacity,
    DateTime StartUtc, DateTime EndUtc, string LocalDisplay);

public sealed record TableSearchResult(IReadOnlyList<TableSlotDto> Slots, DateOnly Date, string TimeZoneId, string? Note);

public sealed record AvailabilitySearchRequest(
    string Domain,                 // CLINIC | RESTAURANT
    string? Specialty,
    Guid? DoctorId,
    Guid? RestaurantId,
    string Date,                   // yyyy-MM-dd in the facility time zone
    string? TimePreference,        // MORNING | AFTERNOON | EVENING
    string? After,                 // HH:mm
    string? Before,                // HH:mm
    int? PartySize);

// ---------- Catalog ----------
public sealed record RestaurantDto(Guid Id, string Name, string Cuisine, string Address, string OpensAt, string ClosesAt,
    bool AcceptsDelivery, bool AcceptsPickup, decimal DeliveryFee, decimal MinimumOrder, string TimeZoneId);

public sealed record OptionDto(Guid Id, string Name, string Kind, decimal PriceDelta);

public sealed record CatalogItemDto(Guid Id, string Kind, Guid? RestaurantId, string Name, string Category, string? Description,
    decimal UnitPrice, bool InStock, int? StockQuantity, IReadOnlyList<OptionDto> Options);

public sealed record DeliveryOptionsDto(Guid RestaurantId, bool PickupAvailable, bool DeliveryAvailable, bool AddressCovered,
    decimal DeliveryFee, decimal MinimumOrder, int EstimatedMinutes, string? Note);

// ---------- Orders ----------
public sealed record OrderLineRequest(Guid CatalogItemId, int Quantity, IReadOnlyList<Guid>? OptionIds = null);

public sealed record OrderRequest(
    CatalogItemKind Kind,
    Guid? RestaurantId,
    IReadOnlyList<OrderLineRequest> Items,
    FulfillmentType Fulfillment,
    string? DeliveryAddress,
    string? DeliveryPostalCode,
    string? ScheduledLocal,        // yyyy-MM-ddTHH:mm in the restaurant time zone, optional
    PaymentMethod PaymentMethod,
    string? SpecialInstructions);

public sealed record QuoteLineDto(Guid CatalogItemId, string Name, int Quantity, decimal UnitPrice, string? OptionsText, decimal LineTotal);

public sealed record OrderQuoteDto(IReadOnlyList<QuoteLineDto> Lines, decimal Subtotal, decimal Discount, decimal DeliveryFee,
    decimal Tax, decimal Total, string Currency, int EstimatedMinutes);

public sealed record OrderDto(Guid Id, string Reference, string Kind, string? RestaurantName, string Status, string Fulfillment,
    string? DeliveryAddress, DateTime CreatedAtUtc, DateTime? EstimatedReadyUtc, string PaymentMethod, string PaymentStatus,
    decimal Subtotal, decimal Discount, decimal DeliveryFee, decimal Tax, decimal Total, string Currency,
    IReadOnlyList<QuoteLineDto> Items);

// ---------- Appointments / reservations ----------
public sealed record AppointmentRequest(Guid DoctorId, DateTime StartUtc, string? AppointmentType, string PatientName, string? ContactPhone);

public sealed record RescheduleRequest(DateTime NewStartUtc);

public sealed record AppointmentDto(Guid Id, string Reference, Guid DoctorId, string DoctorName, string Specialty, string ClinicName,
    string ClinicAddress, DateTime StartUtc, DateTime EndUtc, string LocalDisplay, string AppointmentType, string Status, string PatientName);

public sealed record ReservationRequest(Guid RestaurantId, DateTime StartUtc, int PartySize, string? SpecialRequests);

public sealed record ReservationDto(Guid Id, string Reference, string RestaurantName, string TableLabel, DateTime StartUtc, DateTime EndUtc,
    string LocalDisplay, int PartySize, string Status);

// ---------- Pending actions (confirm-then-execute) ----------
public sealed record PendingActionDto(Guid Id, string Kind, string Summary, DateTime ExpiresAtUtc, string Status, object? Details);

public sealed record ActionResultDto(string Kind, string Reference, string Message, object? Details);

public sealed record BookAppointmentPayload(Guid DoctorId, DateTime StartUtc, string? AppointmentType, string PatientName, string? ContactPhone);
public sealed record ReschedulePayload(Guid AppointmentId, DateTime NewStartUtc);
public sealed record CancelAppointmentPayload(Guid AppointmentId);
public sealed record BookTablePayload(Guid RestaurantId, DateTime StartUtc, int PartySize, string? SpecialRequests);
public sealed record CancelOrderPayload(Guid OrderId);

// ---------- Auth / chat / support ----------
public sealed record RegisterRequest(string Email, string Password, string FullName, string? Phone, string? TimeZoneId);
public sealed record LoginRequest(string Email, string Password);
public sealed record AuthResponse(string AccessToken, DateTime ExpiresAtUtc, UserDto User);
public sealed record UserDto(Guid Id, string Email, string FullName, string? Phone, string Role, string TimeZoneId, string? DefaultAddress, string? DefaultPostalCode);

public sealed record ChatMessageDto(Guid Id, string Role, string Content, DateTime CreatedAtUtc, object? Ui);
public sealed record SupportTicketDto(string Reference, string Status);
