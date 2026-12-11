"""Real external-system integrations (Integration Layer).

Everything here calls a genuine third-party API over the network —
unlike `domains/*.py`'s mock in-memory services. Each integration is
strictly optional and additive: a domain only registers an
integration's tools when that integration's own credential env var is
present, so a domain works exactly as before (mock-only) if the
operator never configures it. See `calendly.py`.
"""
