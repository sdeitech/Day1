"""Doctor appointment domain (administrative booking only). Registered through config."""
from app.integrations.registry import register_adapter


def register(registry) -> None:
    from app.domains.doctor.service import DoctorDomain
    from app.integrations.providers.mock.clinic import clinic_a

    register_adapter(clinic_a)
    registry.register(DoctorDomain(clinic_a))
