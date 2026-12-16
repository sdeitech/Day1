"""Protect patient identity (PHI) before any model training.

1. Names, phones, birth dates and addresses are encrypted with AES-256-GCM.
2. The patient ID is replaced by a token (HMAC-SHA256), so one patient's days stay together
   but the token cannot be turned back into the ID without the key.
3. Only the token and the vitals go to the model. Vitals stay as numbers, because a model
   cannot learn a trend from encrypted values.

The key is in secret.key, which is never committed. Kaggle's file has no names, so the PHI
here is made up, only to show the step.
"""

import base64
import hashlib
import hmac
import os
import random
import sys
from pathlib import Path

import pandas as pd
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HERE = Path(__file__).parent
KEY_FILE = HERE / "secret.key"
VAULT = HERE / "outputs" / "hss_phi_encrypted.csv"
PHI_COLUMNS = ["name", "phone", "birth_date", "address"]


def load_key() -> bytes:
    """One 256-bit key, made on the first run and readable only by the owner."""
    if not KEY_FILE.exists():
        with os.fdopen(os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(base64.b64encode(AESGCM.generate_key(bit_length=256)))
    return base64.b64decode(KEY_FILE.read_bytes())


def _subkey(key: bytes, purpose: str) -> bytes:
    """Separate keys for encryption and for tokens."""
    return hmac.new(key, purpose.encode(), hashlib.sha256).digest()


def token(patient_id: str, key: bytes) -> str:
    return "T" + hmac.new(_subkey(key, "token"), patient_id.encode(), hashlib.sha256).hexdigest()[:16]


def encrypt(value: str, context: str, key: bytes) -> str:
    """The context (patient and column) is locked in, so values cannot be swapped between patients."""
    nonce = os.urandom(12)
    return base64.b64encode(nonce + AESGCM(_subkey(key, "encrypt")).encrypt(nonce, value.encode(), context.encode())).decode()


def decrypt(value: str, context: str, key: bytes) -> str:
    raw = base64.b64decode(value)
    return AESGCM(_subkey(key, "encrypt")).decrypt(raw[:12], raw[12:], context.encode()).decode()


def make_fake_phi(patients: pd.DataFrame) -> pd.DataFrame:
    rng = random.Random(7)
    first = ["Asha", "Ravi", "Meena", "Imran", "Leela", "Suresh", "Farah", "Arjun", "Nisha", "George"]
    last = ["Demo", "Sample", "Example", "Test", "Trial"]
    return pd.DataFrame([{
        "patient_id": p.patient_id, "name": f"{rng.choice(first)} {rng.choice(last)}",
        "phone": f"00000{rng.randrange(10**5):05d}",
        "birth_date": f"{2025 - p.age}-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}",
        "address": f"{rng.randint(1, 200)} Sample Street",
    } for p in patients.itertuples()])


def protect(readings: pd.DataFrame, people: pd.DataFrame, key: bytes) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return readings that carry only a token, and the encrypted identities."""
    people = people.copy()
    people["token"] = people["patient_id"].map(lambda p: token(p, key))
    vault = people[["token"]].copy()
    for column in people.columns.drop("token"):
        vault[column] = [encrypt(v, f"{t}:{column}", key) for v, t in zip(people[column], people["token"])]
    safe = readings.assign(token=readings["patient_id"].map(dict(zip(people["patient_id"], people["token"]))))
    return safe.drop(columns=["patient_id", "age"], errors="ignore"), vault


def reveal(wanted: str, key: bytes) -> dict:
    row = pd.read_csv(VAULT).set_index("token").loc[wanted]
    return {column: decrypt(row[column], f"{wanted}:{column}", key) for column in ["patient_id"] + PHI_COLUMNS}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python phi.py TOKEN   (shows who a flagged token is; needs secret.key)")
    print(reveal(sys.argv[1], load_key()))
