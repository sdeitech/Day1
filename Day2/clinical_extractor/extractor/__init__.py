from .config import load_dotenv

load_dotenv()  # before the modules below read their settings from the environment

from .pipeline import ACCEPTED, REJECTED, run  # noqa: E402

__all__ = ["run", "ACCEPTED", "REJECTED"]
