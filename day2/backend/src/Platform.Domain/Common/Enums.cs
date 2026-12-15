namespace Platform.Domain.Common;

public enum Sex
{
    Unknown = 0,
    Male = 1,
    Female = 2,
    Other = 3
}

public enum MedicationAction
{
    Start = 0,
    Continue = 1,
    Stop = 2
}

public enum RecordStatus
{
    Draft = 0,
    PendingReview = 1,
    Approved = 2,
    Rejected = 3
}

public enum BookingStatus
{
    Draft = 0,
    PendingReview = 1,
    Confirmed = 2,
    Cancelled = 3
}

public enum WorkflowType
{
    Clinical = 0,
    Logistics = 1
}

public enum ExtractionStatus
{
    Explicit = 0,
    Inferred = 1,
    Missing = 2,
    Conflicting = 3,
    Uncertain = 4,
    UserConfirmed = 5
}

public enum AIProviderKind
{
    Mock = 0,
    OpenAICompatible = 1,
    AzureOpenAI = 2
}

public enum InputSource
{
    Text = 0,
    Voice = 1,
    Upload = 2
}

public enum ReviewAction
{
    Submitted = 0,
    Updated = 1,
    Approved = 2,
    Rejected = 3,
    Confirmed = 4,
    Cancelled = 5
}

public enum WorkflowStatus
{
    Created = 0,
    InputReceived = 1,
    IntentIdentified = 2,
    Processing = 3,
    Extracted = 4,
    Validating = 5,
    NeedsClarification = 6,
    Failed = 7,
    PendingHumanReview = 8,
    Approved = 9,
    Persisted = 10,
    Completed = 11
}

public enum AgentRunStatus
{
    Pending = 0,
    Running = 1,
    Completed = 2,
    Failed = 3,
    Skipped = 4
}

public enum ConversationStatus
{
    Active = 0,
    AwaitingConfirmation = 1,
    Completed = 2,
    Cancelled = 3
}

public enum ConversationRole
{
    User = 0,
    Assistant = 1,
    System = 2
}
