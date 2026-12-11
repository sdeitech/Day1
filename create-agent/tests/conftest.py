import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from clinic_agent.config import Settings  # noqa: E402
from clinic_agent.db import connect, init_db  # noqa: E402
from clinic_agent.services import ClinicService  # noqa: E402

# Monday 4 Jan 2027, 08:00 clinic time
FIXED_NOW = datetime(2027, 1, 4, 8, 0)


@pytest.fixture
def service(tmp_path):
    conn = connect(tmp_path / "test.db")
    init_db(conn)
    svc = ClinicService(conn, Settings(), now_fn=lambda: FIXED_NOW)
    yield svc
    conn.close()


@pytest.fixture
def patient_id(service):
    data = service.validate_registration("Asha Kumar", "+91 98765 43210", "1990-05-17", "asha@example.com")
    return service.register_patient(data)
