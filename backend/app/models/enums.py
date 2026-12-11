from __future__ import annotations

import enum


class SlotStatus(str, enum.Enum):
    AVAILABLE = "AVAILABLE"
    BOOKED = "BOOKED"
    BLOCKED = "BLOCKED"


class AppointmentStatus(str, enum.Enum):
    BOOKED = "BOOKED"
    CANCELLED = "CANCELLED"
    COMPLETED = "COMPLETED"
    NO_SHOW = "NO_SHOW"


class AppointmentSource(str, enum.Enum):
    VOICE_AGENT = "VOICE_AGENT"
    STAFF = "STAFF"
    API = "API"


class SessionStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    ENDED = "ENDED"
    HANDED_OVER = "HANDED_OVER"
    EXPIRED = "EXPIRED"


class MessageRole(str, enum.Enum):
    USER = "USER"
    ASSISTANT = "ASSISTANT"
    TOOL = "TOOL"
    SYSTEM = "SYSTEM"


class AuditAction(str, enum.Enum):
    CREATED = "CREATED"
    RESCHEDULED = "RESCHEDULED"
    CANCELLED = "CANCELLED"
    STATUS_CHANGED = "STATUS_CHANGED"


class ActorType(str, enum.Enum):
    VOICE_AGENT = "VOICE_AGENT"
    STAFF = "STAFF"
    PATIENT = "PATIENT"
    SYSTEM = "SYSTEM"
