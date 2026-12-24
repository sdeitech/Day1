"""Transaction gate and storage.

Only data that passed the schema and business checks reaches the trusted tables, in one transaction with its
line items. Doubtful data goes to the review queue; invalid data to the rejections table. Nothing is written
during retries or fallbacks: the gate writes once, at the end.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from extraction.files import CheckedFile
from extraction.normalize import Normalized
from extraction.schemas import ContractV1, PharmacyInvoiceV1, PrescriptionV1
from extraction.validation import Finding

TABLES = """
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, media_type TEXT, size INTEGER, filename TEXT,
    doc_type TEXT, correlation_id TEXT, status TEXT NOT NULL, received_at TEXT, decided_at TEXT, outcome TEXT);
CREATE TABLE IF NOT EXISTS executions (
    correlation_id TEXT PRIMARY KEY, document_id INTEGER, operation TEXT, status TEXT, record TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS pharmacy_invoices (
    id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id), schema_id TEXT NOT NULL,
    pharmacy_name TEXT NOT NULL, pharmacy_key TEXT NOT NULL, invoice_number TEXT NOT NULL, invoice_date TEXT NOT NULL,
    currency TEXT NOT NULL, subtotal REAL, tax REAL, total_amount REAL NOT NULL CHECK (total_amount > 0), drug_license_number TEXT,
    provider TEXT, accepted_by TEXT, accepted_at TEXT, UNIQUE (pharmacy_key, invoice_number));
CREATE TABLE IF NOT EXISTS invoice_lines (
    invoice_id INTEGER NOT NULL REFERENCES pharmacy_invoices(id), line_no INTEGER NOT NULL, description TEXT NOT NULL,
    quantity REAL NOT NULL CHECK (quantity > 0), unit_price REAL, amount REAL NOT NULL, batch_number TEXT, expiry_date TEXT,
    PRIMARY KEY (invoice_id, line_no));
CREATE TABLE IF NOT EXISTS contracts (
    id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id), schema_id TEXT NOT NULL,
    title TEXT NOT NULL, contract_number TEXT, effective_date TEXT NOT NULL, expiration_date TEXT, governing_law TEXT,
    contract_value REAL, currency TEXT, payment_terms TEXT, termination_notice_days INTEGER, provider TEXT, accepted_by TEXT, accepted_at TEXT);
CREATE TABLE IF NOT EXISTS contract_parties (
    contract_id INTEGER NOT NULL REFERENCES contracts(id), position INTEGER NOT NULL, name TEXT NOT NULL, role TEXT,
    PRIMARY KEY (contract_id, position));
CREATE TABLE IF NOT EXISTS prescriptions (
    id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id), schema_id TEXT NOT NULL,
    script_id TEXT NOT NULL UNIQUE, issue_date TEXT NOT NULL, patient_ref TEXT, prescriber_id TEXT NOT NULL,
    provider TEXT, accepted_by TEXT, accepted_at TEXT);
CREATE TABLE IF NOT EXISTS prescription_items (
    prescription_id INTEGER NOT NULL REFERENCES prescriptions(id), line_no INTEGER NOT NULL, medicine TEXT NOT NULL, strength TEXT,
    form TEXT, quantity INTEGER NOT NULL CHECK (quantity > 0), directions TEXT NOT NULL, PRIMARY KEY (prescription_id, line_no));
CREATE TABLE IF NOT EXISTS review_queue (
    id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id), correlation_id TEXT, schema_id TEXT,
    payload TEXT NOT NULL, findings TEXT NOT NULL, provider TEXT, status TEXT NOT NULL, created_at TEXT,
    decided_by TEXT, decided_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS rejections (
    id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id), correlation_id TEXT,
    schema_id TEXT, reasons TEXT NOT NULL, created_at TEXT);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def decide(result: Normalized, findings: list[Finding], fallback_used: bool) -> tuple[str, list[Finding]]:
    """accepted, review or rejected. A fallback answer must be clean to be accepted without a person."""
    findings = list(findings)
    if fallback_used and (result.warnings or result.completeness < 1.0):
        findings.append(Finding("fallback_quality", "review", "*", "This answer came from the fallback provider and is not complete or clear"))
    if any(f.severity == "error" for f in findings):
        return "rejected", findings
    if findings:
        return "review", findings
    return "accepted", findings


def pharmacy_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


