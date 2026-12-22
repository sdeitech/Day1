"""Mock provider APIs (clinic + florist).

These modules play the role of third-party booking APIs. Both the REST views
and the agent tools call them; they raise ``utils.errors.ProviderError``
subclasses that callers translate for their audience.
"""
from . import clinic_service, florist_service  # noqa: F401
from .faults import faults  # noqa: F401
