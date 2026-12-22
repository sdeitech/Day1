import uuid

from django.db import models


class ChatSession(models.Model):
    """Persists one conversation: the agent state (Claude message history,
    task state, pending holds, verified bookings) and a display transcript."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    state = models.JSONField(default=dict)
    transcript = models.JSONField(default=list)
    # Lease that serialises turns within one session (no concurrent agent runs).
    busy_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