class Store:
    def __init__(self, path: str | Path):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(TABLES)
        self.lock = threading.Lock()

    @contextmanager
    def transaction(self):
        """All or nothing: any error rolls back every row written inside the block."""
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield self.db
                self.db.execute("COMMIT")
            except BaseException:
                self.db.execute("ROLLBACK")
                raise

    # ---------- documents ----------
    def claim(self, file: CheckedFile, correlation_id: str) -> tuple[int, dict | None]:
        """Register the file once. The same bytes again return the earlier outcome and cause no new AI call."""
        with self.transaction() as db:
            row = db.execute("SELECT * FROM documents WHERE sha256 = ?", (file.sha256,)).fetchone()
            if row is None:
                cur = db.execute("INSERT INTO documents (sha256, media_type, size, filename, correlation_id, status, received_at) "
                                 "VALUES (?, ?, ?, ?, ?, 'processing', ?)", (file.sha256, file.media_type, file.size, file.filename, correlation_id, now()))
                return cur.lastrowid, None
            if row["status"] == "failed":  # an outage earlier; this file may be tried again
                db.execute("UPDATE documents SET status = 'processing', correlation_id = ? WHERE id = ?", (correlation_id, row["id"]))
                return row["id"], None
            return row["id"], dict(row)

    def release(self, document_id: int, reason: str) -> None:
        with self.transaction() as db:
            db.execute("UPDATE documents SET status = 'failed', outcome = ?, decided_at = ? WHERE id = ?", (reason, now(), document_id))

    def is_duplicate(self, model) -> bool:
        if isinstance(model, PharmacyInvoiceV1):
            return self.db.execute("SELECT 1 FROM pharmacy_invoices WHERE pharmacy_key = ? AND invoice_number = ?",
                                   (pharmacy_key(model.pharmacy_name), model.invoice_number)).fetchone() is not None
        if isinstance(model, PrescriptionV1):  # the same prescription must not be dispensed twice
            return self.db.execute("SELECT 1 FROM prescriptions WHERE script_id = ?", (model.script_id,)).fetchone() is not None
        if isinstance(model, ContractV1) and model.contract_number:
            return self.db.execute("SELECT 1 FROM contracts WHERE contract_number = ? AND title = ?",
                                   (model.contract_number, model.title)).fetchone() is not None
        return False

    # ---------- outcomes ----------
    def _trusted(self, db, document_id: int, schema_id: str, model, provider: str, user: str) -> int:
        if isinstance(model, PharmacyInvoiceV1):
            cur = db.execute(
                "INSERT INTO pharmacy_invoices (document_id, schema_id, pharmacy_name, pharmacy_key, invoice_number, invoice_date, currency, "
                "subtotal, tax, total_amount, drug_license_number, provider, accepted_by, accepted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (document_id, schema_id, model.pharmacy_name, pharmacy_key(model.pharmacy_name), model.invoice_number, model.invoice_date.isoformat(),
                 model.currency, model.subtotal, model.tax, model.total_amount, model.drug_license_number, provider, user, now()))
            for n, line in enumerate(model.line_items, 1):
                self._line(db, cur.lastrowid, n, line)
            return cur.lastrowid
        if isinstance(model, ContractV1):
            cur = db.execute(
                "INSERT INTO contracts (document_id, schema_id, title, contract_number, effective_date, expiration_date, governing_law, "
                "contract_value, currency, payment_terms, termination_notice_days, provider, accepted_by, accepted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (document_id, schema_id, model.title, model.contract_number, model.effective_date.isoformat(),
                 model.expiration_date.isoformat() if model.expiration_date else None, model.governing_law, model.contract_value,
                 model.currency, model.payment_terms, model.termination_notice_days, provider, user, now()))
            for n, party in enumerate(model.parties, 1):
                db.execute("INSERT INTO contract_parties VALUES (?,?,?,?)", (cur.lastrowid, n, party.name, party.role))
            return cur.lastrowid
        if isinstance(model, PrescriptionV1):
            cur = db.execute("INSERT INTO prescriptions (document_id, schema_id, script_id, issue_date, patient_ref, prescriber_id, provider, "
                             "accepted_by, accepted_at) VALUES (?,?,?,?,?,?,?,?,?)",
                             (document_id, schema_id, model.script_id, model.issue_date.isoformat(), model.patient_ref, model.prescriber_id,
                              provider, user, now()))
            for n, item in enumerate(model.items, 1):
                db.execute("INSERT INTO prescription_items VALUES (?,?,?,?,?,?,?)",
                           (cur.lastrowid, n, item.medicine, item.strength, item.form, item.quantity, item.directions))
            return cur.lastrowid
        raise TypeError("No trusted table for this schema")

    def _line(self, db, invoice_id: int, n: int, line) -> None:
        db.execute("INSERT INTO invoice_lines VALUES (?,?,?,?,?,?,?,?)",
                   (invoice_id, n, line.description, line.quantity, line.unit_price, line.amount, line.batch_number,
                    line.expiry_date.isoformat() if line.expiry_date else None))

    def accept(self, document_id: int, doc_type: str, schema_id: str, model, provider: str, user: str) -> int:
        with self.transaction() as db:
            record = self._trusted(db, document_id, schema_id, model, provider, user)
            db.execute("UPDATE documents SET status = 'accepted', doc_type = ?, outcome = ?, decided_at = ? WHERE id = ?",
                       (doc_type, f"{doc_type}:{record}", now(), document_id))
            return record

    def quarantine(self, document_id: int, doc_type: str, schema_id: str, model, findings: list[Finding], provider: str, correlation_id: str) -> int:
        with self.transaction() as db:
            cur = db.execute("INSERT INTO review_queue (document_id, correlation_id, schema_id, payload, findings, provider, status, created_at) "
                             "VALUES (?,?,?,?,?,?, 'open', ?)", (document_id, correlation_id, schema_id, model.model_dump_json(),
                                                                 json.dumps([f.to_dict() for f in findings]), provider, now()))
            db.execute("UPDATE documents SET status = 'review', doc_type = ?, outcome = ?, decided_at = ? WHERE id = ?",
                       (doc_type, f"review:{cur.lastrowid}", now(), document_id))
            return cur.lastrowid

    def reject(self, document_id: int, doc_type: str | None, schema_id: str | None, reasons: list[dict], correlation_id: str) -> int:
        with self.transaction() as db:
            cur = db.execute("INSERT INTO rejections (document_id, correlation_id, schema_id, reasons, created_at) VALUES (?,?,?,?,?)",
                             (document_id, correlation_id, schema_id, json.dumps(reasons), now()))
            db.execute("UPDATE documents SET status = 'rejected', doc_type = ?, outcome = ?, decided_at = ? WHERE id = ?",
                       (doc_type, f"rejected:{cur.lastrowid}", now(), document_id))
            return cur.lastrowid

    # ---------- manual review ----------
    def reviews(self, status: str = "open") -> list[dict]:
        rows = self.db.execute("SELECT r.*, d.doc_type FROM review_queue r JOIN documents d ON d.id = r.document_id WHERE r.status = ? ORDER BY r.id",
                               (status,)).fetchall()
        return [dict(r) | {"payload": json.loads(r["payload"]), "findings": json.loads(r["findings"])} for r in rows]

    def review(self, review_id: int) -> dict | None:
        row = self.db.execute("SELECT r.*, d.doc_type FROM review_queue r JOIN documents d ON d.id = r.document_id WHERE r.id = ?",
                              (review_id,)).fetchone()
        return None if row is None else dict(row) | {"payload": json.loads(row["payload"]), "findings": json.loads(row["findings"])}

    def approve(self, item: dict, model, user: str, note: str) -> int:
        """A reviewer's approval writes the trusted record and closes the review in one transaction."""
        with self.transaction() as db:
            changed = db.execute("UPDATE review_queue SET status = 'approved', decided_by = ?, decided_at = ?, note = ? WHERE id = ? AND status = 'open'",
                                 (user, now(), note, item["id"])).rowcount
            if changed != 1:
                raise ValueError("This review is already closed")
            record = self._trusted(db, item["document_id"], item["schema_id"], model, item["provider"], user)
            db.execute("UPDATE documents SET status = 'accepted', outcome = ?, decided_at = ? WHERE id = ?",
                       (f"{item['doc_type']}:{record}", now(), item["document_id"]))
            return record

    def dismiss(self, item: dict, user: str, note: str) -> None:
        with self.transaction() as db:
            changed = db.execute("UPDATE review_queue SET status = 'rejected', decided_by = ?, decided_at = ?, note = ? WHERE id = ? AND status = 'open'",
                                 (user, now(), note, item["id"])).rowcount
            if changed != 1:
                raise ValueError("This review is already closed")
            db.execute("UPDATE documents SET status = 'rejected', outcome = 'rejected by reviewer', decided_at = ? WHERE id = ?", (now(), item["document_id"]))

    # ---------- audit trail ----------
    def save_execution(self, record: dict, document_id: int | None = None) -> None:
        with self.transaction() as db:
            db.execute("INSERT OR REPLACE INTO executions VALUES (?,?,?,?,?,?)", (record["correlation_id"], document_id, record.get("operation"),
                                                                                record.get("status"), json.dumps(record, default=str), now()))

    def execution(self, correlation_id: str) -> dict | None:
        row = self.db.execute("SELECT record FROM executions WHERE correlation_id = ?", (correlation_id,)).fetchone()
        return None if row is None else json.loads(row["record"])

    def count(self, table: str) -> int:
        assert table in {"prescriptions", "prescription_items", "documents", "pharmacy_invoices", "invoice_lines", "contracts", "contract_parties", "review_queue", "rejections", "executions"}
        return self.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
