package com.aiagent.extraction.model;

import com.aiagent.extraction.schema.FieldType;

import java.util.List;

/** Normalised, verified output of one extraction run. Stored as JSON on the session. */
public record ExtractionResult(String schemaId, List<FieldResult> fields, Summary summary, List<Issue> warnings,
                               List<StatusChange> changes) {

    public ExtractionResult withChanges(List<StatusChange> newChanges) {
        return new ExtractionResult(schemaId, fields, summary, warnings, newChanges);
    }

    /**
     * Result for one key. Scalars use {@code value}; lists use {@code items} (and {@code value} is null).
     *
     * @param value    String, Long, BigDecimal or Boolean; dates are ISO strings
     * @param evidence verbatim quote from the input supporting the value (verified for EXTRACTED)
     * @param note     why a value is inferred, or why it was rejected
     */
    public record FieldResult(String key, String label, String section, FieldType type, boolean required,
                              FieldStatus status, Object value, String evidence, String note,
                              List<ItemResult> items) {
    }

    /** One list entry. Text lists use {@code value}; object lists use {@code fields}. */
    public record ItemResult(FieldStatus status, Object value, String evidence, String note,
                             List<FieldResult> fields) {
    }

    /**
     * Per-key counts over the schema's top-level keys.
     *
     * @param missingRequired required keys (including required sub-fields of list items, e.g.
     *                        {@code medications[2].dose}) that have no value
     */
    public record Summary(int total, int extracted, int inferred, int missing, List<String> missingRequired,
                          boolean complete) {
    }

    public record Issue(String key, String message) {
    }

    /**
     * A key whose status or value changed when the latest input was added (empty on the first run).
     *
     * @param valueChanged true when the value (or the list's entries) changed, e.g. a corrected reading
     */
    public record StatusChange(String key, String label, FieldStatus from, FieldStatus to, boolean valueChanged) {
    }
}
