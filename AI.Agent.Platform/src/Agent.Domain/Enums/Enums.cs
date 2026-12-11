namespace Agent.Domain.Enums;

/// <summary>Controlled states of a transactional booking workflow.</summary>
public enum WorkflowState
{
    Initialized = 0,
    IntentIdentified = 1,
    IdentityVerified = 2,
    InformationCollected = 3,
    AvailabilityValidated = 4,
    AwaitingConfirmation = 5,
    TransactionExecuting = 6,
    TransactionCompleted = 7,
    Failed = 8,
    Cancelled = 9,
    Expired = 10,
    RequiresClarification = 11,
    PendingPayment = 12,
    RequiresHumanIntervention = 13,
    TransactionStatusUnknown = 14,
}

public enum ConversationStatus { Active = 0, HandedOver = 1, Closed = 2, Expired = 3 }

public enum MessageRole { System = 0, User = 1, Assistant = 2, Tool = 3 }

/// <summary>Risk classification of a tool. Drives authorization and confirmation rules.</summary>
public enum ToolRiskLevel
{
    /// <summary>Read-only lookups (catalogue, availability).</summary>
    Read = 0,
    /// <summary>Touches personal data (identity verification, registration).</summary>
    Sensitive = 1,
    /// <summary>Prepares a transaction and creates a pending confirmation; no side effects in the business system.</summary>
    Prepare = 2,
    /// <summary>Creates, modifies or cancels a real transaction. Requires an accepted confirmation.</summary>
    Commit = 3,
    /// <summary>Reversible state changes inside the platform (cart edits, handover requests).</summary>
    Mutate = 4,
}

public enum ToolExecutionStatus { Succeeded = 0, Failed = 1, Denied = 2, TimedOut = 3, InvalidArguments = 4 }

public enum TransactionKind { Appointment = 0, AppointmentReschedule = 1, AppointmentCancellation = 2, Order = 3, OrderCancellation = 4 }

public enum TransactionStatus { Pending = 0, Executing = 1, Completed = 2, Failed = 3, Unknown = 4, PendingPayment = 5, Cancelled = 6, Compensated = 7 }

public enum ConfirmationStatus { Pending = 0, Accepted = 1, Rejected = 2, Expired = 3, Superseded = 4, Executed = 5 }

public enum IdempotencyStatus { InProgress = 0, Completed = 1, Failed = 2 }

public enum HandoverStatus { Pending = 0, Assigned = 1, Resolved = 2 }

public enum HandoverPriority { Normal = 0, High = 1, Emergency = 2 }

public enum KnowledgeDocumentStatus { Pending = 0, Indexed = 1, Failed = 2 }

public enum IntegrationMode { Mock = 0, Live = 1 }
