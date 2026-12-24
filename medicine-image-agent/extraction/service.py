"""The extraction workflow for pharmacy invoices and contracts. It does not know which AI provider is used.

upload check -> duplicate check -> document type -> AI gateway (retry, fallback) -> canonical schema
-> business rules -> transaction gate -> trusted table, review queue or rejection -> audit trail
"""

from __future__ import annotations

import asyncio
import sqlite3
from datetime import date

from ai.contracts import AIRequest, Capability, Document
from ai.gateway import AIGateway, OutputRejected
from extraction import files, normalize, schemas, validation
from extraction.gate import Store, decide
from extraction.observability import Trace, logger, new_id

DOCUMENT_FILES = {"application/pdf", "image/jpeg", "image/png", "image/webp", "image/tiff"}
CLASSIFY_INSTRUCTIONS = ("Decide whether the document is a medical prescription, a pharmacy invoice or a contract. "
                         "Answer unknown if it is neither. Give your confidence from 0 to 1.")


class TypeUnknown(Exception):
    pass


class ExtractionService:
    def __init__(self, gateway: AIGateway, store: Store, today: date | None = None):
        self.gateway, self.store, self.today, self.log = gateway, store, today, logger()

    async def identify(self, file: files.CheckedFile, trace: Trace) -> str:
        request = AIRequest(trace.correlation_id, Capability.CLASSIFICATION, "classify", CLASSIFY_INSTRUCTIONS, schemas.CLASSIFY_SCHEMA,
                            Document(file.content, file.media_type, file.filename), text="What kind of document is this?", max_output_tokens=200)

        def accept(response):
            answer = normalize.parse_json(response.text)
            kind, sure = answer.get("document_type"), answer.get("confidence") or 0
            if kind not in schemas.DOCUMENT_TYPES or not isinstance(sure, (int, float)) or sure < 0.5:
                raise OutputRejected("unclear_type", "The document type is not clear")
            return kind

        result = await self.gateway.execute(request, accept)
        trace.step("document_type", ok=result.ok, value=result.value, provider=result.provider)
        if not result.ok:
            raise TypeUnknown("Could not tell the document type. Choose it and send the file again.")
        return result.value

    async def extract(self, data: bytes, declared_type: str | None, filename: str | None, doc_type: str | None = None,
                      correlation_id: str | None = None) -> dict:
        trace = Trace(new_id(correlation_id), "document_extraction", self.log)
        document_id = None
        try:
            try:
                file = files.check(data, declared_type, filename, DOCUMENT_FILES)
            except files.FileRejected as error:
                trace.step("file_rejected", code=error.code)
                trace.set(decision="file_rejected", error={"error_code": error.code, "error_message": error.message})
                raise
            trace.step("file_accepted", media_type=file.media_type, size=file.size)
            document_id, earlier = self.store.claim(file, trace.correlation_id)
            if earlier:
                trace.step("duplicate_file", first_correlation_id=earlier["correlation_id"], status=earlier["status"])
                trace.set(decision="duplicate", first_correlation_id=earlier["correlation_id"])
                return {"correlation_id": trace.correlation_id, "status": "duplicate", "first_correlation_id": earlier["correlation_id"],
                        "first_status": earlier["status"], "message": "This file was already processed. No new AI call was made.",
                        "path": list(trace.steps)}
            if doc_type and doc_type not in schemas.DOCUMENT_TYPES:
                raise TypeUnknown(f"Unknown document type: {doc_type}")
            try:
                doc_type = doc_type or await self.identify(file, trace)
            except TypeUnknown:
                self.store.release(document_id, "type unknown")
                trace.set(decision="type_unknown")
                raise
            spec = schemas.get(doc_type)
            trace.set(document_type=doc_type, schema=spec.schema_id)
            request = AIRequest(trace.correlation_id, Capability.DOCUMENT_EXTRACTION, doc_type, spec.instructions, spec.provider_schema,
                                Document(file.content, file.media_type, file.filename), text="Extract the fields from this document.")
            result = await self.gateway.execute(request, lambda response: normalize.from_response(response, spec))
            summary = result.summary()
            trace.set(provider=result.provider, route=result.route, attempts=summary["attempts"], attempt_count=summary["attempt_count"],
                      fallback_used=result.fallback_used, provider_error=result.error)
            trace.step("ai_finished", ok=result.ok, provider=result.provider, attempts=summary["attempt_count"], fallback_used=result.fallback_used)
            try:
                return self._gate(result, spec, document_id, trace)
            except sqlite3.Error:  # the transaction was rolled back; nothing partial was stored
                self.store.release(document_id, "storage_error")
                trace.set(decision="storage_error")
                raise
        except asyncio.CancelledError:
            if document_id is not None:
                self.store.release(document_id, "cancelled")
            trace.set(decision="cancelled")
            raise
        finally:
            self.store.save_execution(trace.finish(trace.record.get("decision", "error")), document_id)

    def _gate(self, result, spec, document_id: int, trace: Trace) -> dict:
        base = {"correlation_id": trace.correlation_id, "document_type": spec.doc_type, "schema": spec.schema_id,
                "provider": result.provider, "fallback_used": result.fallback_used,
                "attempts": sum(a.outcome != "skipped" for a in result.attempts),
                "attempt_log": result.summary()["attempts"], "path": trace.steps}  # the visible execution path, without document values
        if not result.ok:
            schema_failures = [a.error for a in result.attempts if a.outcome == "rejected_output"]
            if result.error and result.error.get("error_kind") == "invalid_output" and schema_failures:
                reasons = [{"rule": "schema", "severity": "error", "field": d["field"], "message": d["problem"]}
                           for e in schema_failures for d in e.get("details", [])] or [{"rule": "schema", "severity": "error",
                                                                                         "field": "*", "message": result.error["error_message"]}]
                self.store.reject(document_id, spec.doc_type, spec.schema_id, reasons, trace.correlation_id)
                trace.set(schema_status="invalid", decision="rejected", validation=reasons)
                trace.step("gate", decision="rejected", reasons=len(reasons))
                return base | {"status": "rejected", "findings": reasons, "error": result.error}
            self.store.release(document_id, result.error["error_code"] if result.error else "failed")
            trace.set(schema_status="not_reached", decision="failed")
            trace.step("gate", decision="failed")
            return base | {"status": "failed", "error": result.error}

        normalized = result.value
        findings = validation.check(normalized, self.today)
        if self.store.is_duplicate(normalized.model):
            findings.append(validation.Finding("not_duplicate", "review", "*", "A record with this number is already stored (possible duplicate)"))
        decision, findings = decide(normalized, findings, result.fallback_used)
        reasons = [f.to_dict() for f in findings]
        trace.set(schema_status="valid", completeness=normalized.completeness, dropped_fields=normalized.dropped,
                  warnings=normalized.warnings, validation=reasons, decision=decision)
        trace.step("gate", decision=decision, findings=len(findings), completeness=normalized.completeness)
        out = base | {"status": decision, "findings": reasons, "warnings": normalized.warnings, "completeness": normalized.completeness,
                      "confidence": normalized.confidence}
        if decision == "accepted":
            out["record_id"] = self.store.accept(document_id, spec.doc_type, spec.schema_id, normalized.model, result.provider, "system")
        elif decision == "review":
            out["review_id"] = self.store.quarantine(document_id, spec.doc_type, spec.schema_id, normalized.model, findings,
                                                     result.provider, trace.correlation_id)
        else:
            self.store.reject(document_id, spec.doc_type, spec.schema_id, reasons, trace.correlation_id)
        if decision != "rejected":
            out["data"] = normalized.model.model_dump(mode="json")
        return out

    def decide_review(self, review_id: int, approve: bool, user: str, corrections: dict | None = None, note: str = "") -> dict:
        """A person approves (optionally correcting fields) or rejects. Corrected data is checked again before it is stored."""
        item = self.store.review(review_id)
        if item is None:
            raise KeyError("No such review")
        if item["status"] != "open":
            raise ValueError("This review is already closed")
        if not approve:
            self.store.dismiss(item, user, note)
            return {"review_id": review_id, "status": "rejected"}
        spec = schemas.get(*item["schema_id"].split("/"))
        normalized = normalize.normalize(item["payload"] | (corrections or {}), spec)  # raises OutputRejected if the shape is wrong
        errors = [f for f in validation.check(normalized, self.today) if f.severity == "error"]
        if errors:
            raise ValueError("Cannot approve: " + "; ".join(f.message for f in errors))
        try:
            record = self.store.approve(item, normalized.model, user, note)
        except sqlite3.IntegrityError:
            raise ValueError("A record with this number is already stored") from None
        return {"review_id": review_id, "status": "accepted", "record_id": record}
