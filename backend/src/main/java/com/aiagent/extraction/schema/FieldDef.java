package com.aiagent.extraction.schema;

import java.util.List;

/**
 * One key of an extraction schema.
 *
 * @param key        stable key, e.g. {@code patient_name} or {@code vitals.bp_systolic}
 * @param section    display group, e.g. "Patient"
 * @param options    allowed values for {@link FieldType#ENUM}
 * @param itemFields sub-fields of each item for {@link FieldType#OBJECT_LIST}
 * @param min        inclusive lower bound for numeric values (warning only)
 * @param max        inclusive upper bound for numeric values (warning only)
 * @param notPast    for dates: warn when the date is before today
 */
public record FieldDef(String key, String label, String section, FieldType type, boolean required,
                       String description, List<String> options, List<FieldDef> itemFields,
                       Double min, Double max, boolean notPast) {

    public FieldDef {
        options = options == null ? List.of() : List.copyOf(options);
        itemFields = itemFields == null ? List.of() : List.copyOf(itemFields);
    }

    public static FieldDef of(String key, String label, String section, FieldType type, boolean required,
                              String description) {
        return new FieldDef(key, label, section, type, required, description, null, null, null, null, false);
    }

    public FieldDef options(String... values) {
        return new FieldDef(key, label, section, type, required, description, List.of(values), itemFields, min, max,
                notPast);
    }

    public FieldDef items(FieldDef... fields) {
        return new FieldDef(key, label, section, type, required, description, options, List.of(fields), min, max,
                notPast);
    }

    public FieldDef range(double min, double max) {
        return new FieldDef(key, label, section, type, required, description, options, itemFields, min, max,
                notPast);
    }

    public FieldDef futureOnly() {
        return new FieldDef(key, label, section, type, required, description, options, itemFields, min, max, true);
    }
}
