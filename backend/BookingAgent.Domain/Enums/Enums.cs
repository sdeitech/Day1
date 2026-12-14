namespace BookingAgent.Domain.Enums;

public enum UserRole { Customer = 0, Staff = 1, Admin = 2 }

public enum AppointmentStatus { Scheduled = 0, Cancelled = 1, Completed = 2, NoShow = 3 }

public enum ReservationStatus { Confirmed = 0, Cancelled = 1, Completed = 2 }

public enum CatalogItemKind { Food = 0, Product = 1 }

public enum OptionKind { Variant = 0, AddOn = 1 }

public enum OrderStatus { Pending = 0, Confirmed = 1, Preparing = 2, OutForDelivery = 3, Delivered = 4, Cancelled = 5 }

public enum FulfillmentType { Pickup = 0, Delivery = 1 }

public enum PaymentMethod { CashOnDelivery = 0, CardOnFile = 1, Online = 2 }

public enum PaymentStatus { Pending = 0, Authorized = 1, Paid = 2, Failed = 3, Refunded = 4 }

public enum PendingActionKind
{
    BookAppointment = 0,
    RescheduleAppointment = 1,
    CancelAppointment = 2,
    BookTable = 3,
    PlaceOrder = 4,
    CancelOrder = 5
}

public enum PendingActionStatus { Pending = 0, Confirmed = 1, Executed = 2, Rejected = 3, Expired = 4, Failed = 5 }

public enum ChatRole { User = 0, Assistant = 1, System = 2 }

public enum SupportTicketStatus { Open = 0, InProgress = 1, Closed = 2 }
